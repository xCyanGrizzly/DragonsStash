# Dragon Stash Catalogue v2 — Owner Decisions

Date: 2026-12-09. Follows the Current State Audit in [AUDIT.md](AUDIT.md).
Specification: `DRAGON_STASH_CATALOGUE_V2.md` (proposal, not authorization).

## Data sources

| Domain | Decision | Why |
|---|---|---|
| Paints | **Paintdex** (`github.com/s10-steve/paintdex`), replaces the Arcturus snapshot | MIT; ~5,300 paints across 11 brands; stable slug IDs that are never renamed; per-paint `type`, `discontinued`, ranges file; last commit 2026-12-04. Arcturus has had no data change since 2025-03-27. |
| Filament | **Open Filament Database** (`api.openfilamentdatabase.org/api/v1/`) | MIT data (logos excluded); rebuilt daily (last change 2026-12-09); 187 brands; UUIDs with `moved_from`; GTIN, net and empty-spool weight. SpoolmanDB is smaller, has name-derived IDs, no GTIN, no Siraya Tech. |
| Resin | **Manual entry only** (round 3 removed the Shopify resin fetch). An EU storefront adapter is out of scope. | No open machine-readable resin catalogue exists. Shopify `products.json` returns 429. |
| Two Thin Coats, TAP Flexible Triads | Manual entry | No openly licensed dataset. BrushForge forbids redistribution; other repos are unlicensed. |
| Attribution | Show Paintdex, Arcturus (upstream of Paintdex) and OFD attribution in the UI | Requested by the licences. |

## Product decisions

| # | Topic | Decision |
|---|---|---|
| D1 | GitHub login | **Remove the GitHub OAuth provider.** Credentials + invites only. |
| D2 | Users and visibility | Multiple people log in, mainly for Kickstarters and STLs. Hobby inventory and wishlist belong to the owner and are shown to others. |
| D3 | Showcase | **In-app only** (revised 2026-12-11): a read-only view for logged-in users. The public share link was removed before it shipped and is deferred. Only the owner edits; gift reservations need a logged-in user. |
| D4 | What others see | Wishlist with gift reservations (reserver hidden from the owner), owned collection (no prices or paid amounts), range progress. |
| D5 | Currency / region | **EUR**, prefer EU/NL storefronts. Fix the USD vs EUR default mismatch. |
| D6 | Sync host | **Existing worker**: separate catalogue module, own advisory lock, daily timer, `pg_notify` manual trigger, independent of the Telegram cycle. |
| D7 | Linking existing inventory | **Suggested matches to confirm.** A review screen proposes matches; nothing is linked or merged silently. |
| D8 | Spoolman / printer integration | Not now. Revisit after catalogue and wishlist. |
| D9 | Price tracking | Built-in, later phase: SSRF-safe fetcher, variant-aware offers, price history. Not changedetection.io. |
| D10 | Catalogue price vs paid price | Catalogue/list price is never written into `cost`. It may be shown as a reference only. |

## Approved first scope: P0 + paint slice

P0:
1. Remove GitHub login; new users default to `USER`.
2. Ownership check in `/api/packages/linked`; constant-time API key compare.
3. Stop copying catalogue price into `cost`; fix the kg/g→ml parse in `src/lib/catalog/shopify.ts`.
4. Restrict Kickstarter links to http(s).
5. vitest for the app, with smoke tests for inventory and Kickstarter actions.
6. Migration rehearsal runbook (restore backup → `migrate deploy` → verify).

Paint slice (P1):
1. Additive catalogue schema: brand, range, product, variant, source, source record, sync run.
2. Paintdex importer in the worker: dry-run, transactional upsert, created/updated/unchanged counters, never deletes, marks items missing upstream as unlisted.
3. `/api/catalog/paints` reads from Postgres; nullable `catalogueVariantId` on `Paint`; Owned badge in the catalogue browser.
4. Admin catalogue sync panel (status, counts, manual trigger, ADMIN only).
5. Match-review screen for existing paints (D7).

Out of this round: filament import, wishlist, showcase/sharing, price tracking, colour intelligence, Spoolman.

## Constraints that still apply

