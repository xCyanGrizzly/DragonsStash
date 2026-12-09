# Dragon Stash — Current State Audit

Audit date: 2026-12-09. Repo state: `main` @ `e670cdf`. Read-only audit; no code, schema or deployment was changed.
Owner decisions taken after this audit are in [DECISIONS.md](DECISIONS.md).

## Executive summary

- Dragon Stash is a user-scoped inventory CRUD app with four item tables (Filament, Resin, Paint, Supply) plus a large, tested Telegram/STL subsystem.
- The catalogue, wishlist, price and collection layers in the spec are **largely missing**:
  - No global catalogue in the database. The "catalogue" is an autofill helper: static `paints.json` plus live Shopify fetches.
  - Inventory rows store no catalogue reference, so owned/missing cannot be derived.
  - No wishlist, retail offer, price history, collection, share or reservation model exists.
- Major findings:
  1. The live filament/resin catalogue is probably broken: Elegoo (US, EU) and Siraya Tech `products.json` returned HTTP 429, and empty results are cached for 1h.
  2. Selecting a catalogue item copies the retail price into the paid `cost` field.
  3. Merging to `main` auto-deploys and runs `prisma migrate deploy` in production.
  4. GitHub OAuth sign-up bypasses invites and grants ADMIN (if configured).
- Blockers: no app test framework; OAuth/ADMIN gap.

## Repository and environment

| Item | Value |
|---|---|
| Branch / commit | `main` @ `e670cdfd9f56707141e17e0b75b567a3fb5a7730` |
| Stack | Next.js 16.1.6, React 19.2, TS 5.9, Tailwind 4 + shadcn/ui, Prisma 7.4 + `@prisma/adapter-pg`, PostgreSQL 16, Auth.js v5, Zod v4, TanStack Table |
| Services | `app`, `worker` (TDLib ingestion, vitest), `bot` (profile), `backup` (pg_dump + restic, 03:00), `db`. Coordination via `pg_notify`. |
| Deploy | `.drone.yml`: push to `main` → build 4 images → SSH `docker compose pull && up -d`. `docker-entrypoint.sh` runs `prisma migrate deploy` on start. |
| CI | `.github/workflows/ci.yml`: `npm ci`, `migrate deploy`, `npm run build`. No tests; lint not gating (inferred). |
| Not inspected | Live database, production env/config, Changedetection.io deployment, printers. |

## Existing architecture and data flows

```
Browser ──► Next.js app (src/) ── Prisma ──► PostgreSQL ◄── worker (TDLib ingestion, scheduler, pg LISTEN)
   │            ├─ /api/catalog/paints    ◄── static src/data/catalog/paints.json (7,013 rows, 2026-02-18)
   │            ├─ /api/catalog/filaments ─► live us.elegoo.com + siraya.tech Shopify JSON (1h memory cache)
   │            └─ /api/catalog/resins    ─► same
   └─ CatalogBrowser ─► copies fields into Paint/Filament/Resin form ─► create*() server action ─► per-user row
```

- Catalogue → inventory: `src/components/shared/catalog-browser.tsx` (debounce 300ms, max 200 shown). `handleCatalogSelect` in `paints/_components/paint-form.tsx:84-97` copies name, brand, colour, hex, line, volume and price. No ID persisted.
- Inventory: one row per physical unit. Usage via `UsageLog` + atomic increment (`paints/actions.ts:120-155`, `usage/actions.ts`).
- Search: Prisma `contains`/insensitive OR with server pagination (`src/data/paint.queries.ts:32-63`); catalogue search is in-memory.
- Scheduling/admin exists for Telegram only: `worker/src/scheduler.ts` (60 min, 5 min jitter, overlap guard), `worker/src/db/locks.ts` (advisory locks), `worker/src/fetch-listener.ts:54-63` (LISTEN channels), `IngestionRun` (`schema.prisma:567`), `worker-status-panel.tsx`, `SystemNotification` (`schema.prisma:887`).
- Kickstarter → `KickstarterPackage` → Telegram `Package` (`schema.prisma:814-856`); no coupling to hobby inventory.

## Current data model

