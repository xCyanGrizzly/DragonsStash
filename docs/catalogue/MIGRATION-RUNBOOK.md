# Migration rehearsal runbook

Merging to `main` deploys automatically and `docker-entrypoint.sh` runs
`prisma migrate deploy` on start. Rehearse every branch that adds a migration
against a copy of last night's backup **before** merging.

The owner runs steps 1–2 from the production deployment directory (the one holding
production `docker-compose.yml` and `.env`, which provides `RESTIC_PASSWORD`).
Everything after uses a throwaway container and never touches `dragonsstash-db`.

## 1. Get the latest dump

```bash
docker compose exec backup restic snapshots --latest 1
docker compose exec backup restic restore latest --target /tmp/rehearsal --include /tmp/dragonsstash.dump
docker compose cp backup:/tmp/rehearsal/tmp/dragonsstash.dump ./dragonsstash.dump
```

## 2. Restore into a throwaway Postgres

```bash
docker run -d --name ds-rehearsal-pg -p 127.0.0.1:55433:5432 \
  -e POSTGRES_USER=rehearsal -e POSTGRES_PASSWORD=rehearsal -e POSTGRES_DB=dragonsstash \
  postgres:16-alpine
until docker exec ds-rehearsal-pg pg_isready -h 127.0.0.1 -U rehearsal -d dragonsstash; do sleep 1; done
docker cp dragonsstash.dump ds-rehearsal-pg:/tmp/d.dump
docker exec ds-rehearsal-pg pg_restore -U rehearsal -d dragonsstash --no-owner --no-privileges /tmp/d.dump
export REHEARSAL_DB=postgresql://rehearsal:rehearsal@127.0.0.1:55433/dragonsstash
```

## 3. Record counts before

```bash
COUNTS_SQL='SELECT (SELECT count(*) FROM "User"), (SELECT count(*) FROM "Paint"), (SELECT count(*) FROM "Filament"), (SELECT count(*) FROM "Resin"), (SELECT count(*) FROM "Supply"), (SELECT count(*) FROM "UsageLog"), (SELECT count(*) FROM "kickstarters"), (SELECT count(*) FROM "packages")'
docker exec ds-rehearsal-pg psql -U rehearsal -d dragonsstash -Atc -v ON_ERROR_STOP=1 "$COUNTS_SQL" > before.txt
test -s before.txt || { echo "before.txt is empty"; exit 1; }
```

## 4. Apply the branch's migrations

```bash
git switch feat/catalogue-v2
DATABASE_URL=${REHEARSAL_DB:?run step 2 first} npx prisma migrate status
DATABASE_URL=${REHEARSAL_DB:?run step 2 first} npx prisma migrate deploy
DATABASE_URL=${REHEARSAL_DB:?run step 2 first} npx prisma migrate status   # expect: up to date
```

## 5. Verify

```bash
docker exec ds-rehearsal-pg psql -U rehearsal -d dragonsstash -Atc -v ON_ERROR_STOP=1 "$COUNTS_SQL" > after.txt
test -s after.txt || { echo "after.txt is empty"; exit 1; }
diff before.txt after.txt && echo "row counts unchanged"
```

Optionally point a local `npm run dev` at `$REHEARSAL_DB` and click through
Paints, Kickstarters and STLs.

## 6. Clean up

```bash
docker rm -fv ds-rehearsal-pg && rm -f dragonsstash.dump before.txt after.txt
docker compose exec backup rm -rf /tmp/rehearsal
```

The dump contains personal data: delete it after the rehearsal.

## Rollback

All catalogue migrations are additive. If a deploy misbehaves, revert the merge
commit; the new tables and nullable columns are ignored by the old code. Do not
drop them in production without a fresh backup.