- Work on `feat/catalogue-v2`, never directly on `main`: merging to `main` auto-deploys and auto-migrates production.
- Migrations are additive and rehearsed on a restored backup before merge (except `20261211110000_usage_safety`, which also swaps the `UsageLog` item foreign keys from `CASCADE` to `SET NULL`).
- Sync never creates inventory or wishlist entries and never overwrites user fields.

## Status

- 2026-12-10: P0 + paint slice implemented on `feat/catalogue-v2` (see `docs/superpowers/plans/2026-12-09-catalogue-p0-paint-slice.md`). Not merged. Next gate: owner runs `docs/catalogue/MIGRATION-RUNBOOK.md`, reviews, then decides on merge.
- 2026-12-10: Sandbox rehearsal (throwaway Postgres, `main`'s migrations + seed + one Kickstarter, then this branch's `migrate deploy`): both migrations applied; row counts, user roles and a fingerprint of every Paint, Filament, Resin, Supply, Kickstarter and UsageLog row identical before and after; new users default to `USER`; only drift is the known unmodelled `packages.searchVector`. A real Paintdex sync then created 5,403 items; a second run changed nothing. This does not replace the runbook rehearsal on a restored production backup.
- 2026-12-10: Round 2 implemented on `feat/catalogue-v2` (see `docs/superpowers/plans/2026-12-10-catalogue-round-2.md`): round-1 leftovers, paint range progress and follows, wishlist, opt-in showcase with a hashed, revocable share link and logged-in gift reservations (owner never sees the reserver), and the Open Filament Database filament catalogue with `Filament.catalogueVariantId` (Shopify filament fetch retired). Six additive migrations; sandbox Paintdex + OFD syncs ran repeatedly with inventory row counts unchanged. Not merged. Next gate: owner reviews, then runs `docs/catalogue/MIGRATION-RUNBOOK.md` including the six new migrations.
- 2026-12-11: Round 3 implemented on `feat/catalogue-v2` (see `docs/superpowers/plans/2026-12-10-catalogue-round-3.md`, spec `docs/superpowers/specs/2026-12-10-catalogue-round-3-design.md`). Public share links removed (D3 revised; the unshipped `20261210122000_showcase` migration was edited). Resin is manual-only, with an `ML`/`G` unit, opened and expiry dates and a batch; there is no conversion. Usage logging is idempotent, and deleting an item keeps its history (`SetNull` + `itemName`). Also: filament match-review, filament lines on `/ranges`, a colour-first filament picker, and colour intelligence (OKLab library mirrored in the worker, similar paints, paint explorer, collection gaps, colour goals). Six new migrations; only the `UsageLog` foreign-key swap is not purely additive (the swap itself changes no rows, but the same migration backfills `itemName` on existing usage logs). The Paintdex fetch already reuses `worker/src/catalogue/http.ts` (commit `c873cff`). Not merged. Next gate: owner reviews the sandbox walkthrough, then runs `docs/catalogue/MIGRATION-RUNBOOK.md`.

## Lint errors left in protected paths

`npm run lint` reports 7 errors after round 3, all in paths this work may not change (Telegram and STL UI). They are pre-existing and left for a separate change:

| File | Line | Rule |
|---|---|---|
| `src/app/(app)/stls/_components/package-files-drawer.tsx` | 168 | `react-hooks/set-state-in-effect` |
| `src/app/(app)/stls/_components/stl-table.tsx` | 416 | `react-hooks/refs` (refs during render) |
| `src/app/(app)/stls/_components/upload-dialog.tsx` | 42 | `react-hooks/set-state-in-effect` |
| `src/app/(app)/telegram/_components/account-links-drawer.tsx` | 81 | `react-hooks/set-state-in-effect` |
| `src/app/(app)/telegram/_components/channel-picker-dialog.tsx` | 56 | `react-hooks/set-state-in-effect` |
| `src/app/(app)/telegram/_components/join-channel-dialog.tsx` | 40 | `react-hooks/set-state-in-effect` |
| `src/app/(app)/telegram/_components/topics-drawer.tsx` | 62 | `react-hooks/set-state-in-effect` |