| Model (schema.prisma line) | Key fields | Notes |
|---|---|---|
| `User` (18) | `role Role @default(ADMIN)` (25) | Migration `20260304200000_make_all_users_admin`. Credentials sign-up → `USER`; OAuth → `ADMIN` (`src/lib/auth.ts:39-45`). |
| `Filament` (127) | brand, material, color, colorHex (required), diameter, spoolWeight, usedWeight, emptySpoolWeight, `cost Float?` (139) | Free-text brand; no SKU/GTIN/catalogue FK. |
| `Resin` (163) | resinType, color, colorHex, bottleSize, usedML, `cost Float?` (173) | ml only. |
| `Paint` (197) | brand, line, color, colorHex, finish, volumeML, usedML, `cost Float?` (208) | No range ID/code/quantity. |
| `Supply` (278) | category (`constants.ts`), totalAmount, usedAmount, unit, `cost Float?` (289) | No weathering/tools categories. |
| `UsageLog` (323) | itemType, itemId, amount, unit, 4 nullable FKs | Cascade-deleted with item; no idempotency key. |
| `Vendor` (88), `Location` (108), `Tag*` | per-user | Vendor ≈ retailer; no Brand entity. |
| `UserSettings` (348) | currency | `USD` at registration vs `EUR` in `settings.queries.ts`. |
| `Kickstarter`, `KickstarterHost` (global), `KickstarterPackage` | link, filesUrl, statuses | |
| `IngestionRun`, `SystemNotification`, `GlobalSetting` | | Reusable patterns. |

34 linear migrations, latest `20260731000000_add_forward_priority_ingestion`. Money and weights are `Float`.

## Requirement gap matrix

| Requirement / ID | Status | Evidence | Gap / risk | Reuse / extend / replace |
|---|---|---|---|---|
| Global catalogue in DB | Missing | `paints.json`, `src/lib/catalog/shopify.ts` | No identity/provenance | New tables |
| Catalogue ↔ inventory link | Missing | `paint-form.tsx:84-97` copies values | Owned/missing not derivable | Nullable FK on item tables |
| Stable `(source, external_id)` | Missing | `scripts/fetch-paint-data.ts`; 47 duplicate IDs in `paints.json` | Collisions | `SourceRecord` unique key |
| Manual entry (A15) | Complete | 4 create actions + forms | Limited supply categories | Keep, extend |
| Live manufacturer fetch | Partial / fragile | `shopify.ts`: 5-page cap, break on error, hard-coded USD | 429s; failures cached 1h (`cache.ts`); no coalescing | Replace with persisted sync |
| Sync, SyncRun, admin health (A01, A04, A17) | Missing (catalogue) | Telegram equivalents exist | — | Copy patterns |
| Search discovery (A02) | Missing | in-memory only | — | Later |
| Idempotent/concurrent import (A03) | Missing | — | — | Unique keys + transactional upsert |
| Non-destructive refresh (A05) | N/A today | — | Critical once linked | Catalogue never writes inventory fields |
| Paint colour data | Partial | `Paint.colorHex` required | No provenance; no "unknown" | Optional hex on catalogue |
| Range progress (A06, A07) | Missing | — | — | `ProductRange` |
| Colour suggestions (A08) | Missing | — | — | Later |
| Wishlist + URL import (A09) | Missing | — | — | New |
| SSRF-safe fetch (A10) | Missing, no exposure today | only fixed hosts fetched | Needed before URL import | New module |
| Offers / price history (A11) | Missing | price → `cost` in `paint-form.tsx:97`, `filament-form.tsx:98`, `resin-form.tsx:94` | Paid price corrupted | Stop autofill; new models later |
| Share / reservation (A12) | Missing | — | — | New |
| Separate spools (A13) | Partial | one row per spool; no idempotency key | Double deductions | Idempotency key |
| Resin weight vs volume (A14) | Partial | `shopify.ts:286-287` treats kg/g as ml | Silent conversion bug | Explicit units |
| Kickstarter regression (A16) | No tests | `CLAUDE.md` "No test framework" | Unverifiable | Add vitest |
| Roles / admin (A17) | Partial | `requireAdmin` in `telegram/actions.ts:16-25`; `src/lib/telegram/api-auth.ts` | OAuth→ADMIN; non-constant-time compare | Fix |
| Migration rehearsal (A18) | Partial | `backup/backup.sh` | Auto-migrate on deploy | Runbook |

