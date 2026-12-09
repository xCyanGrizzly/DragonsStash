# Migration rehearsal runbook

Merging to `main` deploys automatically and `docker-entrypoint.sh` runs
`prisma migrate deploy` on start. Rehearse every branch that adds a migration
against a copy of last night's backup **before** merging.

The owner runs steps 1–2 (they touch the backup repository). Everything after
uses a throwaway container and never touches `dragonsstash-db`.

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
docker cp dragonsstash.dump ds-rehearsal-pg:/tmp/d.dump
docker exec ds-rehearsal-pg pg_restore -U rehearsal -d dragonsstash --no-owner /tmp/d.dump
export REHEARSAL_DB=postgresql://rehearsal:rehearsal@127.0.0.1:55433/dragonsstash
```

## 3. Record counts before

```bash
docker exec ds-rehearsal-pg psql -U rehearsal -d dragonsstash -Atc 'SELECT (SELECT count(*) FROM "User"), (SELECT count(*) FROM "Paint"), (SELECT count(*) FROM "Filament"), (SELECT count(*) FROM "Resin"), (SELECT count(*) FROM "Supply"), (SELECT count(*) FROM "UsageLog"), (SELECT count(*) FROM "Kickstarter"), (SELECT count(*) FROM packages)' > before.txt
```

(Check table names with `docker exec ds-rehearsal-pg psql -U rehearsal -d dragonsstash -c '\dt'` if a count fails; mapped tables use snake_case.)

## 4. Apply the branch's migrations

```bash
git switch feat/catalogue-v2
DATABASE_URL=$REHEARSAL_DB npx prisma migrate status
DATABASE_URL=$REHEARSAL_DB npx prisma migrate deploy
DATABASE_URL=$REHEARSAL_DB npx prisma migrate status   # expect: up to date
```

## 5. Verify

```bash
docker exec ds-rehearsal-pg psql -U rehearsal -d dragonsstash -Atc '<same query as step 3>' > after.txt
diff before.txt after.txt && echo "row counts unchanged"
```

Optionally point a local `npm run dev` at `$REHEARSAL_DB` and click through
Paints, Kickstarters and STLs.

## 6. Clean up

```bash
docker rm -f ds-rehearsal-pg && rm -f dragonsstash.dump before.txt after.txt
```

The dump contains personal data: delete it after the rehearsal.

## Rollback

All catalogue migrations are additive. If a deploy misbehaves, revert the merge
commit; the new tables and nullable columns are ignored by the old code. Do not
drop them in production without a fresh backup.
