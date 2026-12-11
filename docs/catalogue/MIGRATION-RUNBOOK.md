# Migration rehearsal runbook

Merging to `main` deploys automatically and `docker-entrypoint.sh` runs
`prisma migrate deploy` on start. Rehearse every branch that adds a migration
against a copy of last night's backup **before** merging.

The owner runs steps 1–2 from the production deployment directory (the one holding
production `docker-compose.yml` and `.env`, which provides `RESTIC_PASSWORD`).
Everything after uses a throwaway container and never touches `dragonsstash-db`.

## Migrations on `feat/catalogue-v2`

`main` ends at `20260731000000_add_forward_priority_ingestion`. The branch adds, in order:

| Migration | Round | Kind |
|---|---|---|
| `20261209100000_user_role_default_user` | 1 | column default |
| `20261209110000_add_catalogue` | 1 | new tables, nullable `Paint.catalogueVariantId` |
| `20261210120000_range_follow` | 2 | new table |
| `20261210121000_wishlist` | 2 | new table |
| `20261210122000_showcase` | 2 | new table (edited in round 3: no share-token columns) |
| `20261210123000_gift_reservations` | 2 | new table |
| `20261210124000_ofd_variant_fields` | 2 | nullable columns |
| `20261210125000_filament_catalogue_link` | 2 | nullable `Filament.catalogueVariantId` |
| `20261211100000_resin_units` | 3 | enum `AmountUnit`; `Resin.unit` (default `ML`), `openedAt`, `expiresAt`, `batch` |
| `20261211110000_usage_safety` | 3 | **not purely additive**: the four `UsageLog` item foreign keys change from `CASCADE` to `SET NULL`; adds `idempotencyKey` (unique per user) and `itemName`, then backfills `itemName`. No row is changed or removed apart from the backfill. |
| `20261211120000_filament_link_dismissal` | 3 | nullable `Filament.catalogueLinkDismissedAt` |
| `20261211130000_variant_colour` | 3 | nullable colour columns and an index on `product_variants` |
| `20261211140000_colour_dismissals` | 3 | new table |
| `20261211150000_colour_goals` | 3 | new tables |

`git diff --stat main -- prisma/migrations` lists exactly these. Production has never applied the old `20261210122000_showcase` (round 2 never merged), so its changed checksum does not matter there. A database that applied the old version, such as a sandbox, must be rebuilt rather than migrated.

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
docker exec ds-rehearsal-pg psql -v ON_ERROR_STOP=1 -At -U rehearsal -d dragonsstash -c "$COUNTS_SQL" > before.txt
test -s before.txt || echo "before.txt is empty"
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
docker exec ds-rehearsal-pg psql -v ON_ERROR_STOP=1 -At -U rehearsal -d dragonsstash -c "$COUNTS_SQL" > after.txt
test -s after.txt || echo "after.txt is empty"
diff before.txt after.txt && echo "row counts unchanged"
# UsageLog is column 6 of COUNTS_SQL; the FK swap must not change it.
paste -d'|' before.txt after.txt | awk -F'|' '{ if ($6 == $14) print "UsageLog rows unchanged: " $6; else print "UsageLog rows CHANGED: " $6 " -> " $14 }'
# Every log that still points at an item got its name (expect 0).
docker exec ds-rehearsal-pg psql -v ON_ERROR_STOP=1 -At -U rehearsal -d dragonsstash -c 'SELECT count(*) FROM "UsageLog" WHERE "itemName" IS NULL AND COALESCE("filamentId", "resinId", "paintId", "supplyId") IS NOT NULL'
# Item keys are SET NULL (n), the user key stays CASCADE (c).
docker exec ds-rehearsal-pg psql -v ON_ERROR_STOP=1 -At -U rehearsal -d dragonsstash -c 'SELECT conname, confdeltype FROM pg_constraint WHERE conrelid = to_regclass($$"UsageLog"$$) AND contype = $$f$$ ORDER BY conname'
```

Expected output of the last two commands:
- `0`;
- `UsageLog_filamentId_fkey|n`, `UsageLog_paintId_fkey|n`, `UsageLog_resinId_fkey|n`, `UsageLog_supplyId_fkey|n`, `UsageLog_userId_fkey|c`.

Verify that the schema is now fully up to date:

```bash
DATABASE_URL=${REHEARSAL_DB:?run step 2 first} npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
```

Expected output: only the known `packages_search_vector_idx` and `searchVector` drift statements:

```sql
DROP INDEX "packages_search_vector_idx";
ALTER TABLE "packages" DROP COLUMN "searchVector";
```

Nothing else.

Optionally point a local `npm run dev` at `$REHEARSAL_DB` and click through
Paints, Resins, Usage, Kickstarters and STLs.

After the merge, the worker fills catalogue variant colours during each sync.
To fill them without a sync (no network), run in the worker container or checkout:
`DATABASE_URL=… npx tsx src/catalogue/cli.ts --fill-colours`.

**Note on the worker Prisma client:** In the worker container, `worker/Dockerfile`
runs `npx prisma generate`, so the client is current. In a local checkout, `cd worker && npx prisma generate --schema ../prisma/schema.prisma` regenerates only the root client (`node_modules/@prisma/client` at the repo root), leaving the worker's own client stale on schema changes like new `ProductVariant` columns. After running `--fill-colours` locally, verify the fill worked:

```bash
docker exec ds-rehearsal-pg psql -v ON_ERROR_STOP=1 -At -U rehearsal -d dragonsstash -c 'SELECT count(*) FROM product_variants WHERE "colorHex" IS NOT NULL AND "colourComputedFrom" IS DISTINCT FROM "colorHex"'
```

Expected output: `0`.

## 6. Clean up

```bash
# (from production deployment directory)
docker compose exec backup rm -rf /tmp/rehearsal
rm -f dragonsstash.dump

# (from checkout used for steps 3–5)
rm -f before.txt after.txt

# (works from anywhere)
docker rm -fv ds-rehearsal-pg
```

The dump contains personal data: delete it after the rehearsal.

## Rollback

All catalogue migrations are additive except `20261211110000_usage_safety`. If a
deploy misbehaves, revert the merge commit; the new tables and nullable columns
are ignored by the old code. Do not drop them in production without a fresh backup.

After a revert, keep these differences in mind:
- The `UsageLog` item keys stay `SET NULL`. Deleting an item in the old code
  then keeps its logs, and the old history shows them as "Unknown" instead of
  deleting them. Nothing is lost. To restore `CASCADE`, take a backup first.
- The old code reads every resin amount as ml. A resin entered in grams shows
  the right number with the wrong label until round 3 is redeployed.