## Integration and source audit

Checks on 2026-12-09, read-only public requests. V = verified, U = unverified/inferred.

| Source | Present? | Access / format | Licence / rights | Coverage / freshness | Fit |
|---|---|---|---|---|---|
| Arcturus5404/miniature-paints | Yes (`scripts/fetch-paint-data.ts`) | V: Markdown tables, no IDs | V: MIT ©2022; README says personal projects | V: last data change 2025-03-27 | Replace |
| Paintdex | No | V: `data/paints/*.json` + `data/ranges.json`; no API | V: MIT; data derived from Arcturus; Contrast hexes from GW chart | V: 11 brands, ~5,300 paints, commit 2026-12-04; stable slugs. Gaps: no Two Thin Coats; Fanatic codes null; no Army Painter discontinued flags | Primary paint source |
| BrushForge | No | V: web only; robots.txt blocks AI crawlers | V: personal use, no redistribution | V: 3,414 paints incl. Two Thin Coats | Do not use |
| Layer Mixer / Paint-Equivalent-Finder / pot-shots | No | U | Unrecognised / no licence | U | Not usable |
| TAP Flexible Triads | No | V: explainer page only; store 429 | Manufacturer content | U: 27 × 6 | Manual |
| Open Filament Database | No | V: static JSON API, CSV, NDJSON, SQLite, Spoolman feed | V: MIT data, logos excluded, attribution requested | V: daily; 187 brands, 25.5k sizes; Elegoo, eSUN, Siraya Tech, Creality; UUIDs + `moved_from`; GTIN | Primary filament source |
| SpoolmanDB | No | V: `filaments.json` 6.4 MB | V: MIT | V: 2026-11-18; name IDs; no GTIN; no Siraya | Secondary/skip |
| Spoolman | No | V: `PUT /api/v1/spool/{id}/use`, websocket, Moonraker | V: MIT; U: no built-in auth | V: v0.27.1 | Later, behind auth proxy |
| Elegoo Shopify | Yes (US) | V: 429 on first request (US + EU); `www` signals `ai-train=no` | Undocumented, no licence | eu.elegoo.com exists | Fallback with backoff |
| Siraya Tech | Yes | V: 429; settings on Google Drive | None stated | — | Out of scope |
| LayerCaliber / Mr Resin | No | V: web only | Mr Resin ToS forbids scraping | — | Do not use |
| Resin catalogue | — | No open machine-readable source found | — | — | Manual + optional adapter |
| Changedetection.io | No | V: REST `/api/v1`, `x-api-key`, `restock_diff`, Apprise | V: Apache-2.0 | V: 0.71.1; not variant-aware | Not chosen (D9) |
| Wilik / Munus / Yaadegar | No | V: JSON-LD/OG extraction | V: MIT | Active | Yaadegar SSRF guard as pattern |

## Security, reliability and migration risks

| # | Severity | Evidence | Impact | Mitigation | Blocks next phase? |
|---|---|---|---|---|---|
| R1 | High (if OAuth on) | `src/lib/auth.ts:39-45, 83-90` | Uninvited GitHub users become ADMIN | Remove provider (D1) | Yes |
| R2 | High (process) | `.drone.yml`, `docker-entrypoint.sh` | Merged migrations hit production immediately | Feature branch, additive migrations, rehearsal | Yes |
| R3 | Medium | `shopify.ts`, `cache.ts` | Empty catalogue; upstream hammering | Persisted sync | No |
| R4 | Medium | 3 forms copy price → `cost` | Paid price corrupted | Remove autofill | No |
| R5 | Medium | `UsageLog` cascade; no idempotency key | History loss; double deduction | Archive; idempotency key | Phase 5 |
| R6 | Low–Med | `src/app/api/packages/linked/route.ts:19` | Cross-user IDOR | Ownership check | No |
| R7 | Low | `src/lib/telegram/api-auth.ts:19` | Timing side channel | `timingSafeEqual` | No |
| R8 | Low (U) | `kickstarter.schema.ts:5-6`, `kickstarter-columns.tsx:80,109` | Possible `javascript:` href | http(s) only | No |
| R9 | Medium (future) | no SSRF guard | URL import risk | Guard first | Yes, for URL import |
| R10 | Medium | `shopify.ts:286-287` | Wrong resin volumes | Explicit units | No |
| R11 | Medium | no app tests; 9 ESLint errors | Regressions unmeasured | vitest; fix/gate lint | Yes |
| R12 | Low | Float money; USD/EUR default mismatch | Rounding; mixed currency | Decimal in new tables; EUR (D5) | No |

## Recommended options

- **Option A (chosen): minimal incremental.** Keep the four inventory tables. Add catalogue tables and a nullable `catalogueVariantId` (SetNull) on item tables. Importers in the worker with their own lock and trigger. `/api/catalog/*` reads Postgres. Linking via review. Rollback = drop new tables/column.
- **Option B: unified `InventoryItem`.** Large data migration under auto-migrate; not justified yet.

## Prioritized implementation backlog

| Pri | Task | Depends on | Likely files / models | Acceptance IDs | Effort | Risk |
|---|---|---|---|---|---|---|
| P0 | vitest for app + smoke tests | — | `package.json`, `vitest.config.ts` | A16 | S | Low |
| P0 | Remove GitHub login, default USER | — | `src/lib/auth.ts` | A17 | S | Low |
| P0 | Stop price→cost autofill; fix kg→ml | — | 3 forms, `shopify.ts` | A14 | S | Low |
| P0 | IDOR fix; constant-time compare; http(s) links | — | route, `api-auth.ts`, schema | A17 | S | Low |
| P0 | Migration rehearsal runbook | — | `docs/` | A18 | S | Low |
| P1 | Additive catalogue schema | P0 tests | `schema.prisma`, migration | A03, A05 | M | Med |
| P1 | Paintdex importer | schema | `worker/src/catalogue/` | A01, A03–A05 | M | Low |
| P1 | Catalogue API from DB; `Paint.catalogueVariantId`; Owned badge | importer | `api/catalog/paints`, `catalog-browser.tsx`, `paint-form.tsx` | A01, A15 | M | Med |
| P1 | Admin sync panel | SyncRun | admin tab, `fetch-listener.ts` | A17 | M | Low |
| P1 | Match-review screen for existing paints | linking | new page | A05 | M | Med |
| P2 | OFD filament importer + weight basis | P1 | `worker/src/catalogue/ofd.ts` | A01–A05, A13 | M | Low |
| P2 | Retire live Shopify fetch; optional EU resin adapter | P1 | `src/lib/catalog/*` | A04 | S | Low |
| P3 | Range progress, follow range, new releases | P1 | queries | A06, A07 | M | Low |
| P4 | Wishlist (explicit add only) | P1 | new model/pages | A06, A09 | M | Low |
| P4 | Showcase: in-app read-only view + revocable share link, reservations | wishlist | new models | A12 | M | Med |
| P4 | SSRF-safe fetcher, URL import, offers, price history | wishlist | `src/lib/fetch/*` | A09–A11 | L | High |
| P5 | Colour intelligence | P3 | `src/lib/colour/*` | A08 | M | Low |
| P5 | Usage idempotency; optional Spoolman bridge | P2 | `UsageLog` | A13 | L | Med |

## Verification and limitations

- Commands (read-only): git status/branch/rev-parse/log/ls-files, grep, file reads; Python stats on `paints.json` (7,013 rows, 20 brands, 47 duplicate IDs, 2,031 without code, 6,316 "Matte").
- Worker tests (`worker/`, `npx vitest run`, DB mocked): 145 passed, 6 failed — all `ENOENT mkdtemp '/tmp/zips/…'` because `WORKER_TEMP_DIR` defaults to `/tmp/zips` (`worker/src/util/config.ts:4`). Environment issue.
- ESLint (`npx eslint src`): 9 errors, 16 warnings (React hooks rules in Telegram/STL/notification components).
- Not run: `next build`, `tsc`, anything against a database, the bot.
- External checks hit GitHub anonymous rate limits and storefront 429s; not retried.
