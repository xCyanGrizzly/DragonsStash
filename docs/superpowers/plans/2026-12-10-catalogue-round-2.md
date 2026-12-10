# Catalogue v2 — Round 2 (Ranges, Wishlist, Showcase, Reservations, OFD Filaments) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the round-1 leftovers, then add range progress, a wishlist, an opt-in showcase with a revocable share link and gift reservations, and a Postgres-backed filament catalogue imported from the Open Filament Database (OFD).

**Architecture:** Additive only. Six new migrations add new tables (`range_follows`, `wishlist_items`, `showcases`, `gift_reservations`) and nullable columns (`catalogue_products.material`, `product_variants.diameterMm/emptySpoolWeightG`, `Filament.catalogueVariantId`). App reads go through new `src/data/*.queries.ts` files with explicit `select`s; every mutation is keyed on the session user (`updateMany`/`deleteMany where {id, userId}`). The worker's round-1 sync machinery is generalised into `runSourceSync` (lock per source, sync run bookkeeping, dry run, plan guard) and gains an `ofd/` adapter that downloads one bounded JSON dump. The public share page lives outside the auth middleware, is read-only and `noindex`.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7.4 + PostgreSQL 16, Auth.js v5, Zod v4 (`zod/v4`), vitest 3 (app + worker), Node 20 `fetch`, `node:crypto`.

**Spec:** `.superpowers/round2-scope.md` (binding scope and rulings R2-1…R2-5), `docs/catalogue/DECISIONS.md` (D1–D10), backlog in `docs/catalogue/AUDIT.md`. Round-1 plan (conventions): `docs/superpowers/plans/2026-12-09-catalogue-p0-paint-slice.md`.

## Global Constraints

- Branch `feat/catalogue-v2` only; never `main`. No push, PR or merge.
- Production runs on this host: never touch containers `dragonsstash*`, `lorehaven*`, `gitea`, `traefik`, `drone`; never run `docker compose`; never use port 55432.
- Every Prisma CLI / DB command sets `DATABASE_URL` inline to the sandbox: `postgresql://sandbox:sandbox@127.0.0.1:55439/dragonsstash` (container `ds-sandbox-pg`, already migrated and Paintdex-synced). psql: `docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc '<sql>'`.
- Migrations additive only (new tables, nullable columns, new indexes). Hand-written SQL in `prisma/migrations/2026121012xxxx_<name>/migration.sql`. **Never** include `DROP INDEX "packages_search_vector_idx";` or `ALTER TABLE "packages" DROP COLUMN "searchVector";` — `prisma migrate diff` always prints these two (unmodelled raw-SQL objects); strip them, never apply them.
- Sync never creates or edits `Paint`, `Filament`, `Resin`, `Supply`, `UsageLog`, `WishlistItem` or `GiftReservation` rows, never overwrites user fields, never deletes catalogue rows (missing → `UNLISTED`). Catalogue/list price is never written into any `cost` field (D10) and no price data is stored (R2-5).
- External data is untrusted: validate and bound sizes, counts and string lengths against DB column widths; no `String()` on untrusted objects; `redirect: "error"`; timeouts.
- Wishlist URLs are stored as text and **never fetched** (no SSRF surface this round).
- Showcase and share queries select explicit columns and never return `cost`, `purchaseDate`, `notes`, `vendor*`, `location*`, e-mail, or wishlist `note`.
- Owner-facing queries, pages and APIs never expose who reserved an item (R2-2).
- Share token: 32 random bytes, base64url (43 chars), stored only as SHA-256 hex; revoke = clear, regenerate = rotate (R2-4).
- No new runtime or dev dependencies.
- Don't read or print secrets from `.env`. Don't commit `.claude/settings.local.json`.
- The tool channel decodes backslash-u escapes: never write them in code; use literal characters or `String.fromCharCode`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- After `npx tsc --noEmit`, if `tsconfig.tsbuildinfo` changed, restore it: `git checkout tsconfig.tsbuildinfo`.
- Baselines before this plan: app `npm test` = 72 passed (12 files); worker `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run` = 211 passed (23 files); `npm run lint` = 9 pre-existing errors (STL/Telegram/notification files), nothing else allowed.

## Review Focus

1. **A forged or foreign id on any new mutation** (another user's wishlist item, range id that is not a paint range, a reservation that is not yours): nothing is written, the reply is "Not found". → `updateMany/deleteMany where {id, userId}` tests in Tasks 4, 8; range kind check in Task 3.
2. **An old, revoked, rotated or malformed share link, or a showcase that was switched off**: the share page 404s; a malformed token never reaches the database. → `getShowcaseByToken` tests (Task 6) and the middleware/header tests (Task 7).
3. **The owner looks at their own wishlist or their own showcase while an item is reserved**: they see "Reserved", never who. → `toShowcaseWishlist` test with the owner as viewer (Task 6), `getWishlist` and showcase `select` tests (Task 8).
4. **OFD serves a truncated, oversized, version-mismatched or absurd dump** (a 1e9 g spool, a 70-char article number, a missing parent row): oversize/mismatch fails the whole run; a bad row is skipped (kept, not `UNLISTED`); the error budget fails the run when too many rows are bad. → Task 9 tests.
5. **OFD renames a spool (its `uuid` moves into `moved_from`)**: the existing variant — and every user filament linked to it — survives; the record is renamed, not marked `UNLISTED` and re-created. → `resolveMoves` test (Task 9) and apply rename test (Task 10).

---

## File Structure

**App (root)**
- `src/test/mocks.ts` — add `upsert` and the delegates the new code calls.
- `src/lib/catalogue/count-label.ts` — catalogue browser count text.
- `src/lib/catalogue/new-release.ts` — "new release" rule.
- `src/lib/catalogue/ofd-material.ts` — OFD material → app `MATERIALS`.
- `src/lib/catalogue/attribution.ts` — add `OFD_ATTRIBUTION` and `CATALOGUE_SYNC_SOURCES` (keys, labels, attribution per source).
- `src/lib/security/share-token.ts` — token generate/hash/shape check.
- `src/lib/security/share-headers.ts` — response headers + robots for `/share/*`.
- `src/data/range-progress.queries.ts`, `src/data/wishlist.queries.ts`, `src/data/showcase.queries.ts` — reads.
- `src/data/catalogue.queries.ts` — `total`, UNLISTED code fix, `kind` on `resolveCatalogueVariantId`, `searchCatalogueFilaments`.
- `src/schemas/wishlist.schema.ts`; `src/schemas/filament.schema.ts` (+`catalogueVariantId`).
- `src/types/wishlist.types.ts` — `InventoryPrefill`, `WishlistEntry`.
- `src/types/catalog.types.ts` — `total`, `diameter`, `emptySpoolWeight`.
- `src/app/(app)/ranges/{page.tsx,actions.ts,[rangeId]/page.tsx,_components/follow-button.tsx}`.
- `src/app/(app)/wishlist/{page.tsx,actions.ts,_components/wishlist-view.tsx,_components/wishlist-item-dialog.tsx}`.
- `src/app/(app)/showcase/{page.tsx,actions.ts,reservation-actions.ts,[userId]/page.tsx,_components/showcase-settings.tsx,_components/reserve-button.tsx}`.
- `src/components/showcase/showcase-view.tsx` — shared read-only renderer.
- `src/components/shared/add-to-wishlist-button.tsx`.
- `src/app/share/[token]/page.tsx` — public, read-only, noindex.
- Modified: `src/lib/auth.config.ts`, `next.config.ts`, `src/lib/constants.ts`, both sidebars, `catalog-browser.tsx`, `api/catalog/paints/route.ts`, `api/catalog/filaments/route.ts`, `src/lib/catalog/shopify.ts`, paint/filament/resin/supply form + modal, `filaments/actions.ts`, `catalogue/{actions.ts,page.tsx,_components/catalogue-sync-panel.tsx}`, `prisma/schema.prisma`, `.github/workflows/ci.yml`, `CLAUDE.md`, `docs/catalogue/DECISIONS.md`.

**Worker**
- `worker/src/catalogue/http.ts` — bounded JSON GET (generic).
- `worker/src/catalogue/ofd/schema.ts` — record types, validating parsers, join.
- `worker/src/catalogue/ofd/fetch.ts` — index + dump download, version check, error budget.
- `worker/src/catalogue/ofd/normalise.ts` — spool normalisation, content hash, `resolveMoves`.
- `worker/src/catalogue/ofd/apply.ts` — filament writes in one transaction.
- Modified: `run.ts` (generic `runSourceSync`, `runOfdSync`), `payload.ts`, `schedule.ts`, `cli.ts`, `worker/src/fetch-listener.ts`.

---

## Sandbox database (used by Tasks 3–11)

Already running and migrated through `20261209110000_add_catalogue`, with 11 Paintdex brands / 112 ranges / 5403 products. Check it before Task 3:

```bash
ss -ltn | grep ':55439 '            # must show the sandbox listener
docker ps --filter name=ds-sandbox-pg --format '{{.Names}} {{.Status}}'
export SANDBOX_DB=postgresql://sandbox:sandbox@127.0.0.1:55439/dragonsstash
```

**Migration procedure (every schema task):**

```bash
DATABASE_URL=$SANDBOX_DB npx prisma migrate deploy
DATABASE_URL=$SANDBOX_DB npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
npx prisma generate
(cd worker && npx prisma generate --schema ../prisma/schema.prisma)
```

Expected `migrate diff` output — **exactly** these two statements (with their `-- DropIndex` / `-- AlterTable` comment lines) and nothing else. Anything more means the hand-written SQL and the schema disagree: fix the SQL (if not yet committed) and re-run. Never put these two lines into a migration. `--exit-code` cannot be used because of them.

```sql
DROP INDEX "packages_search_vector_idx";
ALTER TABLE "packages" DROP COLUMN "searchVector";
```

---

### Task 1: Round-1 leftovers A — CI worker tests, inventory action smoke tests, non-vacuous link test [sonnet]

**Files:**
- Modify: `.github/workflows/ci.yml`
- Modify: `src/test/mocks.ts`
- Modify: `src/app/(app)/paints/link/actions.test.ts` (test "refuses another user's paint")
- Create: `src/app/(app)/filaments/actions.test.ts`
- Create: `src/app/(app)/resins/actions.test.ts`
- Create: `src/app/(app)/supplies/actions.test.ts`

**Interfaces:**
- Consumes (unchanged, existing): `createFilament(input: unknown): Promise<ActionResult<{ id: string }>>`, `updateFilament(id: string, input: unknown)`, `deleteFilament(id: string)`, `archiveFilament(id: string)`, `logFilamentUsage(filamentId: string, input: unknown)`; same five for `Resin`/`Supply` (`createResin`, `updateResin`, `deleteResin`, `archiveResin`, `logResinUsage`, `createSupply`, `updateSupply`, `deleteSupply`, `archiveSupply`, `logSupplyUsage`).
- Produces: `prismaMock` delegates `filament`, `resin`, `supply`, `usageLog`, `sourceRecord`, `productRange`, `rangeFollow`, `wishlistItem`, `showcase`, `giftReservation`, each with `upsert` in addition to the existing methods. Later tasks rely on these names.

- [ ] **Step 1: Extend the shared mocks**

Replace the `delegate()` function and `prismaMock` object in `src/test/mocks.ts` with:

```ts
/** Model delegate with the Prisma methods our actions and queries call. */
function delegate() {
  return {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    createMany: vi.fn(),
    groupBy: vi.fn(),
  };
}

export const prismaMock = {
  kickstarter: delegate(),
  kickstarterPackage: delegate(),
  paint: delegate(),
  filament: delegate(),
  resin: delegate(),
  supply: delegate(),
  usageLog: delegate(),
  productVariant: delegate(),
  productRange: delegate(),
  catalogueProduct: delegate(),
  catalogueBrand: delegate(),
  catalogueSource: delegate(),
  catalogueSyncRun: delegate(),
  sourceRecord: delegate(),
  rangeFollow: delegate(),
  wishlistItem: delegate(),
  showcase: delegate(),
  giftReservation: delegate(),
  user: delegate(),
  $transaction: vi.fn(async (fn: unknown) =>
    typeof fn === "function" ? (fn as (tx: unknown) => unknown)(prismaMock) : Promise.all(fn as unknown[]),
  ),
  $executeRawUnsafe: vi.fn(),
};
```

- [ ] **Step 2: Make the non-owner link test assert the write the action actually uses**

In `src/app/(app)/paints/link/actions.test.ts`, test `"refuses another user's paint"`, replace

```ts
    expect(prismaMock.paint.update).not.toHaveBeenCalled();
```

with

```ts
    expect(prismaMock.paint.updateMany).not.toHaveBeenCalled();
```

- [ ] **Step 3: Write the filament action smoke tests**

Create `src/app/(app)/filaments/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createFilament, updateFilament, deleteFilament, archiveFilament, logFilamentUsage } from "./actions";

const valid = {
  name: "PLA Basic Black", brand: "Bambu Lab", material: "PLA", color: "Black", colorHex: "#000000",
  diameter: 1.75, spoolWeight: 1000, usedWeight: 0, emptySpoolWeight: 250, cost: 19.99,
};

beforeEach(() => vi.clearAllMocks());

describe("filament actions", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createFilament(valid)).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.filament.create).not.toHaveBeenCalled();
  });

  it("rejects invalid input without writing", async () => {
    signedIn("user-1");
    expect(await createFilament({ ...valid, colorHex: "black" })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.filament.create).not.toHaveBeenCalled();
  });

  it("creates the filament for the signed-in user, ignoring a smuggled userId", async () => {
    signedIn("user-1");
    prismaMock.filament.create.mockResolvedValue({ id: "f1" });
    expect(await createFilament({ ...valid, userId: "user-2" })).toEqual({ success: true, data: { id: "f1" } });
    expect(prismaMock.filament.create.mock.calls[0][0].data).toMatchObject({ userId: "user-1", name: "PLA Basic Black", cost: 19.99 });
  });

  it("refuses to update another user's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await updateFilament("f-other", valid)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.findFirst.mock.calls[0][0].where).toEqual({ id: "f-other", userId: "user-1" });
    expect(prismaMock.filament.update).not.toHaveBeenCalled();
    expect(prismaMock.filament.updateMany).not.toHaveBeenCalled();
  });

  it("refuses to delete another user's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await deleteFilament("f-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.delete).not.toHaveBeenCalled();
    expect(prismaMock.filament.deleteMany).not.toHaveBeenCalled();
  });

  it("toggles archived on an owned filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1", archived: false });
    expect(await archiveFilament("f1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.filament.update).toHaveBeenCalledWith({ where: { id: "f1" }, data: { archived: true } });
  });

  it("logs usage in grams and increments usedWeight in one transaction", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    expect(await logFilamentUsage("f1", { amount: 25 })).toEqual({ success: true, data: undefined });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({
      itemType: "FILAMENT", filamentId: "f1", amount: 25, unit: "g", userId: "user-1",
    });
    expect(prismaMock.filament.update).toHaveBeenCalledWith({ where: { id: "f1" }, data: { usedWeight: { increment: 25 } } });
  });

  it("rejects a non-positive usage amount", async () => {
    signedIn("user-1");
    expect(await logFilamentUsage("f1", { amount: 0 })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 4: Write the resin action smoke tests**

Create `src/app/(app)/resins/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createResin, updateResin, deleteResin, archiveResin, logResinUsage } from "./actions";

const valid = { name: "Standard Grey", brand: "Elegoo", resinType: "Standard", color: "Grey", colorHex: "#808080", bottleSize: 1000, usedML: 0 };

beforeEach(() => vi.clearAllMocks());

describe("resin actions", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createResin(valid)).toEqual({ success: false, error: "Unauthorized" });
  });

  it("rejects an unknown resin type", async () => {
    signedIn("user-1");
    expect(await createResin({ ...valid, resinType: "Plutonium" })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.resin.create).not.toHaveBeenCalled();
  });

  it("creates the resin for the signed-in user", async () => {
    signedIn("user-1");
    prismaMock.resin.create.mockResolvedValue({ id: "r1" });
    expect(await createResin({ ...valid, userId: "user-2" })).toEqual({ success: true, data: { id: "r1" } });
    expect(prismaMock.resin.create.mock.calls[0][0].data.userId).toBe("user-1");
  });

  it("refuses to update another user's resin", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue(null);
    expect(await updateResin("r-other", valid)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.resin.findFirst.mock.calls[0][0].where).toEqual({ id: "r-other", userId: "user-1" });
    expect(prismaMock.resin.update).not.toHaveBeenCalled();
    expect(prismaMock.resin.updateMany).not.toHaveBeenCalled();
  });

  it("refuses to delete or archive another user's resin", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue(null);
    expect(await deleteResin("r-other")).toEqual({ success: false, error: "Not found" });
    expect(await archiveResin("r-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.resin.delete).not.toHaveBeenCalled();
    expect(prismaMock.resin.update).not.toHaveBeenCalled();
  });

  it("logs usage in ml and increments usedML", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue({ id: "r1" });
    expect(await logResinUsage("r1", { amount: 40 })).toEqual({ success: true, data: undefined });
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemType: "RESIN", resinId: "r1", unit: "ml", amount: 40, userId: "user-1" });
    expect(prismaMock.resin.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { usedML: { increment: 40 } } });
  });
});
```

- [ ] **Step 5: Write the supply action smoke tests**

Create `src/app/(app)/supplies/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createSupply, updateSupply, deleteSupply, archiveSupply, logSupplyUsage } from "./actions";

const valid = { name: "Holo Glitter", brand: "Generic", category: "Glitter", totalAmount: 100, usedAmount: 0, unit: "g" };

beforeEach(() => vi.clearAllMocks());

describe("supply actions", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createSupply(valid)).toEqual({ success: false, error: "Unauthorized" });
  });

  it("stores empty colour fields as null", async () => {
    signedIn("user-1");
    prismaMock.supply.create.mockResolvedValue({ id: "s1" });
    expect(await createSupply({ ...valid, color: "", colorHex: "" })).toEqual({ success: true, data: { id: "s1" } });
    expect(prismaMock.supply.create.mock.calls[0][0].data).toMatchObject({ userId: "user-1", color: null, colorHex: null });
  });

  it("refuses to update, delete or archive another user's supply", async () => {
    signedIn("user-1");
    prismaMock.supply.findFirst.mockResolvedValue(null);
    expect(await updateSupply("s-other", valid)).toEqual({ success: false, error: "Not found" });
    expect(await deleteSupply("s-other")).toEqual({ success: false, error: "Not found" });
    expect(await archiveSupply("s-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.supply.update).not.toHaveBeenCalled();
    expect(prismaMock.supply.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.supply.delete).not.toHaveBeenCalled();
  });

  it("logs usage in the supply's own unit", async () => {
    signedIn("user-1");
    prismaMock.supply.findFirst.mockResolvedValue({ id: "s1", unit: "sheets" });
    expect(await logSupplyUsage("s1", { amount: 3 })).toEqual({ success: true, data: undefined });
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemType: "SUPPLY", supplyId: "s1", unit: "sheets", amount: 3 });
    expect(prismaMock.supply.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { usedAmount: { increment: 3 } } });
  });
});
```

- [ ] **Step 6: Run the app tests**

Run: `npm test`
Expected: PASS — 12 + 3 = 15 files, 72 + 19 = 91 tests. (These pin existing behaviour, so they pass on first run. To confirm the ownership tests bite, temporarily change `where: { id, userId: session.user.id }` to `where: { id }` in `updateFilament` — the "refuses to update" test must fail — then revert.)

- [ ] **Step 7: Run worker tests in CI**

In `.github/workflows/ci.yml`, replace the `Setup Node.js` step and add three steps directly after `Unit tests`:

```yaml
      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
          cache-dependency-path: |
            package-lock.json
            worker/package-lock.json
```

```yaml
      - name: Install worker dependencies
        working-directory: worker
        run: npm ci

      - name: Generate worker Prisma client
        working-directory: worker
        run: npx prisma generate --schema ../prisma/schema.prisma

      - name: Worker unit tests
        working-directory: worker
        run: WORKER_TEMP_DIR="$(mktemp -d)" npm test
```

Verify locally that the same commands work:

Run: `(cd worker && npx prisma generate --schema ../prisma/schema.prisma && WORKER_TEMP_DIR="$(mktemp -d)" npm test)`
Expected: `Test Files  23 passed (23)`, `Tests  211 passed (211)`.

Run: `python3 -c "import yaml,sys; yaml.safe_load(open('.github/workflows/ci.yml'))" && echo ok`
Expected: `ok`

- [ ] **Step 8: Commit**

```bash
git add .github/workflows/ci.yml src/test/mocks.ts "src/app/(app)/paints/link/actions.test.ts" \
  "src/app/(app)/filaments/actions.test.ts" "src/app/(app)/resins/actions.test.ts" "src/app/(app)/supplies/actions.test.ts"
git commit -m "test: run worker tests in CI, add inventory action smoke tests

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Round-1 leftovers B — MAX_ERRORS branch, UNLISTED code search, honest browser count [sonnet]

**Files:**
- Modify: `worker/src/catalogue/paintdex/fetch.test.ts`
- Modify: `src/data/catalogue.queries.ts` (`searchCataloguePaints`)
- Modify: `src/data/catalogue.queries.test.ts`
- Modify: `src/types/catalog.types.ts` (`CatalogResponse`)
- Modify: `src/app/api/catalog/paints/route.ts`
- Create: `src/app/api/catalog/paints/route.test.ts`
- Create: `src/lib/catalogue/count-label.ts`, `src/lib/catalogue/count-label.test.ts`
- Modify: `src/components/shared/catalog-browser.tsx`

**Interfaces:**
- Consumes: `fetchPaintdexSnapshot(fetchImpl)`, `searchCataloguePaints(userId, opts)`.
- Produces:
  - `searchCataloguePaints(userId: string, opts: { brand?: string; search?: string; limit?: number }): Promise<{ items: CatalogItem[]; brands: CatalogBrand[]; total: number } | null>` — `total` = matching listed products before `take`.
  - `CatalogResponse` gains `total?: number` (matching items before the display limit).
  - `CATALOG_DISPLAY_LIMIT = 200` and `catalogCountLabel(shown: number, total: number): string` from `src/lib/catalogue/count-label.ts`.

- [ ] **Step 1: Pin the absolute MAX_ERRORS branch (worker)**

Append inside the `describe("fetchPaintdexSnapshot", …)` block of `worker/src/catalogue/paintdex/fetch.test.ts`:

```ts
  it("refuses more than MAX_ERRORS invalid records even when the error ratio is under 10%", async () => {
    const good = Array.from({ length: 9_500 }, (_, i) => ({ ...paint, id: `army-painter-ok-${i}` }));
    const bad = Array.from({ length: 1_001 }, (_, i) => ({ ...paint, id: `army-painter-bad-${i}`, hex: "red" }));
    const routes = { ...base, [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: [...good, ...bad] };
    // 1001 / 10501 = 9.5 % — only the absolute limit can trip.
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/Paintdex: 1001 of 10501 records invalid; refusing/);
  });

  it("accepts exactly MAX_ERRORS invalid records when the ratio is under 10%", async () => {
    const good = Array.from({ length: 9_500 }, (_, i) => ({ ...paint, id: `army-painter-ok-${i}` }));
    const bad = Array.from({ length: 1_000 }, (_, i) => ({ ...paint, id: `army-painter-bad-${i}`, hex: "red" }));
    const routes = { ...base, [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: [...good, ...bad] };
    const snap = await fetchPaintdexSnapshot(fakeFetch(routes));
    expect(snap.paints).toHaveLength(9_500);
    expect(snap.errors).toHaveLength(1_000);
  });
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/paintdex/fetch.test.ts`
Expected: PASS (pins existing behaviour). Confirm it bites: temporarily change `errors.length > MAX_ERRORS ||` to `false ||` in `fetch.ts`; the first new test must FAIL; revert.

- [ ] **Step 2: Write failing query tests (UNLISTED code match, total)**

Append to the `describe("searchCataloguePaints", …)` block in `src/data/catalogue.queries.test.ts`:

```ts
  it("never matches a product through an UNLISTED variant's code", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValue(1);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);

    await searchCataloguePaints("user-1", { search: "72.001" });
    const where = prismaMock.catalogueProduct.findMany.mock.calls[0][0].where;
    expect(where.OR).toContainEqual({
      variants: { some: { code: { contains: "72.001", mode: "insensitive" }, status: { not: "UNLISTED" } } },
    });
  });

  it("returns the total number of matches, not just the page size", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValueOnce(5403).mockResolvedValueOnce(812);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);

    const res = await searchCataloguePaints("user-1", { search: "red" });
    expect(res!.total).toBe(812);
    expect(prismaMock.catalogueProduct.count.mock.calls[1][0].where).toEqual(
      prismaMock.catalogueProduct.findMany.mock.calls[0][0].where,
    );
  });
```

Run: `npx vitest run src/data/catalogue.queries.test.ts`
Expected: FAIL — `toContainEqual` mismatch (no `status` in the code clause) and `total` undefined.

- [ ] **Step 3: Implement in `searchCataloguePaints`**

In `src/data/catalogue.queries.ts`:

Change the return type line to:

```ts
): Promise<{ items: CatalogItem[]; brands: CatalogBrand[]; total: number } | null> {
```

Replace the code clause in `where.OR`:

```ts
      { variants: { some: { code: { contains: s, mode: "insensitive" }, status: { not: "UNLISTED" } } } },
```

Replace `const [products, brandCounts] = await Promise.all([` … `]);` with the same list plus a filtered count as the third element:

```ts
  const [products, brandCounts, total] = await Promise.all([
    prisma.catalogueProduct.findMany({
      where,
      orderBy: [{ brand: { name: "asc" } }, { name: "asc" }],
      take: opts.limit ?? 200,
      select: {
        id: true, name: true, status: true, paintType: true, metallic: true,
        brand: { select: { name: true } },
        range: { select: { name: true } },
        variants: { where: { status: { not: "UNLISTED" } }, orderBy: { id: "asc" }, take: 1, select: { id: true, code: true, colorHex: true, volumeMl: true } },
      },
    }),
    prisma.catalogueProduct.groupBy({
      by: ["brandId"],
      where: { kind: "PAINT", status: { not: "UNLISTED" } },
      _count: { _all: true },
    }),
    prisma.catalogueProduct.count({ where }),
  ]);
```

and the final line to `return { items, brands, total };`.

Run: `npx vitest run src/data/catalogue.queries.test.ts`
Expected: PASS.

- [ ] **Step 4: Count label helper (test first)**

Create `src/lib/catalogue/count-label.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { catalogCountLabel, CATALOG_DISPLAY_LIMIT } from "./count-label";

describe("catalogCountLabel", () => {
  it("states the true total when everything is shown", () => {
    expect(catalogCountLabel(1, 1)).toBe("1 product");
    expect(catalogCountLabel(37, 37)).toBe("37 products");
  });
  it("says how many are shown out of how many when the list is capped", () => {
    expect(catalogCountLabel(CATALOG_DISPLAY_LIMIT, 7612)).toBe("Showing 200 of 7612 — search or pick a brand to narrow");
  });
});
```

Create `src/lib/catalogue/count-label.ts`:

```ts
/** The catalogue browser never renders more rows than this. */
export const CATALOG_DISPLAY_LIMIT = 200;

export function catalogCountLabel(shown: number, total: number): string {
  if (total > shown) return `Showing ${shown} of ${total} — search or pick a brand to narrow`;
  return `${total} product${total === 1 ? "" : "s"}`;
}
```

Run: `npx vitest run src/lib/catalogue/count-label.test.ts`
Expected: PASS.

- [ ] **Step 5: Route returns a capped list plus the true total (test first)**

In `src/types/catalog.types.ts`, replace `CatalogResponse` with:

```ts
export interface CatalogResponse {
  items: CatalogItem[];
  brands: CatalogBrand[];
  /** Matching items before the display limit (items.length may be smaller). */
  total?: number;
}
```

Create `src/app/api/catalog/paints/route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { signedIn, signedOut } from "@/test/mocks";
import paintsData from "@/data/catalog/paints.json";

const { searchCataloguePaints } = vi.hoisted(() => ({ searchCataloguePaints: vi.fn() }));
vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/data/catalogue.queries", () => ({ searchCataloguePaints }));

import { GET } from "./route";

const legacy = paintsData as { brand: string }[];
const req = (qs: string) => new NextRequest(`http://localhost/api/catalog/paints${qs}`);

beforeEach(() => vi.clearAllMocks());

describe("GET /api/catalog/paints", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect((await GET(req(""))).status).toBe(401);
  });

  it("caps legacy-only results at 200 and reports the real total", async () => {
    signedIn("user-1");
    searchCataloguePaints.mockResolvedValue(null);
    const body = await (await GET(req(""))).json();
    expect(body.items).toHaveLength(200);
    expect(body.total).toBe(legacy.length);
  });

  it("adds uncovered legacy matches to the catalogue total without exceeding 200 rows", async () => {
    signedIn("user-1");
    searchCataloguePaints.mockResolvedValue({
      items: [], total: 0,
      brands: [{ id: "b1", name: "Vallejo", type: "paint", itemCount: 1 }],
    });
    const reaper = legacy.filter((p) => p.brand.toLowerCase() === "reaper").length;
    const body = await (await GET(req("?brand=Reaper"))).json();
    expect(body.total).toBe(reaper);
    expect(body.items.length).toBe(Math.min(200, reaper));
  });
});
```

Run: `npx vitest run src/app/api/catalog/paints/route.test.ts`
Expected: FAIL — items length is the full legacy list and `total` is undefined.

- [ ] **Step 6: Implement the route change**

In `src/app/api/catalog/paints/route.ts`, add the import `import { CATALOG_DISPLAY_LIMIT } from "@/lib/catalogue/count-label";` and replace everything from `const db = await searchCataloguePaints(` to the end of `GET` with:

```ts
  const db = await searchCataloguePaints(session.user.id, { brand, search, limit: CATALOG_DISPLAY_LIMIT });
  if (!db) {
    const matches = filterLegacy(legacyPaints, brand, search);
    const response: CatalogResponse = {
      items: matches.slice(0, CATALOG_DISPLAY_LIMIT),
      brands: brandSummary(legacyPaints).sort((a, b) => a.name.localeCompare(b.name)),
      total: matches.length,
    };
    return NextResponse.json(response);
  }

  // Keep legacy coverage only for brands the catalogue does not have.
  const covered = new Set(db.brands.map((b) => normaliseBrand(b.name)));
  const uncovered = legacyPaints.filter((p) => !covered.has(normaliseBrand(p.brand)));
  const legacyItems = filterLegacy(uncovered, brand, search);

  const response: CatalogResponse = {
    items: [...db.items, ...legacyItems].slice(0, CATALOG_DISPLAY_LIMIT),
    brands: [...db.brands, ...brandSummary(uncovered)].sort((a, b) => a.name.localeCompare(b.name)),
    total: db.total + legacyItems.length,
  };
  return NextResponse.json(response);
}
```

Run: `npx vitest run src/app/api/catalog/paints/route.test.ts`
Expected: PASS.

- [ ] **Step 7: Browser header uses the helper**

In `src/components/shared/catalog-browser.tsx`:

Add the import `import { catalogCountLabel, CATALOG_DISPLAY_LIMIT } from "@/lib/catalogue/count-label";`.

Add state next to `items`: `const [total, setTotal] = useState(0);`

In `fetchData`, after `setItems(data.items ?? []);` add:

```ts
        setTotal(typeof data.total === "number" ? data.total : (data.items?.length ?? 0));
```

and in the `catch` after `setItems([]);` add `setTotal(0);`.

Replace the `<CommandGroup heading=…>` opening line and the `items.slice(0, 200)` call with:

```tsx
          <CommandGroup heading={catalogCountLabel(Math.min(items.length, CATALOG_DISPLAY_LIMIT), total)}>
            {items.slice(0, CATALOG_DISPLAY_LIMIT).map((item) => {
```

- [ ] **Step 8: Verify**

Run: `npm test && npx tsc --noEmit && npm run lint`
Expected: tests PASS (91 + 2 + 2 + 3 = 98); tsc clean; lint shows only the 9 pre-existing errors.

- [ ] **Step 9: Commit**

```bash
git add worker/src/catalogue/paintdex/fetch.test.ts src/data/catalogue.queries.ts src/data/catalogue.queries.test.ts \
  src/types/catalog.types.ts src/app/api/catalog/paints/route.ts src/app/api/catalog/paints/route.test.ts \
  src/lib/catalogue/count-label.ts src/lib/catalogue/count-label.test.ts src/components/shared/catalog-browser.tsx
git commit -m "fix(catalogue): exclude UNLISTED codes from search, show an honest browser count

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Range progress, follow range, new in followed ranges [sonnet]

Paint ranges only this round. A range's **total** = its listed (`ACTIVE` or `DISCONTINUED`, not `UNLISTED`) paint products; Paintdex creates exactly one variant per product, so products = variants. **Owned** = distinct listed variants in the range that the user has at least one non-archived paint linked to. A range appears when the user owns a linked paint in it or follows it. **New** = the variant's source record was first seen within the last 30 days **and** after the source's first successful non-dry-run import finished (so the initial import of 5403 paints is never "new").

**Files:**
- Modify: `prisma/schema.prisma` (new `RangeFollow`; back-relations on `User`, `ProductRange`; index on `SourceRecord.firstSeenAt`)
- Create: `prisma/migrations/20261210120000_range_follow/migration.sql`
- Create: `src/lib/catalogue/new-release.ts`, `src/lib/catalogue/new-release.test.ts`
- Create: `src/data/range-progress.queries.ts`, `src/data/range-progress.queries.test.ts`
- Create: `src/app/(app)/ranges/actions.ts`, `src/app/(app)/ranges/actions.test.ts`
- Create: `src/app/(app)/ranges/page.tsx`, `src/app/(app)/ranges/[rangeId]/page.tsx`, `src/app/(app)/ranges/_components/follow-button.tsx`
- Modify: `src/lib/constants.ts`, `src/components/layout/sidebar.tsx`, `src/components/layout/mobile-sidebar.tsx`

**Interfaces:**
- Consumes: `prismaMock.rangeFollow/productRange/productVariant/catalogueProduct/catalogueSyncRun/sourceRecord/paint` (Task 1).
- Produces:
  - `NEW_RELEASE_WINDOW_DAYS = 30`; `isNewRelease(firstSeenAt: Date, baseline: Date | null, now: Date, windowDays?: number): boolean`
  - `interface RangeProgress { rangeId: string; rangeName: string; brandName: string; discontinued: boolean; owned: number; total: number; followed: boolean }`
  - `interface RangeDetailItem { variantId: string; name: string; code: string | null; colorHex: string | null; status: "ACTIVE" | "DISCONTINUED"; owned: boolean; isNew: boolean }`
  - `interface RangeDetail { rangeId: string; rangeName: string; brandName: string; discontinued: boolean; followed: boolean; owned: number; total: number; items: RangeDetailItem[] }`
  - `interface NewRelease { variantId: string; name: string; colorHex: string | null; rangeId: string; rangeName: string; brandName: string; firstSeenAt: Date; owned: boolean }`
  - `getRangeProgress(userId: string): Promise<RangeProgress[]>`
  - `getRangeDetail(userId: string, rangeId: string, now?: Date): Promise<RangeDetail | null>`
  - `getNewInFollowedRanges(userId: string, now?: Date): Promise<NewRelease[]>`
  - `followRange(rangeId: string): Promise<ActionResult>`; `unfollowRange(rangeId: string): Promise<ActionResult>`
  - Route `/ranges/[rangeId]` renders the missing list; Task 5 adds a wishlist button to it.

- [ ] **Step 1: Schema**

Append to `prisma/schema.prisma`:

```prisma
/// A user's interest in a catalogue range (drives "new in followed ranges").
model RangeFollow {
  id        String   @id @default(cuid())
  userId    String
  rangeId   String
  createdAt DateTime @default(now())

  user  User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  range ProductRange @relation(fields: [rangeId], references: [id], onDelete: Cascade)

  @@unique([userId, rangeId])
  @@index([rangeId])
  @@map("range_follows")
}
```

In `model User`, after `manualUploads  ManualUpload[]`, add:

```prisma
  rangeFollows   RangeFollow[]
```

In `model ProductRange`, after `products CatalogueProduct[]`, add:

```prisma
  follows  RangeFollow[]
```

In `model SourceRecord`, after `@@index([variantId])`, add:

```prisma
  @@index([firstSeenAt])
```

- [ ] **Step 2: Migration**

Create `prisma/migrations/20261210120000_range_follow/migration.sql`:

```sql
-- Round 2: per-user range follows + index for "new in followed ranges".
-- Additive only: one new table, one new index.

-- CreateTable
CREATE TABLE "range_follows" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rangeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "range_follows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "range_follows_rangeId_idx" ON "range_follows"("rangeId");

-- CreateIndex
CREATE UNIQUE INDEX "range_follows_userId_rangeId_key" ON "range_follows"("userId", "rangeId");

-- CreateIndex
CREATE INDEX "catalogue_source_records_firstSeenAt_idx" ON "catalogue_source_records"("firstSeenAt");

-- AddForeignKey
ALTER TABLE "range_follows" ADD CONSTRAINT "range_follows_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "range_follows" ADD CONSTRAINT "range_follows_rangeId_fkey" FOREIGN KEY ("rangeId") REFERENCES "product_ranges"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

Run the **Migration procedure** (Sandbox section).
Expected: `migrate deploy` applies `20261210120000_range_follow`; `migrate diff` prints only the two `packages` statements.

- [ ] **Step 3: New-release rule (test first)**

Create `src/lib/catalogue/new-release.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { isNewRelease } from "./new-release";

const baseline = new Date("2026-12-10T08:08:40Z");
const now = new Date("2026-12-20T00:00:00Z");

describe("isNewRelease", () => {
  it("is false for records from the source's initial import", () => {
    expect(isNewRelease(new Date("2026-12-10T08:08:35Z"), baseline, now)).toBe(false);
  });
  it("is false when the source has never completed a real import", () => {
    expect(isNewRelease(new Date("2026-12-19T00:00:00Z"), null, now)).toBe(false);
  });
  it("is true for a record first seen after the baseline and within 30 days", () => {
    expect(isNewRelease(new Date("2026-12-19T00:00:00Z"), baseline, now)).toBe(true);
  });
  it("is false once the record is older than the window", () => {
    expect(isNewRelease(new Date("2026-12-11T00:00:00Z"), baseline, new Date("2027-01-20T00:00:00Z"))).toBe(false);
  });
});
```

Create `src/lib/catalogue/new-release.ts`:

```ts
export const NEW_RELEASE_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A catalogue record counts as a new release when it was first seen after the
 * source's first successful real import finished (`baseline`) and not longer
 * than `windowDays` ago. Without a baseline nothing is new.
 */
export function isNewRelease(firstSeenAt: Date, baseline: Date | null, now: Date, windowDays = NEW_RELEASE_WINDOW_DAYS): boolean {
  if (!baseline) return false;
  if (firstSeenAt.getTime() <= baseline.getTime()) return false;
  const age = now.getTime() - firstSeenAt.getTime();
  return age >= 0 && age <= windowDays * DAY_MS;
}
```

Run: `npx vitest run src/lib/catalogue/new-release.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 4: Write failing query tests**

Create `src/data/range-progress.queries.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getRangeProgress, getRangeDetail, getNewInFollowedRanges } from "./range-progress.queries";

beforeEach(() => vi.clearAllMocks());

describe("getRangeProgress", () => {
  it("returns nothing without querying ranges when the user owns no linked paints and follows nothing", async () => {
    prismaMock.paint.findMany.mockResolvedValue([]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([]);
    expect(await getRangeProgress("user-1")).toEqual([]);
    expect(prismaMock.productRange.findMany).not.toHaveBeenCalled();
  });

  it("counts distinct owned listed variants per range against listed products", async () => {
    prismaMock.paint.findMany.mockResolvedValue([{ catalogueVariantId: "v1" }, { catalogueVariantId: "v1" }, { catalogueVariantId: "v2" }]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r2" }]);
    prismaMock.productVariant.findMany.mockResolvedValue([{ product: { rangeId: "r1" } }, { product: { rangeId: "r1" } }]);
    prismaMock.productRange.findMany.mockResolvedValue([
      { id: "r1", name: "Base", discontinued: false, brand: { name: "Warhammer" } },
      { id: "r2", name: "Air", discontinued: false, brand: { name: "Vallejo" } },
    ]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([{ rangeId: "r1", _count: { _all: 40 } }, { rangeId: "r2", _count: { _all: 200 } }]);

    expect(await getRangeProgress("user-1")).toEqual([
      { rangeId: "r2", rangeName: "Air", brandName: "Vallejo", discontinued: false, owned: 0, total: 200, followed: true },
      { rangeId: "r1", rangeName: "Base", brandName: "Warhammer", discontinued: false, owned: 2, total: 40, followed: false },
    ]);
    expect(prismaMock.paint.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1", archived: false, catalogueVariantId: { not: null } });
    expect(prismaMock.productVariant.findMany.mock.calls[0][0].where).toMatchObject({
      id: { in: ["v1", "v2"] }, status: { not: "UNLISTED" }, product: { kind: "PAINT", status: { not: "UNLISTED" } },
    });
    expect(prismaMock.productRange.findMany.mock.calls[0][0].where).toMatchObject({ kind: "PAINT" });
    expect(prismaMock.catalogueProduct.groupBy.mock.calls[0][0].where).toMatchObject({ kind: "PAINT", status: { not: "UNLISTED" } });
  });
});

describe("getRangeDetail", () => {
  it("returns null for a non-paint or unknown range", async () => {
    prismaMock.productRange.findFirst.mockResolvedValue(null);
    expect(await getRangeDetail("user-1", "r-x")).toBeNull();
    expect(prismaMock.productRange.findFirst.mock.calls[0][0].where).toEqual({ id: "r-x", kind: "PAINT" });
  });

  it("rejects an oversized id without querying", async () => {
    expect(await getRangeDetail("user-1", "x".repeat(65))).toBeNull();
    expect(prismaMock.productRange.findFirst).not.toHaveBeenCalled();
  });

  it("marks owned and new items", async () => {
    const now = new Date("2026-12-20T00:00:00Z");
    prismaMock.productRange.findFirst.mockResolvedValue({ id: "r1", name: "Base", discontinued: false, brand: { name: "Warhammer" } });
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      { name: "Abaddon Black", variants: [{ id: "v1", code: null, colorHex: "#231F20", status: "ACTIVE", sourceRecords: [{ sourceId: "s1", firstSeenAt: new Date("2026-12-10T08:08:35Z") }] }] },
      { name: "New Red", variants: [{ id: "v9", code: "X1", colorHex: "#FF0000", status: "ACTIVE", sourceRecords: [{ sourceId: "s1", firstSeenAt: new Date("2026-12-18T00:00:00Z") }] }] },
    ]);
    prismaMock.paint.findMany.mockResolvedValue([{ catalogueVariantId: "v1" }]);
    prismaMock.rangeFollow.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([{ sourceId: "s1", _min: { finishedAt: new Date("2026-12-10T08:08:40Z") } }]);

    const detail = await getRangeDetail("user-1", "r1", now);
    expect(detail).toMatchObject({ rangeId: "r1", followed: true, owned: 1, total: 2 });
    expect(detail!.items).toEqual([
      { variantId: "v1", name: "Abaddon Black", code: null, colorHex: "#231F20", status: "ACTIVE", owned: true, isNew: false },
      { variantId: "v9", name: "New Red", code: "X1", colorHex: "#FF0000", status: "ACTIVE", owned: false, isNew: true },
    ]);
    expect(prismaMock.catalogueSyncRun.groupBy.mock.calls[0][0].where).toEqual({ status: "SUCCEEDED", dryRun: false });
  });
});

describe("getNewInFollowedRanges", () => {
  it("returns nothing when the user follows no ranges", async () => {
    prismaMock.rangeFollow.findMany.mockResolvedValue([]);
    expect(await getNewInFollowedRanges("user-1")).toEqual([]);
    expect(prismaMock.sourceRecord.findMany).not.toHaveBeenCalled();
  });

  it("drops records from the initial import even inside the window", async () => {
    const now = new Date("2026-12-20T00:00:00Z");
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r1" }]);
    prismaMock.paint.findMany.mockResolvedValue([]);
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([{ sourceId: "s1", _min: { finishedAt: new Date("2026-12-10T08:08:40Z") } }]);
    const variant = (id: string, name: string) => ({
      id, colorHex: "#000000", product: { name, range: { id: "r1", name: "Base", brand: { name: "Warhammer" } } },
    });
    prismaMock.sourceRecord.findMany.mockResolvedValue([
      { sourceId: "s1", firstSeenAt: new Date("2026-12-18T00:00:00Z"), variant: variant("v9", "New Red") },
      { sourceId: "s1", firstSeenAt: new Date("2026-12-10T08:08:35Z"), variant: variant("v1", "Abaddon Black") },
    ]);

    const res = await getNewInFollowedRanges("user-1", now);
    expect(res.map((r) => r.variantId)).toEqual(["v9"]);
    expect(prismaMock.sourceRecord.findMany.mock.calls[0][0].where).toMatchObject({
      missingSince: null,
      firstSeenAt: { gte: new Date("2026-11-20T00:00:00Z") },
      variant: { status: { not: "UNLISTED" }, product: { kind: "PAINT", rangeId: { in: ["r1"] } } },
    });
  });
});
```

Run: `npx vitest run src/data/range-progress.queries.test.ts`
Expected: FAIL — module `./range-progress.queries` not found.

- [ ] **Step 5: Implement the queries**

Create `src/data/range-progress.queries.ts`:

```ts
import { prisma } from "@/lib/prisma";
import { isNewRelease, NEW_RELEASE_WINDOW_DAYS } from "@/lib/catalogue/new-release";

export interface RangeProgress {
  rangeId: string;
  rangeName: string;
  brandName: string;
  discontinued: boolean;
  owned: number;
  total: number;
  followed: boolean;
}

export interface RangeDetailItem {
  variantId: string;
  name: string;
  code: string | null;
  colorHex: string | null;
  status: "ACTIVE" | "DISCONTINUED";
  owned: boolean;
  isNew: boolean;
}

export interface RangeDetail {
  rangeId: string;
  rangeName: string;
  brandName: string;
  discontinued: boolean;
  followed: boolean;
  owned: number;
  total: number;
  items: RangeDetailItem[];
}

export interface NewRelease {
  variantId: string;
  name: string;
  colorHex: string | null;
  rangeId: string;
  rangeName: string;
  brandName: string;
  firstSeenAt: Date;
  owned: boolean;
}

const LISTED = { not: "UNLISTED" as const };
const DAY_MS = 24 * 60 * 60 * 1000;

async function ownedVariantIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.paint.findMany({
    where: { userId, archived: false, catalogueVariantId: { not: null } },
    select: { catalogueVariantId: true },
  });
  return new Set(rows.map((r) => r.catalogueVariantId).filter((id): id is string => id !== null));
}

/** When each source's first successful real import finished; earlier records are the initial import. */
async function sourceBaselines(): Promise<Map<string, Date>> {
  const rows = await prisma.catalogueSyncRun.groupBy({
    by: ["sourceId"],
    where: { status: "SUCCEEDED", dryRun: false },
    _min: { finishedAt: true },
  });
  const out = new Map<string, Date>();
  for (const r of rows) if (r._min.finishedAt) out.set(r.sourceId, r._min.finishedAt);
  return out;
}

export async function getRangeProgress(userId: string): Promise<RangeProgress[]> {
  const [owned, follows] = await Promise.all([
    ownedVariantIds(userId),
    prisma.rangeFollow.findMany({ where: { userId }, select: { rangeId: true } }),
  ]);

  const ownedVariants = owned.size
    ? await prisma.productVariant.findMany({
        where: { id: { in: [...owned] }, status: LISTED, product: { kind: "PAINT", status: LISTED, rangeId: { not: null } } },
        select: { product: { select: { rangeId: true } } },
      })
    : [];
  const ownedByRange = new Map<string, number>();
  for (const v of ownedVariants) {
    const rangeId = v.product.rangeId;
    if (rangeId) ownedByRange.set(rangeId, (ownedByRange.get(rangeId) ?? 0) + 1);
  }

  const followed = new Set(follows.map((f) => f.rangeId));
  const rangeIds = [...new Set([...ownedByRange.keys(), ...followed])];
  if (rangeIds.length === 0) return [];

  const [ranges, totals] = await Promise.all([
    prisma.productRange.findMany({
      where: { id: { in: rangeIds }, kind: "PAINT" },
      select: { id: true, name: true, discontinued: true, brand: { select: { name: true } } },
    }),
    prisma.catalogueProduct.groupBy({
      by: ["rangeId"],
      where: { kind: "PAINT", rangeId: { in: rangeIds }, status: LISTED },
      _count: { _all: true },
    }),
  ]);
  const totalBy = new Map(totals.map((t) => [t.rangeId, t._count._all]));

  return ranges
    .map((r) => ({
      rangeId: r.id,
      rangeName: r.name,
      brandName: r.brand.name,
      discontinued: r.discontinued,
      owned: ownedByRange.get(r.id) ?? 0,
      total: totalBy.get(r.id) ?? 0,
      followed: followed.has(r.id),
    }))
    .sort((a, b) => a.brandName.localeCompare(b.brandName) || a.rangeName.localeCompare(b.rangeName));
}

export async function getRangeDetail(userId: string, rangeId: string, now = new Date()): Promise<RangeDetail | null> {
  if (typeof rangeId !== "string" || rangeId.length === 0 || rangeId.length > 64) return null;
  const range = await prisma.productRange.findFirst({
    where: { id: rangeId, kind: "PAINT" },
    select: { id: true, name: true, discontinued: true, brand: { select: { name: true } } },
  });
  if (!range) return null;

  const [products, owned, follow, baselines] = await Promise.all([
    prisma.catalogueProduct.findMany({
      where: { rangeId: range.id, kind: "PAINT", status: LISTED },
      orderBy: { name: "asc" },
      take: 1000,
      select: {
        name: true,
        variants: {
          where: { status: LISTED },
          orderBy: { id: "asc" },
          take: 1,
          select: {
            id: true, code: true, colorHex: true, status: true,
            sourceRecords: { orderBy: { firstSeenAt: "asc" }, take: 1, select: { sourceId: true, firstSeenAt: true } },
          },
        },
      },
    }),
    ownedVariantIds(userId),
    prisma.rangeFollow.findFirst({ where: { userId, rangeId: range.id }, select: { id: true } }),
    sourceBaselines(),
  ]);

  const items: RangeDetailItem[] = products.flatMap((p) => {
    const v = p.variants[0];
    if (!v) return [];
    const rec = v.sourceRecords[0];
    return [{
      variantId: v.id,
      name: p.name,
      code: v.code,
      colorHex: v.colorHex,
      status: v.status === "DISCONTINUED" ? ("DISCONTINUED" as const) : ("ACTIVE" as const),
      owned: owned.has(v.id),
      isNew: rec ? isNewRelease(rec.firstSeenAt, baselines.get(rec.sourceId) ?? null, now) : false,
    }];
  });

  return {
    rangeId: range.id,
    rangeName: range.name,
    brandName: range.brand.name,
    discontinued: range.discontinued,
    followed: !!follow,
    owned: items.filter((i) => i.owned).length,
    total: items.length,
    items,
  };
}

export async function getNewInFollowedRanges(userId: string, now = new Date()): Promise<NewRelease[]> {
  const follows = await prisma.rangeFollow.findMany({ where: { userId }, select: { rangeId: true } });
  if (follows.length === 0) return [];
  const since = new Date(now.getTime() - NEW_RELEASE_WINDOW_DAYS * DAY_MS);

  const [records, baselines, owned] = await Promise.all([
    prisma.sourceRecord.findMany({
      where: {
        firstSeenAt: { gte: since },
        missingSince: null,
        variant: { status: LISTED, product: { kind: "PAINT", rangeId: { in: follows.map((f) => f.rangeId) } } },
      },
      orderBy: { firstSeenAt: "desc" },
      take: 200,
      select: {
        sourceId: true,
        firstSeenAt: true,
        variant: {
          select: {
            id: true, colorHex: true,
            product: { select: { name: true, range: { select: { id: true, name: true, brand: { select: { name: true } } } } } },
          },
        },
      },
    }),
    sourceBaselines(),
    ownedVariantIds(userId),
  ]);

  return records.flatMap((r) => {
    const range = r.variant.product.range;
    if (!range || !isNewRelease(r.firstSeenAt, baselines.get(r.sourceId) ?? null, now)) return [];
    return [{
      variantId: r.variant.id,
      name: r.variant.product.name,
      colorHex: r.variant.colorHex,
      rangeId: range.id,
      rangeName: range.name,
      brandName: range.brand.name,
      firstSeenAt: r.firstSeenAt,
      owned: owned.has(r.variant.id),
    }];
  });
}
```

Run: `npx vitest run src/data/range-progress.queries.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 6: Follow/unfollow actions (test first)**

Create `src/app/(app)/ranges/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { followRange, unfollowRange } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("followRange", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await followRange("r1")).toEqual({ success: false, error: "Unauthorized" });
  });

  it("refuses a range that is not a paint range", async () => {
    signedIn("user-1");
    prismaMock.productRange.findFirst.mockResolvedValue(null);
    expect(await followRange("r-filament")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.productRange.findFirst.mock.calls[0][0].where).toEqual({ id: "r-filament", kind: "PAINT" });
    expect(prismaMock.rangeFollow.upsert).not.toHaveBeenCalled();
  });

  it("rejects a malformed id without touching the database", async () => {
    signedIn("user-1");
    expect(await followRange("x".repeat(65))).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.productRange.findFirst).not.toHaveBeenCalled();
  });

  it("upserts the follow for the session user only", async () => {
    signedIn("user-1");
    prismaMock.productRange.findFirst.mockResolvedValue({ id: "r1" });
    expect(await followRange("r1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.rangeFollow.upsert).toHaveBeenCalledWith({
      where: { userId_rangeId: { userId: "user-1", rangeId: "r1" } },
      create: { userId: "user-1", rangeId: "r1" },
      update: {},
    });
  });
});

describe("unfollowRange", () => {
  it("deletes only the session user's follow", async () => {
    signedIn("user-1");
    prismaMock.rangeFollow.deleteMany.mockResolvedValue({ count: 1 });
    expect(await unfollowRange("r1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.rangeFollow.deleteMany).toHaveBeenCalledWith({ where: { userId: "user-1", rangeId: "r1" } });
  });
});
```

Create `src/app/(app)/ranges/actions.ts`:

```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

function isValidId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 64;
}

export async function followRange(rangeId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(rangeId)) return { success: false, error: "Not found" };

  const range = await prisma.productRange.findFirst({ where: { id: rangeId, kind: "PAINT" }, select: { id: true } });
  if (!range) return { success: false, error: "Not found" };

  try {
    await prisma.rangeFollow.upsert({
      where: { userId_rangeId: { userId: session.user.id, rangeId } },
      create: { userId: session.user.id, rangeId },
      update: {},
    });
  } catch {
    return { success: false, error: "Could not follow range" };
  }
  revalidatePath("/ranges");
  revalidatePath(`/ranges/${rangeId}`);
  return { success: true, data: undefined };
}

export async function unfollowRange(rangeId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(rangeId)) return { success: false, error: "Not found" };

  try {
    await prisma.rangeFollow.deleteMany({ where: { userId: session.user.id, rangeId } });
  } catch {
    return { success: false, error: "Could not unfollow range" };
  }
  revalidatePath("/ranges");
  revalidatePath(`/ranges/${rangeId}`);
  return { success: true, data: undefined };
}
```

Run: `npx vitest run "src/app/(app)/ranges/actions.test.ts"`
Expected: PASS (5 tests).

- [ ] **Step 7: Follow button**

Create `src/app/(app)/ranges/_components/follow-button.tsx`:

```tsx
"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bell, BellOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { followRange, unfollowRange } from "../actions";

export function FollowButton({ rangeId, followed }: { rangeId: string; followed: boolean }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function toggle() {
    startTransition(async () => {
      const res = followed ? await unfollowRange(rangeId) : await followRange(rangeId);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <Button type="button" size="sm" variant={followed ? "secondary" : "outline"} onClick={toggle} disabled={isPending}>
      {followed ? <BellOff className="mr-2 h-4 w-4" /> : <Bell className="mr-2 h-4 w-4" />}
      {followed ? "Unfollow" : "Follow"}
    </Button>
  );
}
```

- [ ] **Step 8: Ranges overview page**

Create `src/app/(app)/ranges/page.tsx`:

```tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getRangeProgress, getNewInFollowedRanges } from "@/data/range-progress.queries";
import { FollowButton } from "./_components/follow-button";

export const dynamic = "force-dynamic";

export default async function RangesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const [ranges, fresh] = await Promise.all([
    getRangeProgress(session.user.id),
    getNewInFollowedRanges(session.user.id),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ranges"
        description="How complete your paint ranges are, counted from paints linked to the catalogue."
      />

      {fresh.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">New in ranges you follow</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {fresh.map((n) => (
              <Link key={n.variantId} href={`/ranges/${n.rangeId}`} className="flex items-center gap-3 text-sm hover:underline">
                {n.colorHex ? <ColorSwatch hex={n.colorHex} size="sm" /> : null}
                <span className="font-medium">{n.name}</span>
                <span className="text-muted-foreground">{n.brandName} · {n.rangeName}</span>
                {n.owned && <Badge className="text-xs">Owned</Badge>}
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      {ranges.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No ranges yet. Link your paints to the catalogue on{" "}
          <Link href="/paints/link" className="underline">Match paints</Link>, or pick paints from the catalogue when adding them.
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {ranges.map((r) => {
            const pct = r.total > 0 ? Math.round((r.owned / r.total) * 100) : 0;
            return (
              <Card key={r.rangeId}>
                <CardContent className="space-y-2 pt-6">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/ranges/${r.rangeId}`} className="hover:underline">
                      <p className="font-medium">{r.rangeName}</p>
                      <p className="text-xs text-muted-foreground">{r.brandName}{r.discontinued ? " · discontinued" : ""}</p>
                    </Link>
                    <FollowButton rangeId={r.rangeId} followed={r.followed} />
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded bg-muted" aria-hidden>
                    <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-xs text-muted-foreground">{r.owned} of {r.total} owned ({pct}%)</p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 9: Range detail page**

Create `src/app/(app)/ranges/[rangeId]/page.tsx`:

```tsx
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getRangeDetail, type RangeDetailItem } from "@/data/range-progress.queries";
import { FollowButton } from "../_components/follow-button";

export const dynamic = "force-dynamic";

function ItemRow({ item, action }: { item: RangeDetailItem; action?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-1 text-sm">
      {item.colorHex ? <ColorSwatch hex={item.colorHex} size="sm" /> : <div className="h-4 w-4 rounded-sm border border-dashed" />}
      <span className="flex-1 truncate">{item.name}</span>
      {item.code && <span className="text-xs text-muted-foreground">{item.code}</span>}
      {item.isNew && <Badge className="text-xs">New</Badge>}
      {item.status === "DISCONTINUED" && <Badge variant="outline" className="text-xs">Discontinued</Badge>}
      {action}
    </div>
  );
}

export default async function RangeDetailPage({ params }: { params: Promise<{ rangeId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { rangeId } = await params;

  const detail = await getRangeDetail(session.user.id, rangeId);
  if (!detail) notFound();

  const owned = detail.items.filter((i) => i.owned);
  const missing = detail.items.filter((i) => !i.owned);

  return (
    <div className="space-y-6">
      <PageHeader title={detail.rangeName} description={`${detail.brandName} · ${detail.owned} of ${detail.total} owned`}>
        <FollowButton rangeId={detail.rangeId} followed={detail.followed} />
      </PageHeader>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Missing ({missing.length})</CardTitle></CardHeader>
          <CardContent>
            {missing.map((i) => <ItemRow key={i.variantId} item={i} />)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Owned ({owned.length})</CardTitle></CardHeader>
          <CardContent>
            {owned.map((i) => <ItemRow key={i.variantId} item={i} />)}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
```

- [ ] **Step 10: Navigation**

In `src/lib/constants.ts` `NAV_ITEMS`, after the `Paints` entry add:

```ts
  { label: "Ranges", href: "/ranges", icon: "Layers", adminOnly: false },
```

In `src/components/layout/sidebar.tsx` add `Layers,` to the `lucide-react` import list (after `Library,`) and `Layers,` to the `icons` object (after `Library,`). In `src/components/layout/mobile-sidebar.tsx` add `Layers,` to the import list (after `Library,`) and change the `icons` line to end with `Library, Layers };`.

- [ ] **Step 11: Verify**

Run: `npm test && npx tsc --noEmit && npm run lint`
Expected: tests PASS (98 + 4 + 7 + 5 = 114); tsc clean; lint 9 pre-existing errors only.

Sandbox smoke (no browser): confirm the query shape runs against real data.

Run: `docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc 'select count(*) from range_follows; select count(*) from product_ranges where kind = $$PAINT$$;'`
Expected: `0` then `112`.

- [ ] **Step 12: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261210120000_range_follow src/lib/catalogue/new-release.ts \
  src/lib/catalogue/new-release.test.ts src/data/range-progress.queries.ts src/data/range-progress.queries.test.ts \
  "src/app/(app)/ranges" src/lib/constants.ts src/components/layout/sidebar.tsx src/components/layout/mobile-sidebar.tsx
git commit -m "feat(ranges): range progress, follow ranges, new in followed ranges

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Wishlist data layer — schema, migration, queries, owner-only actions [sonnet]

Explicit add only (D4/D5/D10). An item is either linked to a catalogue variant (paint or filament) or free text. The optional URL is validated as http(s), stored as text and **never fetched**. No price fields (R2-5). "Bought it" only sets `purchasedAt`; nothing is copied into inventory.

**Files:**
- Modify: `prisma/schema.prisma` (enum `WishlistPriority`, model `WishlistItem`, back-relations on `User` and `ProductVariant`)
- Create: `prisma/migrations/20261210121000_wishlist/migration.sql`
- Create: `src/types/wishlist.types.ts`
- Create: `src/schemas/wishlist.schema.ts`
- Create: `src/lib/wishlist/prefill.ts`, `src/lib/wishlist/prefill.test.ts`
- Create: `src/data/wishlist.queries.ts`, `src/data/wishlist.queries.test.ts`
- Create: `src/app/(app)/wishlist/actions.ts`, `src/app/(app)/wishlist/actions.test.ts`

**Interfaces:**
- Consumes: `prismaMock.wishlistItem`, `prismaMock.productVariant` (Task 1); `ActionResult<T>` from `@/types/api.types`.
- Produces:
  - `type WishlistKind = "PAINT" | "FILAMENT" | "RESIN" | "SUPPLY"`; `type WishlistPriority = "LOW" | "MEDIUM" | "HIGH"`
  - `interface WishlistEntry { id: string; kind: WishlistKind | null; catalogueVariantId: string | null; name: string; brand: string | null; url: string | null; quantity: number; priority: WishlistPriority; note: string | null; purchasedAt: Date | null; createdAt: Date; colorHex: string | null; catalogueStatus: "ACTIVE" | "DISCONTINUED" | "UNLISTED" | null; reserved: boolean }`
  - `interface InventoryPrefill { name: string; brand: string; color?: string; colorHex?: string; catalogueVariantId?: string }`
  - `wishlistItemSchema` (zod) and `type WishlistItemInput`; `WISHLIST_KINDS`, `WISHLIST_PRIORITIES`
  - `toInventoryPrefill(entry: Pick<WishlistEntry, "kind" | "name" | "brand" | "colorHex" | "catalogueVariantId">): InventoryPrefill`
  - `getWishlist(userId: string): Promise<WishlistEntry[]>` (`reserved` is always `false` until Task 8)
  - Server actions (`src/app/(app)/wishlist/actions.ts`):
    - `addCatalogueWishlistItem(variantId: string): Promise<ActionResult<{ id: string }>>`
    - `createWishlistItem(input: unknown): Promise<ActionResult<{ id: string }>>`
    - `updateWishlistItem(id: string, input: unknown): Promise<ActionResult>`
    - `deleteWishlistItem(id: string): Promise<ActionResult>`
    - `setWishlistItemPurchased(id: string, purchased: boolean): Promise<ActionResult>`
  - Error strings: `"Unauthorized"`, `"Validation failed"`, `"Not found"`, `"Catalogue item not found"`, `"Already on your wishlist"`.

- [ ] **Step 1: Schema**

Append to `prisma/schema.prisma`:

```prisma
enum WishlistPriority {
  LOW
  MEDIUM
  HIGH
}

/// Something a user wants. Only ever created by the user (never by sync).
model WishlistItem {
  id                 String           @id @default(cuid())
  userId             String
  /// Null = "other" (free text that does not map to an inventory type).
  kind               CatalogueKind?
  catalogueVariantId String?
  name               String           @db.VarChar(160)
  brand              String?          @db.VarChar(128)
  /// http(s) link stored as text; never fetched by the server.
  url                String?          @db.VarChar(2048)
  quantity           Int              @default(1)
  priority           WishlistPriority @default(MEDIUM)
  note               String?          @db.VarChar(1024)
  purchasedAt        DateTime?
  createdAt          DateTime         @default(now())
  updatedAt          DateTime         @updatedAt

  user             User            @relation(fields: [userId], references: [id], onDelete: Cascade)
  catalogueVariant ProductVariant? @relation(fields: [catalogueVariantId], references: [id], onDelete: SetNull)

  @@index([userId])
  @@index([catalogueVariantId])
  @@map("wishlist_items")
}
```

In `model User`, after the `rangeFollows   RangeFollow[]` line (Task 3), add:

```prisma
  wishlistItems  WishlistItem[]
```

In `model ProductVariant`, after `paints        Paint[]`, add:

```prisma
  wishlistItems WishlistItem[]
```

- [ ] **Step 2: Migration**

Create `prisma/migrations/20261210121000_wishlist/migration.sql`:

```sql
-- Round 2: per-user wishlist. Additive only: one enum, one table.

-- CreateEnum
CREATE TYPE "WishlistPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateTable
CREATE TABLE "wishlist_items" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "CatalogueKind",
    "catalogueVariantId" TEXT,
    "name" VARCHAR(160) NOT NULL,
    "brand" VARCHAR(128),
    "url" VARCHAR(2048),
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "priority" "WishlistPriority" NOT NULL DEFAULT 'MEDIUM',
    "note" VARCHAR(1024),
    "purchasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wishlist_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wishlist_items_userId_idx" ON "wishlist_items"("userId");

-- CreateIndex
CREATE INDEX "wishlist_items_catalogueVariantId_idx" ON "wishlist_items"("catalogueVariantId");

-- AddForeignKey
ALTER TABLE "wishlist_items" ADD CONSTRAINT "wishlist_items_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wishlist_items" ADD CONSTRAINT "wishlist_items_catalogueVariantId_fkey" FOREIGN KEY ("catalogueVariantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

Run the **Migration procedure**.
Expected: `20261210121000_wishlist` applied; `migrate diff` prints only the two `packages` statements.

- [ ] **Step 3: Types and validation schema**

Create `src/types/wishlist.types.ts`:

```ts
export type WishlistKind = "PAINT" | "FILAMENT" | "RESIN" | "SUPPLY";
export type WishlistPriority = "LOW" | "MEDIUM" | "HIGH";

export interface WishlistEntry {
  id: string;
  kind: WishlistKind | null;
  catalogueVariantId: string | null;
  name: string;
  brand: string | null;
  url: string | null;
  quantity: number;
  priority: WishlistPriority;
  note: string | null;
  purchasedAt: Date | null;
  createdAt: Date;
  colorHex: string | null;
  catalogueStatus: "ACTIVE" | "DISCONTINUED" | "UNLISTED" | null;
  /** True when someone reserved it as a gift. Never says who (R2-2). */
  reserved: boolean;
}

/** Values the "add to inventory" form starts with. Never carries cost or price (D10). */
export interface InventoryPrefill {
  name: string;
  brand: string;
  color?: string;
  colorHex?: string;
  catalogueVariantId?: string;
}
```

Create `src/schemas/wishlist.schema.ts`:

```ts
import { z } from "zod/v4";

export const WISHLIST_KINDS = ["PAINT", "FILAMENT", "RESIN", "SUPPLY"] as const;
export const WISHLIST_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;

/** Stored as text and never fetched; http(s) only so it is safe to render as a link. */
const httpUrl = z.url({ protocol: /^https?$/, error: "Must be an http(s) link" }).max(2048);

export const wishlistItemSchema = z.object({
  kind: z.enum(WISHLIST_KINDS).optional().or(z.literal("")),
  name: z.string().trim().min(1, "Name is required").max(160),
  brand: z.string().trim().max(128).optional(),
  url: httpUrl.optional().or(z.literal("")),
  quantity: z.coerce.number().int().min(1).max(999).default(1),
  priority: z.enum(WISHLIST_PRIORITIES).default("MEDIUM"),
  note: z.string().max(1024).optional(),
});

export type WishlistItemInput = z.output<typeof wishlistItemSchema>;
```

- [ ] **Step 4: Prefill helper (test first)**

Create `src/lib/wishlist/prefill.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { toInventoryPrefill } from "./prefill";

describe("toInventoryPrefill", () => {
  it("carries the catalogue link and colour for a linked paint, and never a cost", () => {
    const p = toInventoryPrefill({ kind: "PAINT", name: "Abaddon Black", brand: "Warhammer", colorHex: "#231F20", catalogueVariantId: "v1" });
    expect(p).toEqual({ name: "Abaddon Black", brand: "Warhammer", color: "Abaddon Black", colorHex: "#231F20", catalogueVariantId: "v1" });
    expect(Object.keys(p)).not.toContain("cost");
  });

  it("trims to the inventory column widths and leaves colour empty for non-paints", () => {
    const p = toInventoryPrefill({ kind: "FILAMENT", name: "x".repeat(160), brand: "b".repeat(128), colorHex: null, catalogueVariantId: null });
    expect(p.name).toHaveLength(128);
    expect(p.brand).toHaveLength(64);
    expect(p.color).toBeUndefined();
    expect(p.colorHex).toBeUndefined();
    expect(p.catalogueVariantId).toBeUndefined();
  });
});
```

Create `src/lib/wishlist/prefill.ts`:

```ts
import type { InventoryPrefill, WishlistEntry } from "@/types/wishlist.types";

/** Inventory columns: name VARCHAR(128), brand VARCHAR(64), color VARCHAR(64). */
export function toInventoryPrefill(
  entry: Pick<WishlistEntry, "kind" | "name" | "brand" | "colorHex" | "catalogueVariantId">,
): InventoryPrefill {
  return {
    name: entry.name.slice(0, 128),
    brand: (entry.brand ?? "").slice(0, 64),
    color: entry.kind === "PAINT" ? entry.name.slice(0, 64) : undefined,
    colorHex: entry.colorHex ?? undefined,
    catalogueVariantId: entry.catalogueVariantId ?? undefined,
  };
}
```

Run: `npx vitest run src/lib/wishlist/prefill.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Query (test first)**

Create `src/data/wishlist.queries.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getWishlist } from "./wishlist.queries";

beforeEach(() => vi.clearAllMocks());

const row = {
  id: "w1", kind: "PAINT", catalogueVariantId: "v1", name: "Abaddon Black", brand: "Warhammer", url: null,
  quantity: 2, priority: "HIGH", note: "for the dragon", purchasedAt: null, createdAt: new Date("2026-12-10T00:00:00Z"),
  catalogueVariant: { colorHex: "#231F20", status: "ACTIVE" },
};

describe("getWishlist", () => {
  it("returns only the user's items, open ones first", async () => {
    prismaMock.wishlistItem.findMany.mockResolvedValue([row]);
    const res = await getWishlist("user-1");
    const args = prismaMock.wishlistItem.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ userId: "user-1" });
    expect(args.orderBy).toEqual([{ purchasedAt: { sort: "asc", nulls: "first" } }, { priority: "desc" }, { createdAt: "desc" }]);
    expect(res).toEqual([{
      id: "w1", kind: "PAINT", catalogueVariantId: "v1", name: "Abaddon Black", brand: "Warhammer", url: null,
      quantity: 2, priority: "HIGH", note: "for the dragon", purchasedAt: null, createdAt: row.createdAt,
      colorHex: "#231F20", catalogueStatus: "ACTIVE", reserved: false,
    }]);
  });

  it("maps a free-text item without a catalogue variant", async () => {
    prismaMock.wishlistItem.findMany.mockResolvedValue([{ ...row, kind: null, catalogueVariantId: null, catalogueVariant: null }]);
    const [e] = await getWishlist("user-1");
    expect(e).toMatchObject({ kind: null, colorHex: null, catalogueStatus: null });
  });
});
```

Create `src/data/wishlist.queries.ts`:

```ts
import { prisma } from "@/lib/prisma";
import type { WishlistEntry } from "@/types/wishlist.types";

export async function getWishlist(userId: string): Promise<WishlistEntry[]> {
  const rows = await prisma.wishlistItem.findMany({
    where: { userId },
    orderBy: [{ purchasedAt: { sort: "asc", nulls: "first" } }, { priority: "desc" }, { createdAt: "desc" }],
    take: 500,
    select: {
      id: true, kind: true, catalogueVariantId: true, name: true, brand: true, url: true,
      quantity: true, priority: true, note: true, purchasedAt: true, createdAt: true,
      catalogueVariant: { select: { colorHex: true, status: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    catalogueVariantId: r.catalogueVariantId,
    name: r.name,
    brand: r.brand,
    url: r.url,
    quantity: r.quantity,
    priority: r.priority,
    note: r.note,
    purchasedAt: r.purchasedAt,
    createdAt: r.createdAt,
    colorHex: r.catalogueVariant?.colorHex ?? null,
    catalogueStatus: r.catalogueVariant?.status ?? null,
    reserved: false,
  }));
}
```

Run: `npx vitest run src/data/wishlist.queries.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Write failing action tests**

Create `src/app/(app)/wishlist/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  addCatalogueWishlistItem, createWishlistItem, updateWishlistItem, deleteWishlistItem, setWishlistItemPurchased,
} from "./actions";

const valid = { kind: "PAINT", name: "Dragon Red", brand: "Vallejo", url: "https://example.com/dragon-red", quantity: 2, priority: "HIGH", note: "x" };

beforeEach(() => vi.clearAllMocks());

describe("createWishlistItem", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createWishlistItem(valid)).toEqual({ success: false, error: "Unauthorized" });
  });

  it("rejects a javascript: URL", async () => {
    signedIn("user-1");
    expect(await createWishlistItem({ ...valid, url: "javascript:alert(1)" })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.wishlistItem.create).not.toHaveBeenCalled();
  });

  it("rejects out-of-range quantity and oversized names", async () => {
    signedIn("user-1");
    expect((await createWishlistItem({ ...valid, quantity: 0 })).success).toBe(false);
    expect((await createWishlistItem({ ...valid, name: "x".repeat(161) })).success).toBe(false);
    expect(prismaMock.wishlistItem.create).not.toHaveBeenCalled();
  });

  it("stores the item for the session user and never fetches the URL", async () => {
    signedIn("user-1");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    prismaMock.wishlistItem.create.mockResolvedValue({ id: "w1" });
    expect(await createWishlistItem({ ...valid, userId: "someone-else" })).toEqual({ success: true, data: { id: "w1" } });
    expect(prismaMock.wishlistItem.create.mock.calls[0][0].data).toEqual({
      userId: "user-1", kind: "PAINT", catalogueVariantId: null, name: "Dragon Red", brand: "Vallejo",
      url: "https://example.com/dragon-red", quantity: 2, priority: "HIGH", note: "x",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("addCatalogueWishlistItem", () => {
  it("refuses unknown, unlisted or non-paint/filament variants", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await addCatalogueWishlistItem("forged")).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({
      id: "forged", status: { not: "UNLISTED" },
      product: { kind: { in: ["PAINT", "FILAMENT"] }, status: { not: "UNLISTED" } },
    });
    expect(prismaMock.wishlistItem.create).not.toHaveBeenCalled();
  });

  it("refuses a variant that is already on the open wishlist", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v1", label: null, product: { kind: "PAINT", name: "Abaddon Black", brand: { name: "Warhammer" }, range: { name: "Base" } },
    });
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ id: "w0" });
    expect(await addCatalogueWishlistItem("v1")).toEqual({ success: false, error: "Already on your wishlist" });
    expect(prismaMock.wishlistItem.findFirst.mock.calls[0][0].where).toEqual({ userId: "user-1", catalogueVariantId: "v1", purchasedAt: null });
  });

  it("names a filament after its line, colour and spool", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v2", label: "1 kg · 1.75 mm",
      product: { kind: "FILAMENT", name: "Black", brand: { name: "Bambu Lab" }, range: { name: "PLA Basic" } },
    });
    prismaMock.wishlistItem.findFirst.mockResolvedValue(null);
    prismaMock.wishlistItem.create.mockResolvedValue({ id: "w2" });
    expect(await addCatalogueWishlistItem("v2")).toEqual({ success: true, data: { id: "w2" } });
    expect(prismaMock.wishlistItem.create.mock.calls[0][0].data).toEqual({
      userId: "user-1", kind: "FILAMENT", catalogueVariantId: "v2", name: "PLA Basic Black (1 kg · 1.75 mm)", brand: "Bambu Lab",
    });
  });
});

describe("updateWishlistItem", () => {
  it("refuses another user's item without writing", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.findFirst.mockResolvedValue(null);
    expect(await updateWishlistItem("w-other", valid)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.wishlistItem.findFirst.mock.calls[0][0].where).toEqual({ id: "w-other", userId: "user-1" });
    expect(prismaMock.wishlistItem.updateMany).not.toHaveBeenCalled();
  });

  it("writes with an ownership-scoped where and keeps the kind of a linked item", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ catalogueVariantId: "v1" });
    prismaMock.wishlistItem.updateMany.mockResolvedValue({ count: 1 });
    expect(await updateWishlistItem("w1", { ...valid, kind: "SUPPLY" })).toEqual({ success: true, data: undefined });
    const args = prismaMock.wishlistItem.updateMany.mock.calls[0][0];
    expect(args.where).toEqual({ id: "w1", userId: "user-1" });
    expect(args.data).not.toHaveProperty("kind");
    expect(args.data).not.toHaveProperty("catalogueVariantId");
    expect(args.data).not.toHaveProperty("userId");
  });
});

describe("deleteWishlistItem", () => {
  it("deletes only the session user's item and reports a miss", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.deleteMany.mockResolvedValue({ count: 0 });
    expect(await deleteWishlistItem("w-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.wishlistItem.deleteMany).toHaveBeenCalledWith({ where: { id: "w-other", userId: "user-1" } });
  });
});

describe("setWishlistItemPurchased", () => {
  it("sets and clears purchasedAt on the user's own item only", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.updateMany.mockResolvedValue({ count: 1 });
    await setWishlistItemPurchased("w1", true);
    const set = prismaMock.wishlistItem.updateMany.mock.calls[0][0];
    expect(set.where).toEqual({ id: "w1", userId: "user-1" });
    expect(set.data.purchasedAt).toBeInstanceOf(Date);
    await setWishlistItemPurchased("w1", false);
    expect(prismaMock.wishlistItem.updateMany.mock.calls[1][0].data).toEqual({ purchasedAt: null });
  });

  it("reports a miss and never touches inventory", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.updateMany.mockResolvedValue({ count: 0 });
    expect(await setWishlistItemPurchased("w-other", true)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.paint.create).not.toHaveBeenCalled();
    expect(prismaMock.filament.create).not.toHaveBeenCalled();
  });
});
```

Run: `npx vitest run "src/app/(app)/wishlist/actions.test.ts"`
Expected: FAIL — cannot resolve `./actions`.

- [ ] **Step 7: Implement the actions**

Create `src/app/(app)/wishlist/actions.ts`:

```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { wishlistItemSchema } from "@/schemas/wishlist.schema";
import type { ActionResult } from "@/types/api.types";

const NAME_MAX = 160;
const BRAND_MAX = 128;

function isValidId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 64;
}

function revalidateWishlist() {
  revalidatePath("/wishlist");
  revalidatePath("/showcase");
}

export async function addCatalogueWishlistItem(variantId: string): Promise<ActionResult<{ id: string }>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(variantId)) return { success: false, error: "Catalogue item not found" };
  const userId = session.user.id;

  const variant = await prisma.productVariant.findFirst({
    where: {
      id: variantId,
      status: { not: "UNLISTED" },
      product: { kind: { in: ["PAINT", "FILAMENT"] }, status: { not: "UNLISTED" } },
    },
    select: {
      id: true,
      label: true,
      product: { select: { kind: true, name: true, brand: { select: { name: true } }, range: { select: { name: true } } } },
    },
  });
  if (!variant) return { success: false, error: "Catalogue item not found" };

  const duplicate = await prisma.wishlistItem.findFirst({
    where: { userId, catalogueVariantId: variant.id, purchasedAt: null },
    select: { id: true },
  });
  if (duplicate) return { success: false, error: "Already on your wishlist" };

  const p = variant.product;
  const name =
    p.kind === "FILAMENT"
      ? [p.range?.name, p.name].filter(Boolean).join(" ") + (variant.label ? ` (${variant.label})` : "")
      : p.name;

  try {
    const item = await prisma.wishlistItem.create({
      data: {
        userId,
        kind: p.kind,
        catalogueVariantId: variant.id,
        name: name.slice(0, NAME_MAX),
        brand: p.brand.name.slice(0, BRAND_MAX),
      },
      select: { id: true },
    });
    revalidateWishlist();
    return { success: true, data: { id: item.id } };
  } catch {
    return { success: false, error: "Failed to add to wishlist" };
  }
}

export async function createWishlistItem(input: unknown): Promise<ActionResult<{ id: string }>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };

  const parsed = wishlistItemSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Validation failed" };
  const d = parsed.data;

  try {
    const item = await prisma.wishlistItem.create({
      data: {
        userId: session.user.id,
        kind: d.kind || null,
        catalogueVariantId: null,
        name: d.name,
        brand: d.brand || null,
        url: d.url || null,
        quantity: d.quantity,
        priority: d.priority,
        note: d.note || null,
      },
      select: { id: true },
    });
    revalidateWishlist();
    return { success: true, data: { id: item.id } };
  } catch {
    return { success: false, error: "Failed to add to wishlist" };
  }
}

export async function updateWishlistItem(id: string, input: unknown): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id)) return { success: false, error: "Not found" };
  const userId = session.user.id;

  const parsed = wishlistItemSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Validation failed" };
  const d = parsed.data;

  const existing = await prisma.wishlistItem.findFirst({ where: { id, userId }, select: { catalogueVariantId: true } });
  if (!existing) return { success: false, error: "Not found" };

  try {
    const res = await prisma.wishlistItem.updateMany({
      where: { id, userId },
      data: {
        name: d.name,
        brand: d.brand || null,
        url: d.url || null,
        quantity: d.quantity,
        priority: d.priority,
        note: d.note || null,
        // A catalogue-linked item keeps the kind of its catalogue product.
        ...(existing.catalogueVariantId ? {} : { kind: d.kind || null }),
      },
    });
    if (res.count === 0) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to update wishlist item" };
  }
  revalidateWishlist();
  return { success: true, data: undefined };
}

export async function deleteWishlistItem(id: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id)) return { success: false, error: "Not found" };

  try {
    const res = await prisma.wishlistItem.deleteMany({ where: { id, userId: session.user.id } });
    if (res.count === 0) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to delete wishlist item" };
  }
  revalidateWishlist();
  return { success: true, data: undefined };
}

/** Marks an item bought (or not). Never creates inventory: the user adds it explicitly. */
export async function setWishlistItemPurchased(id: string, purchased: boolean): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id) || typeof purchased !== "boolean") return { success: false, error: "Not found" };

  try {
    const res = await prisma.wishlistItem.updateMany({
      where: { id, userId: session.user.id },
      data: { purchasedAt: purchased ? new Date() : null },
    });
    if (res.count === 0) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to update wishlist item" };
  }
  revalidateWishlist();
  return { success: true, data: undefined };
}
```

Run: `npx vitest run "src/app/(app)/wishlist/actions.test.ts"`
Expected: PASS (12 tests).

- [ ] **Step 8: Verify**

Run: `npm test && npx tsc --noEmit && npm run lint`
Expected: tests PASS (114 + 2 + 2 + 12 = 130); tsc clean; lint 9 pre-existing errors only.

- [ ] **Step 9: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261210121000_wishlist src/types/wishlist.types.ts src/schemas/wishlist.schema.ts \
  src/lib/wishlist src/data/wishlist.queries.ts src/data/wishlist.queries.test.ts "src/app/(app)/wishlist/actions.ts" \
  "src/app/(app)/wishlist/actions.test.ts"
git commit -m "feat(wishlist): wishlist items with owner-only actions

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Wishlist UI and "add to inventory" prefill [sonnet]

**Files:**
- Create: `src/lib/security/safe-url.ts`, `src/lib/security/safe-url.test.ts`
- Create: `src/app/(app)/wishlist/page.tsx`
- Create: `src/app/(app)/wishlist/_components/wishlist-view.tsx`
- Create: `src/app/(app)/wishlist/_components/wishlist-item-dialog.tsx`
- Create: `src/components/shared/add-to-wishlist-button.tsx`
- Modify: `src/app/(app)/ranges/[rangeId]/page.tsx` (wishlist button on missing items)
- Modify: `src/app/(app)/paints/_components/paint-form.tsx`, `paint-modal.tsx`
- Modify: `src/app/(app)/filaments/_components/filament-form.tsx`, `filament-modal.tsx`
- Modify: `src/app/(app)/resins/_components/resin-form.tsx`, `resin-modal.tsx`
- Modify: `src/app/(app)/supplies/_components/supply-form.tsx`, `supply-modal.tsx`
- Modify: `src/lib/constants.ts`, `src/components/layout/sidebar.tsx`, `src/components/layout/mobile-sidebar.tsx`

**Interfaces:**
- Consumes: Task 4 actions, `getWishlist`, `WishlistEntry`, `InventoryPrefill`, `toInventoryPrefill`, `WISHLIST_KINDS`, `WISHLIST_PRIORITIES`; `CatalogBrowser({ type, open, onOpenChange, onSelect })`; `getVendorOptions(userId)`, `getLocationOptions(userId)`.
- Produces:
  - `safeHttpUrl(url: string | null | undefined): string | null` — returns the URL only when it parses as http(s) (Task 6 uses it).
  - `AddToWishlistButton({ variantId }: { variantId: string })`
  - Each inventory form and modal accepts `prefill?: InventoryPrefill`, used only when creating. Task 11 extends the filament form's prefill with `catalogueVariantId`.

- [ ] **Step 1: URL rendering guard (test first)**

Create `src/lib/security/safe-url.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { safeHttpUrl } from "./safe-url";

describe("safeHttpUrl", () => {
  it("passes http and https links through", () => {
    expect(safeHttpUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHttpUrl("http://example.com")).toBe("http://example.com");
  });
  it("drops script, data and malformed links, even if they reached the database", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl(" JavaScript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,x")).toBeNull();
    expect(safeHttpUrl("not a url")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
    expect(safeHttpUrl("https://" + "a".repeat(2050))).toBeNull();
  });
});
```

Create `src/lib/security/safe-url.ts`:

```ts
/** Returns the URL when it is an http(s) link of sane length, otherwise null. Never fetches it. */
export function safeHttpUrl(url: string | null | undefined): string | null {
  if (typeof url !== "string" || url.length === 0 || url.length > 2048) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
```

Run: `npx vitest run src/lib/security/safe-url.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 2: Prefill support in the four inventory forms and modals**

`src/app/(app)/paints/_components/paint-form.tsx`:
- Add `import type { InventoryPrefill } from "@/types/wishlist.types";` after the `CatalogItem` import.
- In `PaintFormProps`, after `paint?: { … };` add `prefill?: InventoryPrefill;`.
- Change the signature to `export function PaintForm({ paint, prefill, vendors, locations, onSuccess }: PaintFormProps) {`.
- In `defaultValues`, replace these five lines:

```ts
      name: paint?.name ?? prefill?.name ?? "",
      brand: paint?.brand ?? prefill?.brand ?? "",
```
```ts
      color: paint?.color ?? prefill?.color ?? "",
      colorHex: paint?.colorHex ?? prefill?.colorHex ?? "#000000",
```
```ts
      catalogueVariantId: paint?.catalogueVariantId ?? prefill?.catalogueVariantId ?? "",
```

`src/app/(app)/paints/_components/paint-modal.tsx`:
- Add `import type { InventoryPrefill } from "@/types/wishlist.types";`.
- In `PaintModalProps` add `prefill?: InventoryPrefill;` after `paint?`.
- Destructure `prefill` in the parameters (after `paint,`) and pass `prefill={prefill}` to `<PaintForm` (after `paint={paint}`).

`src/app/(app)/filaments/_components/filament-form.tsx`:
- Add `import type { InventoryPrefill } from "@/types/wishlist.types";` after the `CatalogItem` import.
- In `FilamentFormProps`, after `filament?: { … };` add `prefill?: InventoryPrefill;`.
- Signature: `export function FilamentForm({ filament, prefill, vendors, locations, onSuccess }: FilamentFormProps) {`.
- In `defaultValues`:

```ts
      name: filament?.name ?? prefill?.name ?? "",
      brand: filament?.brand ?? prefill?.brand ?? "",
```
```ts
      color: filament?.color ?? prefill?.color ?? "",
      colorHex: filament?.colorHex ?? prefill?.colorHex ?? "#000000",
```

`src/app/(app)/filaments/_components/filament-modal.tsx`: same three edits as the paint modal (`prefill?: InventoryPrefill;` in `FilamentModalProps`, destructure, `prefill={prefill}` on `<FilamentForm`).

`src/app/(app)/resins/_components/resin-form.tsx`:
- Add `import type { InventoryPrefill } from "@/types/wishlist.types";` after the `CatalogItem` import.
- In `ResinFormProps`, after `resin?: { … };` add `prefill?: InventoryPrefill;`.
- Signature: `export function ResinForm({ resin, prefill, vendors, locations, onSuccess }: ResinFormProps) {`.
- In `defaultValues`:

```ts
      name: resin?.name ?? prefill?.name ?? "",
      brand: resin?.brand ?? prefill?.brand ?? "",
```
```ts
      color: resin?.color ?? prefill?.color ?? "",
      colorHex: resin?.colorHex ?? prefill?.colorHex ?? "#000000",
```

`src/app/(app)/resins/_components/resin-modal.tsx`: same three edits (`ResinModalProps`, destructure, `<ResinForm prefill={prefill}`).

`src/app/(app)/supplies/_components/supply-form.tsx`:
- Add `import type { InventoryPrefill } from "@/types/wishlist.types";` after the last `import` line.
- In `SupplyFormProps`, after `supply?: { … };` add `prefill?: InventoryPrefill;`.
- Signature: `export function SupplyForm({ supply, prefill, vendors, locations, onSuccess }: SupplyFormProps) {`.
- In `defaultValues`:

```ts
      name: supply?.name ?? prefill?.name ?? "",
      brand: supply?.brand ?? prefill?.brand ?? "",
```
```ts
      color: supply?.color ?? prefill?.color ?? "",
      colorHex: supply?.colorHex ?? prefill?.colorHex ?? "",
```

`src/app/(app)/supplies/_components/supply-modal.tsx`: same three edits (`SupplyModalProps`, destructure, `<SupplyForm prefill={prefill}`).

No form ever reads a cost from `prefill` (`InventoryPrefill` has no such field).

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 3: Add-to-wishlist button**

Create `src/components/shared/add-to-wishlist-button.tsx`:

```tsx
"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addCatalogueWishlistItem } from "@/app/(app)/wishlist/actions";

export function AddToWishlistButton({ variantId }: { variantId: string }) {
  const [isPending, startTransition] = useTransition();

  function add() {
    startTransition(async () => {
      const res = await addCatalogueWishlistItem(variantId);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Added to wishlist");
    });
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={add} disabled={isPending} title="Add to wishlist">
      <Heart className="h-4 w-4" />
      <span className="sr-only">Add to wishlist</span>
    </Button>
  );
}
```

In `src/app/(app)/ranges/[rangeId]/page.tsx` add `import { AddToWishlistButton } from "@/components/shared/add-to-wishlist-button";` and replace the missing-list map line with:

```tsx
            {missing.map((i) => <ItemRow key={i.variantId} item={i} action={<AddToWishlistButton variantId={i.variantId} />} />)}
```

- [ ] **Step 4: Item dialog (create / edit free-text fields)**

Create `src/app/(app)/wishlist/_components/wishlist-item-dialog.tsx`:

```tsx
"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WISHLIST_KINDS, WISHLIST_PRIORITIES } from "@/schemas/wishlist.schema";
import type { WishlistEntry } from "@/types/wishlist.types";
import { createWishlistItem, updateWishlistItem } from "../actions";

const KIND_LABELS: Record<(typeof WISHLIST_KINDS)[number], string> = {
  PAINT: "Paint", FILAMENT: "Filament", RESIN: "Resin", SUPPLY: "Supply",
};
const OTHER = "OTHER";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry?: WishlistEntry;
}

export function WishlistItemDialog({ open, onOpenChange, entry }: Props) {
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState(entry?.name ?? "");
  const [brand, setBrand] = useState(entry?.brand ?? "");
  const [kind, setKind] = useState<string>(entry?.kind ?? OTHER);
  const [url, setUrl] = useState(entry?.url ?? "");
  const [quantity, setQuantity] = useState(String(entry?.quantity ?? 1));
  const [priority, setPriority] = useState<string>(entry?.priority ?? "MEDIUM");
  const [note, setNote] = useState(entry?.note ?? "");
  const linked = !!entry?.catalogueVariantId;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = { kind: kind === OTHER ? "" : kind, name, brand, url, quantity, priority, note };
    startTransition(async () => {
      const res = entry ? await updateWishlistItem(entry.id, input) : await createWishlistItem(input);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(entry ? "Wishlist item updated" : "Added to wishlist");
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{entry ? "Edit wishlist item" : "Add to wishlist"}</DialogTitle>
          <DialogDescription>Links are stored as text and never opened by the server.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-4">
          <div className="col-span-2 space-y-1">
            <Label htmlFor="wl-name">Name</Label>
            <Input id="wl-name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="wl-brand">Brand</Label>
            <Input id="wl-brand" value={brand} maxLength={128} onChange={(e) => setBrand(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Type</Label>
            <Select value={kind} onValueChange={setKind} disabled={linked}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {WISHLIST_KINDS.map((k) => <SelectItem key={k} value={k}>{KIND_LABELS[k]}</SelectItem>)}
                <SelectItem value={OTHER}>Other</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="wl-url">Link (optional)</Label>
            <Input id="wl-url" type="url" value={url} maxLength={2048} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="wl-qty">Quantity</Label>
            <Input id="wl-qty" type="number" min={1} max={999} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Priority</Label>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {WISHLIST_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="wl-note">Note (only you see this)</Label>
            <Textarea id="wl-note" value={note} maxLength={1024} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="col-span-2 flex justify-end">
            <Button type="submit" disabled={isPending}>{entry ? "Save" : "Add"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 5: Wishlist view (client)**

Create `src/app/(app)/wishlist/_components/wishlist-view.tsx`:

```tsx
"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ExternalLink, PackagePlus, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { CatalogBrowser } from "@/components/shared/catalog-browser";
import { PaintModal } from "@/app/(app)/paints/_components/paint-modal";
import { FilamentModal } from "@/app/(app)/filaments/_components/filament-modal";
import { ResinModal } from "@/app/(app)/resins/_components/resin-modal";
import { SupplyModal } from "@/app/(app)/supplies/_components/supply-modal";
import { safeHttpUrl } from "@/lib/security/safe-url";
import { toInventoryPrefill } from "@/lib/wishlist/prefill";
import type { CatalogItem } from "@/types/catalog.types";
import type { WishlistEntry } from "@/types/wishlist.types";
import { addCatalogueWishlistItem, createWishlistItem, deleteWishlistItem, setWishlistItemPurchased } from "../actions";
import { WishlistItemDialog } from "./wishlist-item-dialog";

interface Option { id: string; name: string }

export function WishlistView({ entries, vendors, locations }: { entries: WishlistEntry[]; vendors: Option[]; locations: Option[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<{ entry?: WishlistEntry } | null>(null);
  const [browser, setBrowser] = useState<"paint" | "filament" | null>(null);
  const [inventoryFor, setInventoryFor] = useState<WishlistEntry | null>(null);

  function run(fn: () => Promise<{ success: boolean; error?: string }>, ok: string) {
    startTransition(async () => {
      const res = await fn();
      if (!res.success) {
        toast.error(res.error ?? "Something went wrong");
        return;
      }
      toast.success(ok);
      router.refresh();
    });
  }

  function onCatalogSelect(item: CatalogItem) {
    const kind = browser === "filament" ? "FILAMENT" : "PAINT";
    setBrowser(null);
    if (item.variantId) {
      const variantId = item.variantId;
      run(() => addCatalogueWishlistItem(variantId), "Added to wishlist");
    } else {
      run(() => createWishlistItem({ kind, name: item.name, brand: item.brand, quantity: 1, priority: "MEDIUM" }), "Added to wishlist");
    }
  }

  const open = entries.filter((e) => !e.purchasedAt);
  const bought = entries.filter((e) => e.purchasedAt);
  const prefill = inventoryFor ? toInventoryPrefill(inventoryFor) : undefined;
  const closeInventory = (o: boolean) => { if (!o) setInventoryFor(null); };

  // A render function, not a nested component (react-hooks/static-components).
  function renderRow(e: WishlistEntry) {
    const href = safeHttpUrl(e.url);
    return (
      <Card key={e.id}>
        <CardContent className="flex flex-wrap items-center gap-3 pt-6">
          {e.colorHex ? <ColorSwatch hex={e.colorHex} size="md" /> : <div className="h-6 w-6 rounded-sm border border-dashed" />}
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{e.quantity > 1 ? `${e.quantity}× ` : ""}{e.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[e.brand, e.kind ? e.kind.toLowerCase() : "other"].filter(Boolean).join(" · ")}
              {e.note ? ` · ${e.note}` : ""}
            </p>
          </div>
          {e.priority === "HIGH" && <Badge>High</Badge>}
          {e.priority === "LOW" && <Badge variant="outline">Low</Badge>}
          {e.reserved && !e.purchasedAt && <Badge variant="secondary">Reserved</Badge>}
          {e.catalogueStatus === "DISCONTINUED" && <Badge variant="outline">Discontinued</Badge>}
          {href && (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-muted-foreground hover:text-foreground" title="Open link">
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
          <Button size="sm" variant="outline" disabled={isPending}
            onClick={() => run(() => setWishlistItemPurchased(e.id, !e.purchasedAt), e.purchasedAt ? "Moved back to wishlist" : "Marked as bought")}>
            {e.purchasedAt ? "Not bought" : "Bought it"}
          </Button>
          {e.kind && (
            <Button size="sm" variant="ghost" onClick={() => setInventoryFor(e)} title="Add to inventory">
              <PackagePlus className="h-4 w-4" />
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setDialog({ entry: e })} title="Edit"><Pencil className="h-4 w-4" /></Button>
          <Button size="sm" variant="ghost" disabled={isPending} title="Delete"
            onClick={() => run(() => deleteWishlistItem(e.id), "Removed from wishlist")}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setDialog({})}>Add item</Button>
        <Button variant="outline" onClick={() => setBrowser("paint")}>From paint catalogue</Button>
        <Button variant="outline" onClick={() => setBrowser("filament")}>From filament catalogue</Button>
      </div>

      {open.length === 0 && <p className="text-sm text-muted-foreground">Your wishlist is empty.</p>}
      <div className="space-y-2">{open.map(renderRow)}</div>

      {bought.length > 0 && (
        <>
          <h3 className="pt-4 text-sm font-medium text-muted-foreground">Bought</h3>
          <div className="space-y-2">{bought.map(renderRow)}</div>
        </>
      )}

      {dialog && (
        <WishlistItemDialog
          key={dialog.entry?.id ?? "new"}
          open
          entry={dialog.entry}
          onOpenChange={(o) => { if (!o) { setDialog(null); router.refresh(); } }}
        />
      )}

      {browser && (
        <CatalogBrowser type={browser} open onOpenChange={(o) => { if (!o) setBrowser(null); }} onSelect={onCatalogSelect} />
      )}

      {inventoryFor?.kind === "PAINT" && (
        <PaintModal open onOpenChange={closeInventory} prefill={prefill} vendors={vendors} locations={locations} />
      )}
      {inventoryFor?.kind === "FILAMENT" && (
        <FilamentModal open onOpenChange={closeInventory} prefill={prefill} vendors={vendors} locations={locations} />
      )}
      {inventoryFor?.kind === "RESIN" && (
        <ResinModal open onOpenChange={closeInventory} prefill={prefill} vendors={vendors} locations={locations} />
      )}
      {inventoryFor?.kind === "SUPPLY" && (
        <SupplyModal open onOpenChange={closeInventory} prefill={prefill} vendors={vendors} locations={locations} />
      )}
    </div>
  );
}
```

- [ ] **Step 6: Wishlist page**

Create `src/app/(app)/wishlist/page.tsx`:

```tsx
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { getWishlist } from "@/data/wishlist.queries";
import { getVendorOptions } from "@/data/vendor.queries";
import { getLocationOptions } from "@/data/location.queries";
import { WishlistView } from "./_components/wishlist-view";

export const dynamic = "force-dynamic";

export default async function WishlistPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const [entries, vendors, locations] = await Promise.all([
    getWishlist(session.user.id),
    getVendorOptions(session.user.id),
    getLocationOptions(session.user.id),
  ]);

  return (
    <div>
      <PageHeader title="Wishlist" description="Things you want. Marking one as bought never adds it to your inventory by itself." />
      <WishlistView entries={entries} vendors={vendors} locations={locations} />
    </div>
  );
}
```

- [ ] **Step 7: Navigation**

In `src/lib/constants.ts` `NAV_ITEMS`, after the `Ranges` entry (Task 3) add:

```ts
  { label: "Wishlist", href: "/wishlist", icon: "Heart", adminOnly: false },
```

In `src/components/layout/sidebar.tsx` add `Heart,` to the `lucide-react` import list and to the `icons` object (after `Layers,`). In `src/components/layout/mobile-sidebar.tsx` add `Heart,` to the import list and change the end of the `icons` line from `Layers };` to `Layers, Heart };`.

- [ ] **Step 8: Verify**

Run: `npm test && npx tsc --noEmit && npm run lint && npm run build`
Expected: tests PASS (130 + 2 = 132); tsc clean; lint 9 pre-existing errors only; build succeeds and lists `/wishlist`, `/ranges` and `/ranges/[rangeId]`.

If `tsconfig.tsbuildinfo` changed: `git checkout tsconfig.tsbuildinfo`.

- [ ] **Step 9: Commit**

```bash
git add src/lib/security/safe-url.ts src/lib/security/safe-url.test.ts "src/app/(app)/wishlist" src/components/shared/add-to-wishlist-button.tsx \
  "src/app/(app)/ranges/[rangeId]/page.tsx" "src/app/(app)/paints/_components" "src/app/(app)/filaments/_components" \
  "src/app/(app)/resins/_components" "src/app/(app)/supplies/_components" src/lib/constants.ts \
  src/components/layout/sidebar.tsx src/components/layout/mobile-sidebar.tsx
git commit -m "feat(wishlist): wishlist page, add from catalogue or range, add-to-inventory prefill

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Showcase — opt-in settings, share-token storage, read-only in-app view [sonnet]

Per user and off by default (R2-3). Logged-in users can browse enabled showcases. A showcase shows owned paints, filaments, resins and supplies, the open wishlist and range progress — built from **explicit selects** and then **explicitly mapped**, so no `cost`, `purchaseDate`, `notes`, vendor, location, e-mail or wishlist `note` can leak even if a query returned more. The share link token is generated here (R2-4); the public route is Task 7.

**Files:**
- Modify: `prisma/schema.prisma` (model `Showcase`, `User.showcase`)
- Create: `prisma/migrations/20261210122000_showcase/migration.sql`
- Create: `src/lib/security/share-token.ts`, `src/lib/security/share-token.test.ts`
- Create: `src/types/showcase.types.ts`
- Create: `src/lib/showcase/wishlist.ts`, `src/lib/showcase/wishlist.test.ts`
- Create: `src/data/showcase.queries.ts`, `src/data/showcase.queries.test.ts`
- Create: `src/app/(app)/showcase/actions.ts`, `src/app/(app)/showcase/actions.test.ts`
- Create: `src/app/(app)/showcase/page.tsx`, `src/app/(app)/showcase/[userId]/page.tsx`, `src/app/(app)/showcase/_components/showcase-settings.tsx`
- Create: `src/components/showcase/showcase-view.tsx`
- Modify: `src/lib/constants.ts`, `src/components/layout/sidebar.tsx`, `src/components/layout/mobile-sidebar.tsx`

**Interfaces:**
- Consumes: `getRangeProgress(userId)` (Task 3), `safeHttpUrl(url)` (Task 5), `WishlistKind`, `WishlistPriority` (Task 4), `prismaMock.showcase/paint/filament/resin/supply/wishlistItem` (Task 1).
- Produces:
  - `generateShareToken(): string` (43-char base64url of 32 random bytes); `hashShareToken(token: string): string` (64-char sha256 hex); `isWellFormedShareToken(v: unknown): v is string`
  - Types in `src/types/showcase.types.ts`: `ShowcasePaint`, `ShowcaseFilament`, `ShowcaseResin`, `ShowcaseSupply`, `ShowcaseWishlistItem { id; kind; name; brand; url; quantity; priority; colorHex; reserved: boolean; reservedByViewer: boolean }`, `ShowcaseRange`, `ShowcaseData`, `ShowcaseSettings`, `ShowcaseDirectoryEntry`
  - `interface ShowcaseWishlistRow` and `toShowcaseWishlist(rows: ShowcaseWishlistRow[], viewerId: string | null): ShowcaseWishlistItem[]` — never outputs `reserverId`
  - `getShowcaseSettings(userId: string): Promise<ShowcaseSettings>`
  - `getShowcaseByUserId(ownerId: string, viewerId: string): Promise<ShowcaseData | null>`
  - `getShowcaseByToken(token: string): Promise<ShowcaseData | null>`
  - `getShowcaseDirectory(viewerId: string): Promise<ShowcaseDirectoryEntry[]>`
  - Actions: `setShowcaseEnabled(enabled: boolean): Promise<ActionResult>`, `createShareLink(): Promise<ActionResult<{ path: string }>>`, `revokeShareLink(): Promise<ActionResult>`
  - `ShowcaseView({ data, wishlistAction? }: { data: ShowcaseData; wishlistAction?: (item: ShowcaseWishlistItem) => React.ReactNode })` — server-compatible (no hooks, no `"use client"`)

- [ ] **Step 1: Schema**

Append to `prisma/schema.prisma`:

```prisma
/// Opt-in, read-only view of a user's collection. Off by default.
model Showcase {
  id             String    @id @default(cuid())
  userId         String    @unique
  enabled        Boolean   @default(false)
  /// sha256 hex of the share token; the token itself is never stored.
  shareTokenHash String?   @unique @db.VarChar(64)
  shareCreatedAt DateTime?
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@map("showcases")
}
```

In `model User`, after `wishlistItems  WishlistItem[]` (Task 4), add:

```prisma
  showcase       Showcase?
```

- [ ] **Step 2: Migration**

Create `prisma/migrations/20261210122000_showcase/migration.sql`:

```sql
-- Round 2: opt-in showcase with a hashed, revocable share token. Additive only.

-- CreateTable
CREATE TABLE "showcases" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "shareTokenHash" VARCHAR(64),
    "shareCreatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "showcases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "showcases_userId_key" ON "showcases"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "showcases_shareTokenHash_key" ON "showcases"("shareTokenHash");

-- AddForeignKey
ALTER TABLE "showcases" ADD CONSTRAINT "showcases_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

Run the **Migration procedure**.
Expected: `20261210122000_showcase` applied; `migrate diff` prints only the two `packages` statements.

- [ ] **Step 3: Share token helpers (test first)**

Create `src/lib/security/share-token.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { generateShareToken, hashShareToken, isWellFormedShareToken } from "./share-token";

describe("share token", () => {
  it("generates 43-char URL-safe tokens that differ each time", () => {
    const a = generateShareToken();
    const b = generateShareToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(isWellFormedShareToken(a)).toBe(true);
  });

  it("hashes to a stable 64-char hex digest that is not the token", () => {
    const t = generateShareToken();
    expect(hashShareToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashShareToken(t)).toBe(hashShareToken(t));
    expect(hashShareToken(t)).not.toContain(t);
  });

  it("rejects malformed tokens", () => {
    for (const bad of ["", "a".repeat(42), "a".repeat(44), "a".repeat(42) + "/", "a".repeat(42) + "=", null, 42, { length: 43 }]) {
      expect(isWellFormedShareToken(bad)).toBe(false);
    }
  });
});
```

Create `src/lib/security/share-token.ts`:

```ts
import { createHash, randomBytes } from "node:crypto";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** 32 random bytes, base64url without padding (43 chars). Shown to the owner once. */
export function generateShareToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What the database stores and looks up. */
export function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isWellFormedShareToken(v: unknown): v is string {
  return typeof v === "string" && TOKEN_RE.test(v);
}
```

Run: `npx vitest run src/lib/security/share-token.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 4: Types**

Create `src/types/showcase.types.ts`:

```ts
import type { WishlistKind, WishlistPriority } from "@/types/wishlist.types";

export interface ShowcasePaint { name: string; brand: string; line: string | null; color: string; colorHex: string; finish: string }
export interface ShowcaseFilament { name: string; brand: string; material: string; color: string; colorHex: string; diameter: number }
export interface ShowcaseResin { name: string; brand: string; resinType: string; color: string; colorHex: string }
export interface ShowcaseSupply { name: string; brand: string; category: string; color: string | null; colorHex: string | null }

export interface ShowcaseWishlistItem {
  id: string;
  kind: WishlistKind | null;
  name: string;
  brand: string | null;
  url: string | null;
  quantity: number;
  priority: WishlistPriority;
  colorHex: string | null;
  /** Someone reserved it. Never says who. */
  reserved: boolean;
  /** The current viewer is the one who reserved it (false for the owner and for share-link visitors). */
  reservedByViewer: boolean;
}

export interface ShowcaseRange { rangeName: string; brandName: string; owned: number; total: number }

export interface ShowcaseData {
  ownerId: string;
  ownerName: string;
  paints: ShowcasePaint[];
  filaments: ShowcaseFilament[];
  resins: ShowcaseResin[];
  supplies: ShowcaseSupply[];
  wishlist: ShowcaseWishlistItem[];
  ranges: ShowcaseRange[];
}

export interface ShowcaseSettings { enabled: boolean; hasShareLink: boolean; shareCreatedAt: Date | null }

export interface ShowcaseDirectoryEntry { userId: string; name: string; isSelf: boolean }
```

- [ ] **Step 5: Wishlist mapping for showcases (test first)**

Create `src/lib/showcase/wishlist.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { toShowcaseWishlist, type ShowcaseWishlistRow } from "./wishlist";

const row: ShowcaseWishlistRow = {
  id: "w1", kind: "PAINT", name: "Dragon Red", brand: "Vallejo", url: "https://example.com/x", quantity: 1, priority: "HIGH",
  catalogueVariant: { colorHex: "#AA0000" }, reservation: { reserverId: "user-2" },
};

describe("toShowcaseWishlist", () => {
  it("tells the owner and anonymous visitors that an item is reserved, never by whom", () => {
    for (const viewer of ["user-1", null]) {
      const [item] = toShowcaseWishlist([row], viewer);
      expect(item.reserved).toBe(true);
      expect(item.reservedByViewer).toBe(false);
      expect(JSON.stringify(item)).not.toContain("user-2");
      expect(item).not.toHaveProperty("reservation");
      expect(item).not.toHaveProperty("reserverId");
    }
  });

  it("tells the reserver it is theirs, and drops unsafe links", () => {
    const [item] = toShowcaseWishlist([{ ...row, url: "javascript:alert(1)" }], "user-2");
    expect(item.reservedByViewer).toBe(true);
    expect(item.url).toBeNull();
    const [free] = toShowcaseWishlist([{ ...row, reservation: null, catalogueVariant: null }], "user-2");
    expect(free).toMatchObject({ reserved: false, reservedByViewer: false, colorHex: null });
  });
});
```

Create `src/lib/showcase/wishlist.ts`:

```ts
import { safeHttpUrl } from "@/lib/security/safe-url";
import type { ShowcaseWishlistItem } from "@/types/showcase.types";
import type { WishlistKind, WishlistPriority } from "@/types/wishlist.types";

export interface ShowcaseWishlistRow {
  id: string;
  kind: WishlistKind | null;
  name: string;
  brand: string | null;
  url: string | null;
  quantity: number;
  priority: WishlistPriority;
  catalogueVariant: { colorHex: string | null } | null;
  /** Only used to compute the two booleans below; never copied to the output. */
  reservation?: { reserverId: string } | null;
}

export function toShowcaseWishlist(rows: ShowcaseWishlistRow[], viewerId: string | null): ShowcaseWishlistItem[] {
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    brand: r.brand,
    url: safeHttpUrl(r.url),
    quantity: r.quantity,
    priority: r.priority,
    colorHex: r.catalogueVariant?.colorHex ?? null,
    reserved: !!r.reservation,
    reservedByViewer: !!r.reservation && viewerId !== null && r.reservation.reserverId === viewerId,
  }));
}
```

Run: `npx vitest run src/lib/showcase/wishlist.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Write failing query tests**

Create `src/data/showcase.queries.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";
import { hashShareToken, generateShareToken } from "@/lib/security/share-token";

const { getRangeProgress } = vi.hoisted(() => ({ getRangeProgress: vi.fn() }));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("@/data/range-progress.queries", () => ({ getRangeProgress }));

import { getShowcaseByToken, getShowcaseByUserId, getShowcaseSettings } from "./showcase.queries";

const FORBIDDEN = ["cost", "purchaseDate", "notes", "note", "vendor", "vendorId", "location", "locationId", "email", "hashedPassword"];

function primeCollection() {
  // The mocks return MORE than the select asks for, to prove the mapping drops it.
  const secret = { cost: 99.5, purchaseDate: new Date(), notes: "SECRET-NOTE", vendorId: "v", locationId: "l" };
  prismaMock.paint.findMany.mockResolvedValue([{ name: "Abaddon Black", brand: "Warhammer", line: "Base", color: "Black", colorHex: "#231F20", finish: "Matte", ...secret }]);
  prismaMock.filament.findMany.mockResolvedValue([{ name: "PLA Basic", brand: "Bambu Lab", material: "PLA", color: "Black", colorHex: "#000000", diameter: 1.75, ...secret }]);
  prismaMock.resin.findMany.mockResolvedValue([{ name: "Grey", brand: "Elegoo", resinType: "Standard", color: "Grey", colorHex: "#888888", ...secret }]);
  prismaMock.supply.findMany.mockResolvedValue([{ name: "Glitter", brand: "X", category: "Glitter", color: null, colorHex: null, ...secret }]);
  prismaMock.wishlistItem.findMany.mockResolvedValue([{
    id: "w1", kind: "PAINT", name: "Dragon Red", brand: "Vallejo", url: null, quantity: 1, priority: "HIGH",
    note: "SECRET-NOTE", catalogueVariant: { colorHex: "#AA0000" },
  }]);
  getRangeProgress.mockResolvedValue([{ rangeId: "r1", rangeName: "Base", brandName: "Warhammer", discontinued: false, owned: 3, total: 40, followed: true }]);
}

beforeEach(() => vi.clearAllMocks());

describe("getShowcaseByToken", () => {
  it("never queries the database for a malformed token", async () => {
    for (const bad of ["", "short", "a".repeat(42) + "!", "../../etc/passwd", "a".repeat(500)]) {
      expect(await getShowcaseByToken(bad)).toBeNull();
    }
    expect(prismaMock.showcase.findFirst).not.toHaveBeenCalled();
  });

  it("looks the token up by hash on enabled showcases only; revoked or disabled → null", async () => {
    const token = generateShareToken();
    prismaMock.showcase.findFirst.mockResolvedValue(null);
    expect(await getShowcaseByToken(token)).toBeNull();
    expect(prismaMock.showcase.findFirst.mock.calls[0][0]).toEqual({
      where: { shareTokenHash: hashShareToken(token), enabled: true },
      select: { user: { select: { id: true, name: true } } },
    });
  });

  it("returns the collection without prices, notes, vendors, locations or e-mail", async () => {
    prismaMock.showcase.findFirst.mockResolvedValue({ user: { id: "owner-1", name: "Sam" } });
    primeCollection();
    const data = await getShowcaseByToken(generateShareToken());

    expect(data).not.toBeNull();
    const json = JSON.stringify(data);
    for (const key of FORBIDDEN) expect(json).not.toContain(`"${key}"`);
    expect(json).not.toContain("SECRET-NOTE");
    expect(data!.paints).toEqual([{ name: "Abaddon Black", brand: "Warhammer", line: "Base", color: "Black", colorHex: "#231F20", finish: "Matte" }]);
    expect(data!.ranges).toEqual([{ rangeName: "Base", brandName: "Warhammer", owned: 3, total: 40 }]);

    for (const d of [prismaMock.paint, prismaMock.filament, prismaMock.resin, prismaMock.supply, prismaMock.wishlistItem]) {
      const args = d.findMany.mock.calls[0][0];
      expect(args.where.userId).toBe("owner-1");
      for (const key of FORBIDDEN) expect(args.select).not.toHaveProperty(key);
    }
    expect(prismaMock.wishlistItem.findMany.mock.calls[0][0].where).toEqual({ userId: "owner-1", purchasedAt: null });
  });
});

describe("getShowcaseByUserId", () => {
  it("returns null unless the owner enabled their showcase", async () => {
    prismaMock.showcase.findFirst.mockResolvedValue(null);
    expect(await getShowcaseByUserId("owner-1", "viewer-1")).toBeNull();
    expect(prismaMock.showcase.findFirst.mock.calls[0][0].where).toEqual({ userId: "owner-1", enabled: true });
    expect(prismaMock.paint.findMany).not.toHaveBeenCalled();
  });
});

describe("getShowcaseSettings", () => {
  it("defaults to off with no link, and never returns the hash", async () => {
    prismaMock.showcase.findUnique.mockResolvedValue(null);
    expect(await getShowcaseSettings("user-1")).toEqual({ enabled: false, hasShareLink: false, shareCreatedAt: null });
    prismaMock.showcase.findUnique.mockResolvedValue({ enabled: true, shareTokenHash: "f".repeat(64), shareCreatedAt: new Date(0) });
    const s = await getShowcaseSettings("user-1");
    expect(s).toEqual({ enabled: true, hasShareLink: true, shareCreatedAt: new Date(0) });
    expect(JSON.stringify(s)).not.toContain("f".repeat(64));
  });
});
```

Run: `npx vitest run src/data/showcase.queries.test.ts`
Expected: FAIL — cannot resolve `./showcase.queries`.

- [ ] **Step 7: Implement the queries**

Create `src/data/showcase.queries.ts`:

```ts
import { prisma } from "@/lib/prisma";
import { getRangeProgress } from "@/data/range-progress.queries";
import { hashShareToken, isWellFormedShareToken } from "@/lib/security/share-token";
import { toShowcaseWishlist } from "@/lib/showcase/wishlist";
import type { ShowcaseData, ShowcaseDirectoryEntry, ShowcaseSettings } from "@/types/showcase.types";

const SHOWCASE_TAKE = 2000;
const FALLBACK_NAME = "A Dragon's Stash collector";
const OWNER_SELECT = { user: { select: { id: true, name: true } } } as const;

function displayName(name: string | null): string {
  return name?.trim() || FALLBACK_NAME;
}

/** Explicit selects AND explicit mapping: nothing outside these columns can reach a viewer. */
async function loadShowcase(ownerId: string, ownerName: string | null, viewerId: string | null): Promise<ShowcaseData> {
  const owned = { userId: ownerId, archived: false };
  const order = [{ brand: "asc" as const }, { name: "asc" as const }];
  const [paints, filaments, resins, supplies, wishlist, ranges] = await Promise.all([
    prisma.paint.findMany({
      where: owned, orderBy: order, take: SHOWCASE_TAKE,
      select: { name: true, brand: true, line: true, color: true, colorHex: true, finish: true },
    }),
    prisma.filament.findMany({
      where: owned, orderBy: order, take: SHOWCASE_TAKE,
      select: { name: true, brand: true, material: true, color: true, colorHex: true, diameter: true },
    }),
    prisma.resin.findMany({
      where: owned, orderBy: order, take: SHOWCASE_TAKE,
      select: { name: true, brand: true, resinType: true, color: true, colorHex: true },
    }),
    prisma.supply.findMany({
      where: owned, orderBy: order, take: SHOWCASE_TAKE,
      select: { name: true, brand: true, category: true, color: true, colorHex: true },
    }),
    prisma.wishlistItem.findMany({
      where: { userId: ownerId, purchasedAt: null },
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
      take: 500,
      select: {
        id: true, kind: true, name: true, brand: true, url: true, quantity: true, priority: true,
        catalogueVariant: { select: { colorHex: true } },
      },
    }),
    getRangeProgress(ownerId),
  ]);

  return {
    ownerId,
    ownerName: displayName(ownerName),
    paints: paints.map((p) => ({ name: p.name, brand: p.brand, line: p.line, color: p.color, colorHex: p.colorHex, finish: p.finish })),
    filaments: filaments.map((f) => ({ name: f.name, brand: f.brand, material: f.material, color: f.color, colorHex: f.colorHex, diameter: f.diameter })),
    resins: resins.map((r) => ({ name: r.name, brand: r.brand, resinType: r.resinType, color: r.color, colorHex: r.colorHex })),
    supplies: supplies.map((s) => ({ name: s.name, brand: s.brand, category: s.category, color: s.color, colorHex: s.colorHex })),
    wishlist: toShowcaseWishlist(wishlist, viewerId),
    ranges: ranges.map((r) => ({ rangeName: r.rangeName, brandName: r.brandName, owned: r.owned, total: r.total })),
  };
}

export async function getShowcaseSettings(userId: string): Promise<ShowcaseSettings> {
  const row = await prisma.showcase.findUnique({
    where: { userId },
    select: { enabled: true, shareTokenHash: true, shareCreatedAt: true },
  });
  return {
    enabled: row?.enabled ?? false,
    hasShareLink: !!row?.shareTokenHash,
    shareCreatedAt: row?.shareCreatedAt ?? null,
  };
}

/** In-app view for a logged-in viewer. */
export async function getShowcaseByUserId(ownerId: string, viewerId: string): Promise<ShowcaseData | null> {
  if (typeof ownerId !== "string" || ownerId.length === 0 || ownerId.length > 64) return null;
  const row = await prisma.showcase.findFirst({ where: { userId: ownerId, enabled: true }, select: OWNER_SELECT });
  if (!row) return null;
  return loadShowcase(row.user.id, row.user.name, viewerId);
}

/** Public share link. A malformed token never reaches the database. */
export async function getShowcaseByToken(token: string): Promise<ShowcaseData | null> {
  if (!isWellFormedShareToken(token)) return null;
  const row = await prisma.showcase.findFirst({
    where: { shareTokenHash: hashShareToken(token), enabled: true },
    select: OWNER_SELECT,
  });
  if (!row) return null;
  return loadShowcase(row.user.id, row.user.name, null);
}

export async function getShowcaseDirectory(viewerId: string): Promise<ShowcaseDirectoryEntry[]> {
  const rows = await prisma.showcase.findMany({
    where: { enabled: true },
    orderBy: { updatedAt: "desc" },
    take: 200,
    select: OWNER_SELECT,
  });
  return rows.map((r) => ({ userId: r.user.id, name: displayName(r.user.name), isSelf: r.user.id === viewerId }));
}
```

Run: `npx vitest run src/data/showcase.queries.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 8: Settings actions (test first)**

Create `src/app/(app)/showcase/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";
import { hashShareToken } from "@/lib/security/share-token";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { setShowcaseEnabled, createShareLink, revokeShareLink } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("setShowcaseEnabled", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await setShowcaseEnabled(true)).toEqual({ success: false, error: "Unauthorized" });
  });

  it("rejects a non-boolean", async () => {
    signedIn("user-1");
    expect(await setShowcaseEnabled("yes" as unknown as boolean)).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.showcase.upsert).not.toHaveBeenCalled();
  });

  it("upserts the session user's showcase only", async () => {
    signedIn("user-1");
    expect(await setShowcaseEnabled(true)).toEqual({ success: true, data: undefined });
    expect(prismaMock.showcase.upsert).toHaveBeenCalledWith({
      where: { userId: "user-1" }, create: { userId: "user-1", enabled: true }, update: { enabled: true },
    });
  });
});

describe("share link", () => {
  it("returns the token once and stores only its hash", async () => {
    signedIn("user-1");
    const res = await createShareLink();
    expect(res.success).toBe(true);
    const path = (res as { data: { path: string } }).data.path;
    const token = path.replace("/share/", "");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const args = prismaMock.showcase.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ userId: "user-1" });
    expect(args.update.shareTokenHash).toBe(hashShareToken(token));
    expect(args.create.shareTokenHash).toBe(hashShareToken(token));
    expect(JSON.stringify(args)).not.toContain(token);
  });

  it("rotates: a second link has a different token (the old hash is overwritten)", async () => {
    signedIn("user-1");
    const a = await createShareLink();
    const b = await createShareLink();
    expect((a as { data: { path: string } }).data.path).not.toBe((b as { data: { path: string } }).data.path);
  });

  it("revoke clears the hash for the session user", async () => {
    signedIn("user-1");
    prismaMock.showcase.updateMany.mockResolvedValue({ count: 1 });
    expect(await revokeShareLink()).toEqual({ success: true, data: undefined });
    expect(prismaMock.showcase.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1" }, data: { shareTokenHash: null, shareCreatedAt: null },
    });
  });
});
```

Create `src/app/(app)/showcase/actions.ts`:

```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { generateShareToken, hashShareToken } from "@/lib/security/share-token";
import type { ActionResult } from "@/types/api.types";

export async function setShowcaseEnabled(enabled: boolean): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (typeof enabled !== "boolean") return { success: false, error: "Validation failed" };
  const userId = session.user.id;

  try {
    await prisma.showcase.upsert({ where: { userId }, create: { userId, enabled }, update: { enabled } });
  } catch {
    return { success: false, error: "Failed to update showcase" };
  }
  revalidatePath("/showcase", "layout");
  return { success: true, data: undefined };
}

/** Creates or replaces the share link. The token is returned once; only its hash is stored. */
export async function createShareLink(): Promise<ActionResult<{ path: string }>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  const userId = session.user.id;

  const token = generateShareToken();
  const shareTokenHash = hashShareToken(token);
  const shareCreatedAt = new Date();
  try {
    await prisma.showcase.upsert({
      where: { userId },
      create: { userId, shareTokenHash, shareCreatedAt },
      update: { shareTokenHash, shareCreatedAt },
    });
  } catch {
    return { success: false, error: "Failed to create share link" };
  }
  revalidatePath("/showcase");
  return { success: true, data: { path: `/share/${token}` } };
}

export async function revokeShareLink(): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };

  try {
    await prisma.showcase.updateMany({
      where: { userId: session.user.id },
      data: { shareTokenHash: null, shareCreatedAt: null },
    });
  } catch {
    return { success: false, error: "Failed to revoke share link" };
  }
  revalidatePath("/showcase");
  return { success: true, data: undefined };
}
```

Run: `npx vitest run "src/app/(app)/showcase/actions.test.ts"`
Expected: PASS (6 tests).

- [ ] **Step 9: Shared read-only renderer**

Create `src/components/showcase/showcase-view.tsx`:

```tsx
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ColorSwatch } from "@/components/shared/color-swatch";
import type { ShowcaseData, ShowcaseWishlistItem } from "@/types/showcase.types";

interface Entry { key: string; hex: string | null; title: string; subtitle: string }

function Section({ title, entries }: { title: string; entries: Entry[] }) {
  if (entries.length === 0) return null;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title} ({entries.length})</CardTitle></CardHeader>
      <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((e) => (
          <div key={e.key} className="flex items-center gap-2 text-sm">
            {e.hex ? <ColorSwatch hex={e.hex} size="sm" /> : <div className="h-4 w-4 rounded-sm border border-dashed" />}
            <div className="min-w-0">
              <p className="truncate">{e.title}</p>
              <p className="truncate text-xs text-muted-foreground">{e.subtitle}</p>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Read-only. No prices, notes, vendors or locations exist in ShowcaseData. */
export function ShowcaseView({ data, wishlistAction }: { data: ShowcaseData; wishlistAction?: (item: ShowcaseWishlistItem) => ReactNode }) {
  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold tracking-tight">{data.ownerName}&apos;s collection</h2>

      {data.ranges.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Range progress</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {data.ranges.map((r) => {
              const pct = r.total > 0 ? Math.round((r.owned / r.total) * 100) : 0;
              return (
                <div key={`${r.brandName}/${r.rangeName}`} className="text-sm">
                  <div className="flex justify-between"><span>{r.brandName} · {r.rangeName}</span><span>{r.owned}/{r.total}</span></div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-muted" aria-hidden>
                    <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {data.wishlist.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Wishlist ({data.wishlist.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {data.wishlist.map((w) => (
              <div key={w.id} className="flex flex-wrap items-center gap-2 text-sm">
                {w.colorHex ? <ColorSwatch hex={w.colorHex} size="sm" /> : <div className="h-4 w-4 rounded-sm border border-dashed" />}
                <span className="flex-1 truncate">
                  {w.quantity > 1 ? `${w.quantity}× ` : ""}{w.name}
                  {w.brand ? <span className="text-muted-foreground"> · {w.brand}</span> : null}
                </span>
                {w.url && (
                  <a href={w.url} target="_blank" rel="noopener noreferrer nofollow" className="text-xs underline">link</a>
                )}
                {w.priority === "HIGH" && <Badge>High</Badge>}
                {w.reservedByViewer ? <Badge variant="secondary">Reserved by you</Badge> : w.reserved ? <Badge variant="secondary">Reserved</Badge> : null}
                {wishlistAction?.(w)}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Section title="Paints" entries={data.paints.map((p, i) => ({ key: `p${i}`, hex: p.colorHex, title: p.name, subtitle: [p.brand, p.line, p.finish].filter(Boolean).join(" · ") }))} />
      <Section title="Filaments" entries={data.filaments.map((f, i) => ({ key: `f${i}`, hex: f.colorHex, title: f.name, subtitle: `${f.brand} · ${f.material} · ${f.diameter} mm` }))} />
      <Section title="Resins" entries={data.resins.map((r, i) => ({ key: `r${i}`, hex: r.colorHex, title: r.name, subtitle: `${r.brand} · ${r.resinType}` }))} />
      <Section title="Supplies" entries={data.supplies.map((s, i) => ({ key: `s${i}`, hex: s.colorHex, title: s.name, subtitle: `${s.brand} · ${s.category}` }))} />
    </div>
  );
}
```

- [ ] **Step 10: Settings card (client)**

Create `src/app/(app)/showcase/_components/showcase-settings.tsx`:

```tsx
"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ShowcaseSettings } from "@/types/showcase.types";
import { createShareLink, revokeShareLink, setShowcaseEnabled } from "../actions";

export function ShowcaseSettingsCard({ settings, userId }: { settings: ShowcaseSettings; userId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [freshLink, setFreshLink] = useState<string | null>(null);

  function toggle(enabled: boolean) {
    startTransition(async () => {
      const res = await setShowcaseEnabled(enabled);
      if (!res.success) return void toast.error(res.error);
      router.refresh();
    });
  }

  function makeLink() {
    startTransition(async () => {
      const res = await createShareLink();
      if (!res.success) return void toast.error(res.error);
      setFreshLink(`${window.location.origin}${res.data.path}`);
      router.refresh();
    });
  }

  function revoke() {
    startTransition(async () => {
      const res = await revokeShareLink();
      if (!res.success) return void toast.error(res.error);
      setFreshLink(null);
      toast.success("Share link revoked");
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your showcase</CardTitle>
        <CardDescription>
          Off by default. When on, signed-in users and anyone with your share link can see what you own, your open
          wishlist and your range progress. Prices, notes, vendors and locations are never shown.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch id="showcase-enabled" checked={settings.enabled} onCheckedChange={toggle} disabled={isPending} />
          <label htmlFor="showcase-enabled" className="text-sm">{settings.enabled ? "Showcase is on" : "Showcase is off"}</label>
          {settings.enabled && <Link href={`/showcase/${userId}`} className="text-sm underline">Preview</Link>}
        </div>

        <div className="space-y-2">
          <p className="text-sm">
            {settings.hasShareLink
              ? `A share link exists (created ${settings.shareCreatedAt ? new Date(settings.shareCreatedAt).toLocaleDateString() : "earlier"}).`
              : "No share link."}{" "}
            Links only work while the showcase is on.
          </p>
          {freshLink && (
            <div className="flex gap-2">
              <Input readOnly value={freshLink} onFocus={(e) => e.currentTarget.select()} />
              <Button type="button" variant="outline" onClick={() => { void navigator.clipboard.writeText(freshLink); toast.success("Copied"); }}>Copy</Button>
            </div>
          )}
          {freshLink && <p className="text-xs text-muted-foreground">Copy it now: it is shown only once. Replacing it stops the old link working.</p>}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={makeLink} disabled={isPending}>
              {settings.hasShareLink ? "Replace share link" : "Create share link"}
            </Button>
            {settings.hasShareLink && (
              <Button type="button" variant="destructive" onClick={revoke} disabled={isPending}>Revoke link</Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
```

- [ ] **Step 11: Pages**

Create `src/app/(app)/showcase/page.tsx`:

```tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getShowcaseDirectory, getShowcaseSettings } from "@/data/showcase.queries";
import { ShowcaseSettingsCard } from "./_components/showcase-settings";

export const dynamic = "force-dynamic";

export default async function ShowcasePage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const [settings, directory] = await Promise.all([getShowcaseSettings(userId), getShowcaseDirectory(userId)]);
  const others = directory.filter((d) => !d.isSelf);

  return (
    <div className="space-y-6">
      <PageHeader title="Showcase" description="Share your collection read-only." />
      <ShowcaseSettingsCard settings={settings} userId={userId} />
      <Card>
        <CardHeader><CardTitle className="text-base">Other showcases</CardTitle></CardHeader>
        <CardContent className="space-y-1">
          {others.length === 0 && <p className="text-sm text-muted-foreground">Nobody else has turned theirs on yet.</p>}
          {others.map((d) => (
            <Link key={d.userId} href={`/showcase/${d.userId}`} className="block text-sm hover:underline">{d.name}</Link>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
```

Create `src/app/(app)/showcase/[userId]/page.tsx`:

```tsx
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getShowcaseByUserId } from "@/data/showcase.queries";
import { ShowcaseView } from "@/components/showcase/showcase-view";

export const dynamic = "force-dynamic";

export default async function UserShowcasePage({ params }: { params: Promise<{ userId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { userId } = await params;

  const data = await getShowcaseByUserId(userId, session.user.id);
  if (!data) notFound();

  return <ShowcaseView data={data} />;
}
```

- [ ] **Step 12: Navigation**

In `src/lib/constants.ts` `NAV_ITEMS`, after the `Wishlist` entry (Task 5) add:

```ts
  { label: "Showcase", href: "/showcase", icon: "Eye", adminOnly: false },
```

In `src/components/layout/sidebar.tsx` add `Eye,` to the `lucide-react` import list and to the `icons` object (after `Heart,`). In `src/components/layout/mobile-sidebar.tsx` add `Eye,` to the import list and change the end of the `icons` line from `Heart };` to `Heart, Eye };`.

- [ ] **Step 13: Verify**

Run: `npm test && npx tsc --noEmit && npm run lint`
Expected: tests PASS (132 + 3 + 2 + 5 + 6 = 148); tsc clean; lint 9 pre-existing errors only.

- [ ] **Step 14: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261210122000_showcase src/lib/security/share-token.ts src/lib/security/share-token.test.ts \
  src/types/showcase.types.ts src/lib/showcase src/data/showcase.queries.ts src/data/showcase.queries.test.ts \
  "src/app/(app)/showcase" src/components/showcase src/lib/constants.ts src/components/layout/sidebar.tsx src/components/layout/mobile-sidebar.tsx
git commit -m "feat(showcase): opt-in read-only showcase with hashed share token

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Public share route — outside auth, read-only, noindex [sonnet]

**Files:**
- Modify: `src/lib/auth.config.ts`
- Create: `src/lib/auth.config.test.ts`
- Modify: `next.config.ts`
- Create: `src/lib/security/share-headers.ts`, `src/lib/security/share-headers.test.ts`
- Create: `src/app/share/[token]/page.tsx`

**Interfaces:**
- Consumes: `getShowcaseByToken(token)` and `ShowcaseView` (Task 6).
- Produces:
  - `authorized` lets `/share/<anything>` through without a session; every other protected path is unchanged.
  - `SHARE_METADATA: Metadata` (robots noindex/nofollow/nocache, `referrer: "no-referrer"`) in `src/lib/security/share-headers.ts`.
  - `next.config.ts` sends `X-Robots-Tag: noindex, nofollow, noarchive` and `Referrer-Policy: no-referrer` on `/share/:path*`. (`Cache-Control` is left to Next: a `force-dynamic` page is already sent `private, no-cache, no-store`, and Next overrides custom `Cache-Control` on pages.)

- [ ] **Step 1: Write failing tests**

Create `src/lib/auth.config.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import authConfig from "./auth.config";

type AuthorizedArgs = Parameters<typeof authConfig.callbacks.authorized>[0];
const check = (path: string, loggedIn = false) =>
  authConfig.callbacks.authorized({
    auth: loggedIn ? { user: { id: "u1" }, expires: "" } : null,
    request: { nextUrl: new URL(`http://localhost${path}`) },
  } as unknown as AuthorizedArgs);

describe("auth middleware: authorized()", () => {
  it("lets anonymous visitors open share links", () => {
    expect(check("/share/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ")).toBe(true);
    expect(check("/share/anything")).toBe(true);
  });

  it("keeps everything else behind the login, including look-alike paths", () => {
    expect(check("/showcase")).toBe(false);
    expect(check("/showcase/user-1")).toBe(false);
    expect(check("/share")).toBe(false);
    expect(check("/sharex/abc")).toBe(false);
    expect(check("/wishlist")).toBe(false);
    expect(check("/wishlist", true)).toBe(true);
  });
});
```

Create `src/lib/security/share-headers.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import nextConfig from "../../../next.config";
import { SHARE_METADATA } from "./share-headers";

describe("share route hardening", () => {
  it("sends noindex and no-referrer headers on /share/*", async () => {
    const rules = await nextConfig.headers!();
    const share = rules.find((r) => r.source === "/share/:path*");
    expect(share?.headers).toEqual(expect.arrayContaining([
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ]));
  });

  it("tells crawlers not to index or follow the page", () => {
    expect(SHARE_METADATA.robots).toEqual({ index: false, follow: false, nocache: true });
    expect(SHARE_METADATA.referrer).toBe("no-referrer");
  });

  it("the share page is read-only: no server actions, forms or reserve controls", () => {
    const src = readFileSync(fileURLToPath(new URL("../../app/share/[token]/page.tsx", import.meta.url)), "utf8");
    expect(src).not.toMatch(/use server|<form|wishlistAction|ReserveButton|\/actions"/);
    expect(src).toContain("SHARE_METADATA");
    expect(src).toContain("notFound()");
  });
});
```

Run: `npx vitest run src/lib/auth.config.test.ts src/lib/security/share-headers.test.ts`
Expected: FAIL — `/share/…` returns false; `share-headers` and the page do not exist; `nextConfig.headers` is undefined.

- [ ] **Step 2: Allow `/share/` in the middleware callback**

In `src/lib/auth.config.ts`, after `const isHealth = nextUrl.pathname.startsWith("/api/health");` add:

```ts
      // Public, read-only showcase links. The page itself 404s unless the token matches an enabled showcase.
      const isShare = nextUrl.pathname.startsWith("/share/");
```

and change `if (isHealth || isApiAuth) return true;` to:

```ts
      if (isHealth || isApiAuth || isShare) return true;
```

- [ ] **Step 3: Headers and metadata**

Replace `next.config.ts` with:

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  async headers() {
    return [
      {
        // Public share links: never indexed, and the token never leaks through the Referer header.
        source: "/share/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;
```

Create `src/lib/security/share-headers.ts`:

```ts
import type { Metadata } from "next";

/** Metadata for /share/[token]: a secret, read-only page that must never be indexed. */
export const SHARE_METADATA: Metadata = {
  title: "Shared collection",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};
```

- [ ] **Step 4: The public page**

Create `src/app/share/[token]/page.tsx`:

```tsx
import { notFound } from "next/navigation";
import { getShowcaseByToken } from "@/data/showcase.queries";
import { ShowcaseView } from "@/components/showcase/showcase-view";
import { SHARE_METADATA } from "@/lib/security/share-headers";

export const dynamic = "force-dynamic";
export const metadata = SHARE_METADATA;

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await getShowcaseByToken(token);
  if (!data) notFound();

  return (
    <main className="mx-auto max-w-5xl p-4 lg:p-6">
      <ShowcaseView data={data} />
      <p className="mt-8 text-xs text-muted-foreground">
        Read-only view shared from Dragon&apos;s Stash. Sign in to reserve a gift.
      </p>
    </main>
  );
}
```

Run: `npx vitest run src/lib/auth.config.test.ts src/lib/security/share-headers.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Verify (including the build, which loads `next.config.ts`)**

Run: `npm test && npx tsc --noEmit && npm run lint && npm run build`
Expected: tests PASS (148 + 5 = 153); tsc clean; lint 9 pre-existing errors only; build succeeds and lists `ƒ /share/[token]`, `/showcase`, `/showcase/[userId]`.

If `tsconfig.tsbuildinfo` changed: `git checkout tsconfig.tsbuildinfo`.

- [ ] **Step 6: Commit**

```bash
git add src/lib/auth.config.ts src/lib/auth.config.test.ts next.config.ts src/lib/security/share-headers.ts \
  src/lib/security/share-headers.test.ts "src/app/share/[token]/page.tsx"
git commit -m "feat(showcase): public read-only share page with noindex and no-referrer

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Gift reservations — logged-in only, anonymous to the owner [sonnet]

R2-1: only logged-in users reserve; share-link visitors see "Reserved" but cannot reserve. R2-2: the owner sees "Reserved", never who — no owner-facing query selects `reserverId`. One reservation per wishlist item (unique), whatever the quantity. A user cannot reserve their own items. The reserver can cancel.

**Files:**
- Modify: `prisma/schema.prisma` (model `GiftReservation`; `User.giftReservations`; `WishlistItem.reservation`)
- Create: `prisma/migrations/20261210123000_gift_reservations/migration.sql`
- Create: `src/app/(app)/showcase/reservation-actions.ts`, `src/app/(app)/showcase/reservation-actions.test.ts`
- Modify: `src/data/wishlist.queries.ts`, `src/data/wishlist.queries.test.ts`
- Modify: `src/data/showcase.queries.ts`, `src/data/showcase.queries.test.ts`
- Create: `src/app/(app)/showcase/_components/reserve-button.tsx`
- Modify: `src/app/(app)/showcase/[userId]/page.tsx`, `src/app/(app)/showcase/page.tsx`

**Interfaces:**
- Consumes: `toShowcaseWishlist` (reads `reservation.reserverId`, outputs only booleans), `ShowcaseView` `wishlistAction` prop, `prismaMock.giftReservation` (Task 1).
- Produces:
  - `reserveWishlistItem(itemId: string): Promise<ActionResult>`; `cancelReservation(itemId: string): Promise<ActionResult>`
  - Error strings: `"Unauthorized"`, `"Not found"`, `"You cannot reserve your own wishlist item"`, `"Already reserved"`.
  - `interface MyReservation { wishlistItemId: string; name: string; brand: string | null; ownerId: string; ownerName: string }`; `getMyReservations(reserverId: string): Promise<MyReservation[]>` in `showcase.queries.ts`.
  - `getWishlist` now sets `reserved` from `reservation: { select: { id: true } }`.

- [ ] **Step 1: Schema**

Append to `prisma/schema.prisma`:

```prisma
/// A logged-in user's promise to buy someone's wishlist item. The owner never sees who.
model GiftReservation {
  id             String   @id @default(cuid())
  wishlistItemId String   @unique
  reserverId     String
  createdAt      DateTime @default(now())

  wishlistItem WishlistItem @relation(fields: [wishlistItemId], references: [id], onDelete: Cascade)
  reserver     User         @relation(fields: [reserverId], references: [id], onDelete: Cascade)

  @@index([reserverId])
  @@map("gift_reservations")
}
```

In `model User`, after `showcase       Showcase?` (Task 6), add:

```prisma
  giftReservations GiftReservation[]
```

In `model WishlistItem`, after the `catalogueVariant ProductVariant? …` relation line, add:

```prisma
  reservation      GiftReservation?
```

- [ ] **Step 2: Migration**

Create `prisma/migrations/20261210123000_gift_reservations/migration.sql`:

```sql
-- Round 2: gift reservations on wishlist items (one per item). Additive only.

-- CreateTable
CREATE TABLE "gift_reservations" (
    "id" TEXT NOT NULL,
    "wishlistItemId" TEXT NOT NULL,
    "reserverId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gift_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gift_reservations_wishlistItemId_key" ON "gift_reservations"("wishlistItemId");

-- CreateIndex
CREATE INDEX "gift_reservations_reserverId_idx" ON "gift_reservations"("reserverId");

-- AddForeignKey
ALTER TABLE "gift_reservations" ADD CONSTRAINT "gift_reservations_wishlistItemId_fkey" FOREIGN KEY ("wishlistItemId") REFERENCES "wishlist_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gift_reservations" ADD CONSTRAINT "gift_reservations_reserverId_fkey" FOREIGN KEY ("reserverId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

Run the **Migration procedure**.
Expected: `20261210123000_gift_reservations` applied; `migrate diff` prints only the two `packages` statements.

- [ ] **Step 3: Write failing action tests**

Create `src/app/(app)/showcase/reservation-actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { reserveWishlistItem, cancelReservation } from "./reservation-actions";

beforeEach(() => vi.clearAllMocks());

describe("reserveWishlistItem", () => {
  it("requires sign-in (share-link visitors cannot reserve)", async () => {
    signedOut();
    expect(await reserveWishlistItem("w1")).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.giftReservation.create).not.toHaveBeenCalled();
  });

  it("only finds open items on enabled showcases", async () => {
    signedIn("user-2");
    prismaMock.wishlistItem.findFirst.mockResolvedValue(null);
    expect(await reserveWishlistItem("w1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.wishlistItem.findFirst.mock.calls[0][0].where).toEqual({
      id: "w1", purchasedAt: null, user: { showcase: { is: { enabled: true } } },
    });
    expect(prismaMock.giftReservation.create).not.toHaveBeenCalled();
  });

  it("refuses to reserve your own item", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ id: "w1", userId: "user-1" });
    expect(await reserveWishlistItem("w1")).toEqual({ success: false, error: "You cannot reserve your own wishlist item" });
    expect(prismaMock.giftReservation.create).not.toHaveBeenCalled();
  });

  it("records the session user as reserver", async () => {
    signedIn("user-2");
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ id: "w1", userId: "user-1" });
    prismaMock.giftReservation.create.mockResolvedValue({ id: "g1" });
    expect(await reserveWishlistItem("w1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.giftReservation.create.mock.calls[0][0].data).toEqual({ wishlistItemId: "w1", reserverId: "user-2" });
  });

  it("reports a reservation race as 'Already reserved'", async () => {
    signedIn("user-2");
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ id: "w1", userId: "user-1" });
    prismaMock.giftReservation.create.mockRejectedValue(Object.assign(new Error("Unique constraint"), { code: "P2002" }));
    expect(await reserveWishlistItem("w1")).toEqual({ success: false, error: "Already reserved" });
  });
});

describe("cancelReservation", () => {
  it("deletes only the session user's own reservation", async () => {
    signedIn("user-3");
    prismaMock.giftReservation.deleteMany.mockResolvedValue({ count: 0 });
    expect(await cancelReservation("w1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.giftReservation.deleteMany).toHaveBeenCalledWith({ where: { wishlistItemId: "w1", reserverId: "user-3" } });
  });
});
```

Run: `npx vitest run "src/app/(app)/showcase/reservation-actions.test.ts"`
Expected: FAIL — cannot resolve `./reservation-actions`.

- [ ] **Step 4: Implement the actions**

Create `src/app/(app)/showcase/reservation-actions.ts`:

```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

function isValidId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 64;
}

export async function reserveWishlistItem(itemId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(itemId)) return { success: false, error: "Not found" };

  const item = await prisma.wishlistItem.findFirst({
    where: { id: itemId, purchasedAt: null, user: { showcase: { is: { enabled: true } } } },
    select: { id: true, userId: true },
  });
  if (!item) return { success: false, error: "Not found" };
  if (item.userId === session.user.id) return { success: false, error: "You cannot reserve your own wishlist item" };

  try {
    await prisma.giftReservation.create({
      data: { wishlistItemId: item.id, reserverId: session.user.id },
      select: { id: true },
    });
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === "P2002") return { success: false, error: "Already reserved" };
    return { success: false, error: "Failed to reserve" };
  }
  revalidatePath("/showcase", "layout");
  return { success: true, data: undefined };
}

export async function cancelReservation(itemId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(itemId)) return { success: false, error: "Not found" };

  try {
    const res = await prisma.giftReservation.deleteMany({ where: { wishlistItemId: itemId, reserverId: session.user.id } });
    if (res.count === 0) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to cancel reservation" };
  }
  revalidatePath("/showcase", "layout");
  return { success: true, data: undefined };
}
```

Run: `npx vitest run "src/app/(app)/showcase/reservation-actions.test.ts"`
Expected: PASS (6 tests).

- [ ] **Step 5: Owner's wishlist shows "reserved", never who (test first)**

Append to `src/data/wishlist.queries.test.ts` inside `describe("getWishlist", …)`:

```ts
  it("marks reserved items without ever selecting who reserved them", async () => {
    prismaMock.wishlistItem.findMany.mockResolvedValue([{ ...row, reservation: { id: "g1", reserverId: "user-2" } }]);
    const [e] = await getWishlist("user-1");
    expect(prismaMock.wishlistItem.findMany.mock.calls[0][0].select.reservation).toEqual({ select: { id: true } });
    expect(e.reserved).toBe(true);
    expect(JSON.stringify(e)).not.toContain("user-2");
    expect(JSON.stringify(e)).not.toContain("g1");
  });
```

Run: `npx vitest run src/data/wishlist.queries.test.ts`
Expected: FAIL — `select.reservation` is undefined and `reserved` is false.

In `src/data/wishlist.queries.ts`, add to the `select` (after `catalogueVariant: …`):

```ts
      reservation: { select: { id: true } },
```

and replace `reserved: false,` with:

```ts
    reserved: !!r.reservation,
```

Run: `npx vitest run src/data/wishlist.queries.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Showcase wishlist carries reservation state; "gifts you reserved" (test first)**

Append to `src/data/showcase.queries.test.ts`:

```ts
describe("showcase reservations", () => {
  it("shows the owner 'reserved' but not who; shows the reserver it is theirs", async () => {
    prismaMock.showcase.findFirst.mockResolvedValue({ user: { id: "owner-1", name: "Sam" } });
    primeCollection();
    prismaMock.wishlistItem.findMany.mockResolvedValue([{
      id: "w1", kind: "PAINT", name: "Dragon Red", brand: "Vallejo", url: null, quantity: 1, priority: "HIGH",
      catalogueVariant: null, reservation: { reserverId: "user-2" },
    }]);

    const asOwner = await getShowcaseByUserId("owner-1", "owner-1");
    expect(asOwner!.wishlist[0]).toMatchObject({ reserved: true, reservedByViewer: false });
    expect(JSON.stringify(asOwner)).not.toContain("user-2");
    expect(prismaMock.wishlistItem.findMany.mock.calls[0][0].select.reservation).toEqual({ select: { reserverId: true } });

    const asReserver = await getShowcaseByUserId("owner-1", "user-2");
    expect(asReserver!.wishlist[0]).toMatchObject({ reserved: true, reservedByViewer: true });
  });

  it("lists the viewer's own reservations with the owner's display name only", async () => {
    prismaMock.giftReservation.findMany.mockResolvedValue([
      { wishlistItem: { id: "w1", name: "Dragon Red", brand: "Vallejo", user: { id: "owner-1", name: null } } },
    ]);
    expect(await getMyReservations("user-2")).toEqual([
      { wishlistItemId: "w1", name: "Dragon Red", brand: "Vallejo", ownerId: "owner-1", ownerName: "A Dragon's Stash collector" },
    ]);
    expect(prismaMock.giftReservation.findMany.mock.calls[0][0].where).toEqual({ reserverId: "user-2" });
  });
});
```

and change the import line at the top of that file to:

```ts
import { getShowcaseByToken, getShowcaseByUserId, getShowcaseSettings, getMyReservations } from "./showcase.queries";
```

Run: `npx vitest run src/data/showcase.queries.test.ts`
Expected: FAIL — `getMyReservations` is not exported; `select.reservation` is undefined.

In `src/data/showcase.queries.ts`, in the `wishlistItem.findMany` `select` add after `catalogueVariant: { select: { colorHex: true } },`:

```ts
        // Read only to compute reserved / reservedByViewer; toShowcaseWishlist never outputs it.
        reservation: { select: { reserverId: true } },
```

and append:

```ts
export interface MyReservation {
  wishlistItemId: string;
  name: string;
  brand: string | null;
  ownerId: string;
  ownerName: string;
}

export async function getMyReservations(reserverId: string): Promise<MyReservation[]> {
  const rows = await prisma.giftReservation.findMany({
    where: { reserverId },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { wishlistItem: { select: { id: true, name: true, brand: true, user: { select: { id: true, name: true } } } } },
  });
  return rows.map((r) => ({
    wishlistItemId: r.wishlistItem.id,
    name: r.wishlistItem.name,
    brand: r.wishlistItem.brand,
    ownerId: r.wishlistItem.user.id,
    ownerName: displayName(r.wishlistItem.user.name),
  }));
}
```

Run: `npx vitest run src/data/showcase.queries.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 7: Reserve button and pages**

Create `src/app/(app)/showcase/_components/reserve-button.tsx`:

```tsx
"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cancelReservation, reserveWishlistItem } from "../reservation-actions";

export function ReserveButton({ itemId, reserved, reservedByViewer }: { itemId: string; reserved: boolean; reservedByViewer: boolean }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  if (reserved && !reservedByViewer) return null;

  function act() {
    startTransition(async () => {
      const res = reservedByViewer ? await cancelReservation(itemId) : await reserveWishlistItem(itemId);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(reservedByViewer ? "Reservation cancelled" : "Reserved. The owner will only see that it is reserved.");
      router.refresh();
    });
  }

  return (
    <Button type="button" size="sm" variant={reservedByViewer ? "ghost" : "outline"} onClick={act} disabled={isPending}>
      {reservedByViewer ? "Cancel reservation" : "Reserve as gift"}
    </Button>
  );
}
```

Replace `src/app/(app)/showcase/[userId]/page.tsx` with:

```tsx
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getShowcaseByUserId } from "@/data/showcase.queries";
import { ShowcaseView } from "@/components/showcase/showcase-view";
import { ReserveButton } from "../_components/reserve-button";

export const dynamic = "force-dynamic";

export default async function UserShowcasePage({ params }: { params: Promise<{ userId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { userId } = await params;

  const data = await getShowcaseByUserId(userId, session.user.id);
  if (!data) notFound();
  const isOwner = data.ownerId === session.user.id;

  return (
    <ShowcaseView
      data={data}
      wishlistAction={isOwner ? undefined : (item) => (
        <ReserveButton itemId={item.id} reserved={item.reserved} reservedByViewer={item.reservedByViewer} />
      )}
    />
  );
}
```

In `src/app/(app)/showcase/page.tsx`:
- Change the queries import to `import { getMyReservations, getShowcaseDirectory, getShowcaseSettings } from "@/data/showcase.queries";` and add `import { ReserveButton } from "./_components/reserve-button";`.
- Change the `Promise.all` to:

```tsx
  const [settings, directory, reservations] = await Promise.all([
    getShowcaseSettings(userId),
    getShowcaseDirectory(userId),
    getMyReservations(userId),
  ]);
```

- After the "Other showcases" `</Card>`, add:

```tsx
      {reservations.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Gifts you reserved</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {reservations.map((r) => (
              <div key={r.wishlistItemId} className="flex items-center gap-2 text-sm">
                <span className="flex-1 truncate">
                  {r.name}{r.brand ? ` · ${r.brand}` : ""} for{" "}
                  <Link href={`/showcase/${r.ownerId}`} className="underline">{r.ownerName}</Link>
                </span>
                <ReserveButton itemId={r.wishlistItemId} reserved reservedByViewer />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
```

- [ ] **Step 8: Verify, including a real-database check of the unique constraint**

Run: `npm test && npx tsc --noEmit && npm run lint && npm run build`
Expected: tests PASS (153 + 6 + 1 + 2 = 162); tsc clean; lint 9 pre-existing errors only; build succeeds.

Sandbox check (throwaway rows, removed at the end; uses the 2 existing sandbox users). Each `-c` runs as its own statement, so the expected failure of the third one does not stop the clean-up:

```bash
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -At \
  -c "INSERT INTO wishlist_items (id, \"userId\", name, \"updatedAt\") SELECT 'plan-r2-w', id, 'plan check', now() FROM \"User\" ORDER BY \"createdAt\" ASC LIMIT 1;" \
  -c "INSERT INTO gift_reservations (id, \"wishlistItemId\", \"reserverId\") SELECT 'plan-r2-g1', 'plan-r2-w', id FROM \"User\" ORDER BY \"createdAt\" DESC LIMIT 1;" \
  -c "INSERT INTO gift_reservations (id, \"wishlistItemId\", \"reserverId\") SELECT 'plan-r2-g2', 'plan-r2-w', id FROM \"User\" ORDER BY \"createdAt\" DESC LIMIT 1;" \
  -c "DELETE FROM wishlist_items WHERE id = 'plan-r2-w';" \
  -c "SELECT count(*) FROM gift_reservations WHERE id LIKE 'plan-r2-%';"
```

Expected: `INSERT 0 1`, `INSERT 0 1`, then `ERROR:  duplicate key value violates unique constraint "gift_reservations_wishlistItemId_key"`, `DELETE 1`, and a final count of `0` (the cascade removed the first reservation with its item).

If `tsconfig.tsbuildinfo` changed: `git checkout tsconfig.tsbuildinfo`.

- [ ] **Step 9: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261210123000_gift_reservations "src/app/(app)/showcase" \
  src/data/wishlist.queries.ts src/data/wishlist.queries.test.ts src/data/showcase.queries.ts src/data/showcase.queries.test.ts
git commit -m "feat(showcase): gift reservations, anonymous to the owner

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: OFD importer A — bounded fetch, validating parser, spool normaliser [sonnet]

Pure worker code: no database, no Prisma, no schema change. Task 10 wires it into the sync.

**Observed OFD shape (2026-12-10, version `2026.12.09`, index commit `a2e21185bdd177a8f3f99f11a749708b6b271eb2`):**
- `GET https://api.openfilamentdatabase.org/api/v1/index.json` (1.3 KB) → `{ version, generated_at, commit, license: "MIT", attribution: { text, guide, contribute, license_url, maintained_by }, stats, endpoints }`. `endpoints.all` is `"../json/all.json"`, which resolves to `/api/json/all.json` → **404**. The dump really lives at `https://api.openfilamentdatabase.org/json/all.json` (18.4 MB JSON, 3.7 MB gzip on the wire, `cache-control: max-age=600`).
- `all.json` → `{ version, generated_at, license, attribution, brands[187], materials[782], filaments[2284], variants[16263], sizes[25535], stores[87], purchase_links[8464] }`.
- Every row has a stable random `uuid` and a derived `id`; relations use `id` (`filaments.brand_id`, `variants.filament_id`, `sizes.variant_id`). All ids are lowercase UUIDs.
- `brands`: `name` (≤21 chars), `slug` (`123_3d`), `discontinued` on 6 rows. `filaments`: `name` (≤63), `slug`, `material` (`PLA` 983, `PETG` 330, `TPU` 207, `ABS` 168, `ASA` 127, `PA6` 80, …), `discontinued`. 31 `(brand_id, slug)` pairs are duplicated. `variants`: `name` (colour, ≤55), `color_hex` (`#rrggbb`, always present), `discontinued`.
- `sizes` (one row per spool SKU): `filament_weight` (25–12000 g), `diameter` (1.75 ×21359, 2.85 ×4176), `empty_spool_weight` (5123 rows, 0–1040 g), `spool_refill` (1910 rows), `gtin` (6397 rows, all 8–14 digits), `article_number` (4769 rows, one is 67 chars), `discontinued`, `moved_from` (642 rows, arrays of 1–2 old uuids, none of which still exist).
- Logos, stores and purchase links are not imported (logos excluded by the scope; no price data, R2-5).

**Files:**
- Create: `worker/src/catalogue/http.ts`, `worker/src/catalogue/http.test.ts`
- Create: `worker/src/catalogue/ofd/fixture.ts` (test fixture, shared by the OFD tests)
- Create: `worker/src/catalogue/ofd/schema.ts`, `worker/src/catalogue/ofd/schema.test.ts`
- Create: `worker/src/catalogue/ofd/fetch.ts`, `worker/src/catalogue/ofd/fetch.test.ts`
- Create: `worker/src/catalogue/ofd/normalise.ts`, `worker/src/catalogue/ofd/normalise.test.ts`

**Interfaces:**
- Consumes (existing): `slugify(s: string): string` from `worker/src/catalogue/normalise.ts`; `type FetchLike = (url: string, init?: RequestInit) => Promise<Response>` from `worker/src/catalogue/paintdex/fetch.ts`; `interface ExistingRecord { externalId: string; contentHash: string; missingSince: Date | null }` from `worker/src/catalogue/plan.ts`.
- Produces:
  - `getBoundedJson(fetchImpl: FetchLike, url: string, opts: { maxBytes: number; timeoutMs: number }): Promise<unknown>` and re-exported `type FetchLike` (`http.ts`).
  - `parseOfdDump(raw: unknown): OfdDump`; types `OfdBrand`, `OfdFilament`, `OfdVariant`, `OfdSize`, `OfdSpool { brand; filament; variant; size }`, `OfdParseError { id: string | null; message: string }`, `OfdDump { version: string; spools: OfdSpool[]; errors: OfdParseError[] }`; `OFD_LIMITS` (`ofd/schema.ts`).
  - `fetchOfdSnapshot(fetchImpl?: FetchLike): Promise<OfdSnapshot>`, `OfdSnapshot { ref: string; version: string; spools: OfdSpool[]; errors: OfdParseError[] }`, `OFD_INDEX_URL`, `OFD_DUMP_URL` (`ofd/fetch.ts`).
  - `normaliseOfdSpool(s: OfdSpool): NormalisedSpool`, `spoolLabel(weightG: number, diameterMm: number, refill: boolean): string`, `resolveMoves(incoming: NormalisedSpool[], existing: ExistingRecord[]): Rename[]`, `applyRenames(existing: ExistingRecord[], renames: Rename[]): ExistingRecord[]`, `interface Rename { from: string; to: string }`, `interface NormalisedSpool` (fields below) (`ofd/normalise.ts`).
  - Test fixture: `IDS`, `INDEX`, `size(over?)`, `ofdDump(over?)` (`ofd/fixture.ts`).

- [ ] **Step 1: Bounded JSON GET — failing tests**

Create `worker/src/catalogue/http.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { getBoundedJson, type FetchLike } from "./http.js";

const URL_ = "https://example.test/data.json";
const opts = { maxBytes: 16, timeoutMs: 1_000 };

describe("getBoundedJson", () => {
  it("sends no-redirect, a timeout and identifying headers, and parses JSON", async () => {
    let init: RequestInit | undefined;
    const f: FetchLike = async (_url, i) => {
      init = i;
      return new Response('{"a":1}', { status: 200 });
    };
    await expect(getBoundedJson(f, URL_, opts)).resolves.toEqual({ a: 1 });
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get("user-agent")).toBe("DragonsStash-catalogue-sync");
  });

  it("stops reading once the body passes maxBytes", async () => {
    const f: FetchLike = async () => new Response("x".repeat(17), { status: 200 });
    await expect(getBoundedJson(f, URL_, opts)).rejects.toThrow(`${URL_} → response larger than 16 bytes`);
  });

  it("reports HTTP errors with the url", async () => {
    const f: FetchLike = async () => new Response("down", { status: 503 });
    await expect(getBoundedJson(f, URL_, opts)).rejects.toThrow(`${URL_} → HTTP 503`);
  });

  it("reports invalid JSON with the url", async () => {
    const f: FetchLike = async () => new Response("{nope", { status: 200 });
    await expect(getBoundedJson(f, URL_, opts)).rejects.toThrow(`${URL_} → invalid JSON`);
  });

  it("wraps network failures with the url", async () => {
    const f: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(getBoundedJson(f, URL_, opts)).rejects.toThrow(`${URL_} → fetch failed`);
  });
});
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/http.test.ts`
Expected: FAIL — cannot resolve `./http.js`.

- [ ] **Step 2: Implement `http.ts`**

Create `worker/src/catalogue/http.ts`:

```ts
import type { FetchLike } from "./paintdex/fetch.js";

export type { FetchLike };

export interface BoundedGet {
  maxBytes: number;
  timeoutMs: number;
}

const HEADERS = { "User-Agent": "DragonsStash-catalogue-sync", Accept: "application/json" };

/**
 * GET one JSON document from an untrusted public source: no redirects, a hard
 * timeout covering headers and body, and a byte cap enforced while streaming
 * (the declared length is only an early hint). Errors name the URL but never
 * echo the response body.
 */
export async function getBoundedJson(fetchImpl: FetchLike, url: string, opts: BoundedGet): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(opts.timeoutMs), redirect: "error" });
  } catch (err) {
    throw new Error(`${url} → ${err instanceof Error ? err.message : "request failed"}`, { cause: err });
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`${url} → HTTP ${res.status}`);
  }
  const tooLarge = `${url} → response larger than ${opts.maxBytes} bytes`;
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > opts.maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new Error(tooLarge);
  }

  const chunks: Uint8Array[] = [];
  if (res.body) {
    const reader = res.body.getReader();
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > opts.maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(tooLarge);
        }
        chunks.push(value);
      }
    } catch (err) {
      if (err instanceof Error && err.message === tooLarge) throw err;
      throw new Error(`${url} → ${err instanceof Error ? err.message : "read failed"}`, { cause: err });
    }
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error(`${url} → invalid JSON`);
  }
}
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/http.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 3: Shared OFD test fixture**

Create `worker/src/catalogue/ofd/fixture.ts` (used only by tests; it mirrors the observed row shapes above):

```ts
/** Minimal valid OFD rows for tests. Every id is a lowercase UUID like the real data. */
export const IDS = {
  brand: "11111111-1111-4111-8111-111111111111",
  filament: "22222222-2222-4222-8222-222222222222",
  filamentUuid: "2a2a2a2a-2222-4222-8222-222222222222",
  variant: "33333333-3333-4333-8333-333333333333",
  size: "44444444-4444-4444-8444-444444444444",
} as const;

export const INDEX = { version: "2026.12.09", commit: "a2e21185bdd177a8f3f99f11a749708b6b271eb2", license: "MIT" };

export function size(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    uuid: IDS.size,
    id: "4a4a4a4a-4444-4444-8444-444444444444",
    variant_id: IDS.variant,
    filament_weight: 1000,
    diameter: 1.75,
    empty_spool_weight: 186,
    gtin: "8594173675193",
    article_number: "PRM-PLA-GB-1000",
    discontinued: false,
    ...over,
  };
}

export function ofdDump(
  over: { version?: unknown; brands?: unknown[]; filaments?: unknown[]; variants?: unknown[]; sizes?: unknown[] } = {},
) {
  return {
    version: over.version ?? INDEX.version,
    license: "MIT",
    brands: over.brands ?? [
      { uuid: "b1b1b1b1-1111-4111-8111-111111111111", id: IDS.brand, name: "Prusament", slug: "prusament", discontinued: false },
    ],
    filaments: over.filaments ?? [
      {
        uuid: IDS.filamentUuid,
        id: IDS.filament,
        brand_id: IDS.brand,
        name: "Prusament PLA",
        slug: "prusament_pla",
        material: "PLA",
        discontinued: false,
      },
    ],
    variants: over.variants ?? [
      { uuid: "c3c3c3c3-3333-4333-8333-333333333333", id: IDS.variant, filament_id: IDS.filament, name: "Galaxy Black", color_hex: "#3d3e3d", discontinued: false },
    ],
    sizes: over.sizes ?? [size()],
    stores: [],
    purchase_links: [],
  };
}
```

- [ ] **Step 4: Parser — failing tests**

Create `worker/src/catalogue/ofd/schema.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { parseOfdDump } from "./schema.js";
import { IDS, ofdDump, size } from "./fixture.js";

const OLD = "66666666-6666-4666-8666-666666666666";

describe("parseOfdDump", () => {
  it("joins each size to its variant, filament and brand", () => {
    const { version, spools, errors } = parseOfdDump(ofdDump());
    expect(version).toBe("2026.12.09");
    expect(errors).toEqual([]);
    expect(spools).toHaveLength(1);
    expect(spools[0].brand).toMatchObject({ name: "Prusament", slug: "prusament", discontinued: false });
    expect(spools[0].filament).toMatchObject({ name: "Prusament PLA", slug: "prusament-pla", material: "PLA", uuid: IDS.filamentUuid });
    expect(spools[0].variant).toMatchObject({ name: "Galaxy Black", colorHex: "#3D3E3D" });
    expect(spools[0].size).toEqual({
      uuid: IDS.size,
      variantId: IDS.variant,
      weightG: 1000,
      diameterMm: 1.75,
      emptySpoolWeightG: 186,
      refill: false,
      gtin: "8594173675193",
      articleNumber: "PRM-PLA-GB-1000",
      discontinued: false,
      movedFrom: [],
    });
  });

  it("skips a spool with an absurd weight and reports its uuid", () => {
    const { spools, errors } = parseOfdDump(ofdDump({ sizes: [size({ filament_weight: 1e9 })] }));
    expect(spools).toEqual([]);
    expect(errors).toEqual([{ id: IDS.size, message: "invalid filament_weight" }]);
  });

  it("nulls a non-numeric gtin, an over-long article number and an absurd spool weight instead of rejecting the spool", () => {
    const { spools, errors } = parseOfdDump(
      ofdDump({ sizes: [size({ gtin: "12-34", article_number: "A".repeat(67), empty_spool_weight: 1e7 })] }),
    );
    expect(errors).toEqual([]);
    expect(spools[0].size).toMatchObject({ gtin: null, articleNumber: null, emptySpoolWeightG: null });
  });

  it("reports a spool whose variant is missing", () => {
    const { spools, errors } = parseOfdDump(ofdDump({ variants: [] }));
    expect(spools).toEqual([]);
    expect(errors).toEqual([{ id: IDS.size, message: "missing or invalid parent row" }]);
  });

  it("keeps only well-formed moved_from ids and rejects an oversized list", () => {
    const ok = parseOfdDump(ofdDump({ sizes: [size({ moved_from: [OLD, "../etc", 42] })] }));
    expect(ok.spools[0].size.movedFrom).toEqual([OLD]);
    const tooMany = parseOfdDump(ofdDump({ sizes: [size({ moved_from: Array(9).fill(OLD) })] }));
    expect(tooMany.errors).toEqual([{ id: IDS.size, message: "invalid moved_from" }]);
  });

  it("reports a duplicate spool uuid instead of importing it twice", () => {
    const { spools, errors } = parseOfdDump(ofdDump({ sizes: [size(), size()] }));
    expect(spools).toHaveLength(1);
    expect(errors).toEqual([{ id: IDS.size, message: "duplicate uuid" }]);
  });

  it("never stringifies hostile values", () => {
    const hostile = {
      toString() {
        throw new Error("boom");
      },
      valueOf() {
        throw new Error("boom");
      },
    };
    const { errors } = parseOfdDump(ofdDump({ sizes: [size({ filament_weight: hostile, gtin: hostile, article_number: hostile })] }));
    expect(errors).toEqual([{ id: IDS.size, message: "invalid filament_weight" }]);
  });

  it("throws on a missing table, an oversized table, a missing version or a non-object dump", () => {
    expect(() => parseOfdDump({ ...ofdDump(), sizes: "nope" })).toThrow(/'sizes' is not an array/);
    expect(() => parseOfdDump(ofdDump({ sizes: new Array(150_001).fill(null) }))).toThrow(/limit is 150000/);
    expect(() => parseOfdDump(ofdDump({ version: 7 }))).toThrow(/no valid version/);
    expect(() => parseOfdDump(null)).toThrow(/not an object/);
  });
});
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/ofd/schema.test.ts`
Expected: FAIL — cannot resolve `./schema.js`.

- [ ] **Step 5: Implement the parser**

Create `worker/src/catalogue/ofd/schema.ts`:

```ts
import { slugify } from "../normalise.js";

/** Row caps per table: roughly 6–10x what OFD served on 2026-12-10. */
export const OFD_LIMITS = { brands: 2_000, filaments: 20_000, variants: 100_000, sizes: 150_000 } as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX_RE = /^#[0-9A-F]{6}$/;
const GTIN_RE = /^[0-9]{8,14}$/;
const VERSION_RE = /^[0-9A-Za-z.-]{1,32}$/;
const MAX_MOVED_FROM = 8;

export interface OfdBrand {
  id: string;
  name: string;
  /** slugify(name), ≤ 64 chars (catalogue_brands.slug). */
  slug: string;
  discontinued: boolean;
}

export interface OfdFilament {
  id: string;
  uuid: string;
  brandId: string;
  name: string;
  /** slugify(OFD slug). */
  slug: string;
  material: string;
  discontinued: boolean;
}

export interface OfdVariant {
  id: string;
  filamentId: string;
  name: string;
  colorHex: string | null;
  discontinued: boolean;
}

export interface OfdSize {
  uuid: string;
  variantId: string;
  weightG: number;
  diameterMm: number;
  emptySpoolWeightG: number | null;
  refill: boolean;
  gtin: string | null;
  articleNumber: string | null;
  discontinued: boolean;
  movedFrom: string[];
}

export interface OfdSpool {
  brand: OfdBrand;
  filament: OfdFilament;
  variant: OfdVariant;
  size: OfdSize;
}

export interface OfdParseError {
  id: string | null;
  message: string;
}

export interface OfdDump {
  version: string;
  spools: OfdSpool[];
  errors: OfdParseError[];
}

type Row = Record<string, unknown>;

function asRow(v: unknown): Row | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : null;
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 && t.length <= max ? t : null;
}

function uuid(v: unknown): string | null {
  return typeof v === "string" && UUID_RE.test(v) ? v : null;
}

function num(v: unknown, min: number, max: number): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;
}

function parseBrand(r: Row): OfdBrand | null {
  const id = uuid(r.id);
  const name = str(r.name, 128);
  if (!id || !name) return null;
  const slug = slugify(name);
  if (!slug || slug.length > 64) return null;
  return { id, name, slug, discontinued: r.discontinued === true };
}

function parseFilament(r: Row): OfdFilament | null {
  const id = uuid(r.id);
  const fUuid = uuid(r.uuid);
  const brandId = uuid(r.brand_id);
  const name = str(r.name, 128);
  const rawSlug = str(r.slug, 128);
  const material = str(r.material, 32);
  if (!id || !fUuid || !brandId || !name || !rawSlug || !material) return null;
  const slug = slugify(rawSlug);
  if (!slug) return null;
  return { id, uuid: fUuid, brandId, name, slug, material, discontinued: r.discontinued === true };
}

function parseVariant(r: Row): OfdVariant | null {
  const id = uuid(r.id);
  const filamentId = uuid(r.filament_id);
  const name = str(r.name, 160);
  if (!id || !filamentId || !name) return null;
  const hex = typeof r.color_hex === "string" ? r.color_hex.toUpperCase() : null;
  return { id, filamentId, name, colorHex: hex && HEX_RE.test(hex) ? hex : null, discontinued: r.discontinued === true };
}

function parseSize(r: Row): OfdSize | string {
  const id = uuid(r.uuid);
  if (!id) return "invalid uuid";
  const variantId = uuid(r.variant_id);
  if (!variantId) return "invalid variant_id";
  const weightG = num(r.filament_weight, 1, 100_000);
  if (weightG === null) return "invalid filament_weight";
  const diameterMm = num(r.diameter, 1, 5);
  if (diameterMm === null) return "invalid diameter";
  let movedFrom: string[] = [];
  if (r.moved_from !== undefined && r.moved_from !== null) {
    if (!Array.isArray(r.moved_from) || r.moved_from.length > MAX_MOVED_FROM) return "invalid moved_from";
    movedFrom = r.moved_from.filter((m): m is string => uuid(m) !== null);
  }
  return {
    uuid: id,
    variantId,
    weightG,
    diameterMm,
    emptySpoolWeightG: num(r.empty_spool_weight, 0, 5_000),
    refill: r.spool_refill === true,
    gtin: typeof r.gtin === "string" && GTIN_RE.test(r.gtin) ? r.gtin : null,
    articleNumber: str(r.article_number, 64),
    discontinued: r.discontinued === true,
    movedFrom,
  };
}

function table(root: Row, name: keyof typeof OFD_LIMITS): unknown[] {
  const rows = root[name];
  if (!Array.isArray(rows)) throw new Error(`OFD: '${name}' is not an array`);
  if (rows.length > OFD_LIMITS[name]) {
    throw new Error(`OFD: '${name}' has ${rows.length} rows; limit is ${OFD_LIMITS[name]}`);
  }
  return rows;
}

function byId<T extends { id: string }>(rows: unknown[], parse: (r: Row) => T | null): Map<string, T> {
  const out = new Map<string, T>();
  for (const raw of rows) {
    const r = asRow(raw);
    const parsed = r ? parse(r) : null;
    if (parsed && !out.has(parsed.id)) out.set(parsed.id, parsed);
  }
  return out;
}

/**
 * Validate OFD's `all.json` and join every size (one spool SKU) to its variant,
 * filament and brand. Structural problems (not an object, a table missing or
 * over its cap, no version) throw and fail the run. A bad or orphaned size is
 * skipped and reported in `errors` with its uuid when readable, so the sync
 * keeps (does not unlist) whatever we already hold for it.
 */
export function parseOfdDump(raw: unknown): OfdDump {
  const root = asRow(raw);
  if (!root) throw new Error("OFD: dump is not an object");
  const version = typeof root.version === "string" && VERSION_RE.test(root.version) ? root.version : null;
  if (!version) throw new Error("OFD: dump has no valid version");

  const brandRows = table(root, "brands");
  const filamentRows = table(root, "filaments");
  const variantRows = table(root, "variants");
  const sizeRows = table(root, "sizes");

  const brands = byId(brandRows, parseBrand);
  const filaments = byId(filamentRows, parseFilament);
  const variants = byId(variantRows, parseVariant);

  const spools: OfdSpool[] = [];
  const errors: OfdParseError[] = [];
  const seen = new Set<string>();
  for (const item of sizeRows) {
    const r = asRow(item);
    if (!r) {
      errors.push({ id: null, message: "record is not an object" });
      continue;
    }
    const size = parseSize(r);
    if (typeof size === "string") {
      errors.push({ id: uuid(r.uuid), message: size });
      continue;
    }
    if (seen.has(size.uuid)) {
      errors.push({ id: size.uuid, message: "duplicate uuid" });
      continue;
    }
    seen.add(size.uuid);
    const variant = variants.get(size.variantId);
    const filament = variant ? filaments.get(variant.filamentId) : undefined;
    const brand = filament ? brands.get(filament.brandId) : undefined;
    if (!variant || !filament || !brand) {
      errors.push({ id: size.uuid, message: "missing or invalid parent row" });
      continue;
    }
    spools.push({ brand, filament, variant, size });
  }
  return { version, spools, errors };
}
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/ofd/schema.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 6: Snapshot fetch — failing tests**

Create `worker/src/catalogue/ofd/fetch.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { fetchOfdSnapshot, OFD_INDEX_URL, OFD_DUMP_URL } from "./fetch.js";
import type { FetchLike } from "../http.js";
import { INDEX, ofdDump, size } from "./fixture.js";

function fakeFetch(routes: Record<string, unknown>, seen: RequestInit[] = []): FetchLike {
  return async (url, init) => {
    if (init) seen.push(init);
    const body = routes[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    if (typeof body === "string") return new Response(body, { status: 200 });
    return new Response(JSON.stringify(body), { status: 200 });
  };
}

const uuidN = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

describe("fetchOfdSnapshot", () => {
  it("returns validated spools pinned to the index commit, without following redirects", async () => {
    const seen: RequestInit[] = [];
    const snap = await fetchOfdSnapshot(fakeFetch({ [OFD_INDEX_URL]: INDEX, [OFD_DUMP_URL]: ofdDump() }, seen));
    expect(snap).toMatchObject({ ref: INDEX.commit, version: "2026.12.09", errors: [] });
    expect(snap.spools).toHaveLength(1);
    expect(seen).toHaveLength(2);
    for (const init of seen) {
      expect(init.redirect).toBe("error");
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("fails when the dump version differs from the index (dump changed between the two requests)", async () => {
    const routes = { [OFD_INDEX_URL]: { ...INDEX, version: "2026.12.10" }, [OFD_DUMP_URL]: ofdDump() };
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow(/does not match/);
  });

  it("rejects an index without a 40-character commit", async () => {
    const routes = { [OFD_INDEX_URL]: { ...INDEX, commit: "main" }, [OFD_DUMP_URL]: ofdDump() };
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow(/no valid commit/);
  });

  it("rejects an oversized index without parsing it", async () => {
    const routes = { [OFD_INDEX_URL]: "x".repeat(1024 * 1024 + 1) };
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow(/larger than 1048576 bytes/);
  });

  it("fails when more than 10% of spools are invalid", async () => {
    const sizes = [size(), size({ uuid: uuidN(1), filament_weight: -1 })];
    const routes = { [OFD_INDEX_URL]: INDEX, [OFD_DUMP_URL]: ofdDump({ sizes }) };
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow("OFD: 1 of 2 spools invalid; refusing");
  });

  it("fails when more than 2000 spools are invalid even under the 10% ratio", async () => {
    const sizes = [
      ...Array.from({ length: 30_000 }, (_, i) => size({ uuid: uuidN(i) })),
      ...Array.from({ length: 2_001 }, (_, i) => size({ uuid: uuidN(100_000 + i), diameter: 0 })),
    ];
    const routes = { [OFD_INDEX_URL]: INDEX, [OFD_DUMP_URL]: ofdDump({ sizes }) };
    // 2001 / 32001 = 6.3 % — only the absolute limit can trip.
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow("OFD: 2001 of 32001 spools invalid; refusing");
  });
});
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/ofd/fetch.test.ts`
Expected: FAIL — cannot resolve `./fetch.js`.

- [ ] **Step 7: Implement the snapshot fetch**

Create `worker/src/catalogue/ofd/fetch.ts`:

```ts
import { getBoundedJson, type FetchLike } from "../http.js";
import { parseOfdDump, type OfdParseError, type OfdSpool } from "./schema.js";

export const OFD_INDEX_URL = "https://api.openfilamentdatabase.org/api/v1/index.json";
/**
 * The index advertises `../json/all.json`, which resolves to /api/json/all.json
 * and 404s (checked 2026-12-10). The dump is served from the site root.
 */
export const OFD_DUMP_URL = "https://api.openfilamentdatabase.org/json/all.json";

const INDEX_MAX_BYTES = 1024 * 1024;
/** 18.4 MB on 2026-12-10. */
const DUMP_MAX_BYTES = 64 * 1024 * 1024;
const INDEX_TIMEOUT_MS = 30_000;
const DUMP_TIMEOUT_MS = 120_000;
const MAX_ERRORS = 2_000;
const MAX_ERROR_RATIO = 0.1;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const VERSION_RE = /^[0-9A-Za-z.-]{1,32}$/;

export interface OfdSnapshot {
  /** Upstream git commit from the index; stored as the sync run's upstreamRef. */
  ref: string;
  version: string;
  spools: OfdSpool[];
  errors: OfdParseError[];
}

/**
 * Download one consistent OFD snapshot: read the index (version + commit), then
 * the full dump, and refuse it unless its version equals the index version.
 * Any HTTP, size or structure failure aborts the whole snapshot, so a partial
 * download can never look like spools disappearing upstream.
 */
export async function fetchOfdSnapshot(fetchImpl: FetchLike = fetch): Promise<OfdSnapshot> {
  const rawIndex = await getBoundedJson(fetchImpl, OFD_INDEX_URL, { maxBytes: INDEX_MAX_BYTES, timeoutMs: INDEX_TIMEOUT_MS });
  const index = (typeof rawIndex === "object" && rawIndex !== null ? rawIndex : {}) as { version?: unknown; commit?: unknown };
  if (typeof index.version !== "string" || !VERSION_RE.test(index.version)) throw new Error("OFD: index has no valid version");
  if (typeof index.commit !== "string" || !COMMIT_RE.test(index.commit)) throw new Error("OFD: index has no valid commit");

  const dump = parseOfdDump(
    await getBoundedJson(fetchImpl, OFD_DUMP_URL, { maxBytes: DUMP_MAX_BYTES, timeoutMs: DUMP_TIMEOUT_MS }),
  );
  if (dump.version !== index.version) {
    throw new Error(`OFD: dump version ${dump.version} does not match index version ${index.version}`);
  }

  const total = dump.spools.length + dump.errors.length;
  if (dump.errors.length > MAX_ERRORS || dump.errors.length > total * MAX_ERROR_RATIO) {
    throw new Error(`OFD: ${dump.errors.length} of ${total} spools invalid; refusing`);
  }
  return { ref: index.commit, version: index.version, spools: dump.spools, errors: dump.errors };
}
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/ofd/fetch.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 8: Normaliser and moves — failing tests**

Create `worker/src/catalogue/ofd/normalise.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { applyRenames, normaliseOfdSpool, resolveMoves, spoolLabel } from "./normalise.js";
import { parseOfdDump } from "./schema.js";
import { IDS, ofdDump, size } from "./fixture.js";

const spoolOf = (over: Parameters<typeof ofdDump>[0] = {}) => parseOfdDump(ofdDump(over)).spools[0];
const OLD = "66666666-6666-4666-8666-666666666666";
const NEW = "77777777-7777-4777-8777-777777777777";

describe("normaliseOfdSpool", () => {
  it("maps a spool to one filament product variant", () => {
    expect(normaliseOfdSpool(spoolOf())).toMatchObject({
      externalId: IDS.size,
      movedFrom: [],
      brandName: "Prusament",
      brandSlug: "prusament",
      rangeName: "Prusament PLA",
      rangeSlug: "prusament-pla-2a2a2a2a",
      rangeDiscontinued: false,
      material: "PLA",
      name: "Galaxy Black",
      label: "1 kg · 1.75 mm",
      code: "PRM-PLA-GB-1000",
      gtin: "8594173675193",
      colorHex: "#3D3E3D",
      netWeightG: 1000,
      emptySpoolWeightG: 186,
      diameterMm: 1.75,
      discontinued: false,
    });
  });

  it("labels small, large, refill and 2.85 mm spools", () => {
    expect(spoolLabel(750, 2.85, true)).toBe("750 g · 2.85 mm · refill");
    expect(spoolLabel(2500, 1.75, false)).toBe("2.5 kg · 1.75 mm");
  });

  it("is discontinued when the brand, filament, colour or spool is", () => {
    const brand = { ...(ofdDump().brands[0] as Record<string, unknown>), discontinued: true };
    expect(normaliseOfdSpool(spoolOf({ brands: [brand] }))).toMatchObject({ discontinued: true, rangeDiscontinued: true });
    expect(normaliseOfdSpool(spoolOf({ sizes: [size({ discontinued: true })] }))).toMatchObject({
      discontinued: true,
      rangeDiscontinued: false,
    });
  });

  it("hashes content but not moved_from", () => {
    const a = normaliseOfdSpool(spoolOf());
    const moved = normaliseOfdSpool(spoolOf({ sizes: [size({ moved_from: [OLD] })] }));
    const heavier = normaliseOfdSpool(spoolOf({ sizes: [size({ filament_weight: 2000 })] }));
    expect(moved.movedFrom).toEqual([OLD]);
    expect(moved.contentHash).toBe(a.contentHash);
    expect(heavier.contentHash).not.toBe(a.contentHash);
  });

  it("keeps range slugs within 96 characters and unique per filament", () => {
    const filament = { ...(ofdDump().filaments[0] as Record<string, unknown>), slug: "x".repeat(120) };
    const n = normaliseOfdSpool(spoolOf({ filaments: [filament] }));
    expect(n.rangeSlug).toHaveLength(96);
    expect(n.rangeSlug.endsWith("-2a2a2a2a")).toBe(true);
  });
});

describe("resolveMoves", () => {
  const held = (id: string) => ({ externalId: id, contentHash: "h", missingSince: null });

  it("renames a held record whose uuid moved to a new spool", () => {
    const incoming = [normaliseOfdSpool(spoolOf({ sizes: [size({ uuid: NEW, moved_from: [OLD] })] }))];
    expect(resolveMoves(incoming, [held(OLD)])).toEqual([{ from: OLD, to: NEW }]);
  });

  it("does not rename when the new uuid is already held or the old one is still upstream", () => {
    const incoming = [normaliseOfdSpool(spoolOf({ sizes: [size({ uuid: NEW, moved_from: [OLD] })] }))];
    expect(resolveMoves(incoming, [held(OLD), held(NEW)])).toEqual([]);
    const both = parseOfdDump(ofdDump({ sizes: [size({ uuid: NEW, moved_from: [OLD] }), size({ uuid: OLD })] })).spools.map(
      normaliseOfdSpool,
    );
    expect(resolveMoves(both, [held(OLD)])).toEqual([]);
  });

  it("applyRenames rewrites only the renamed ids", () => {
    const out = applyRenames([held(OLD), held("other")], [{ from: OLD, to: NEW }]);
    expect(out.map((e) => e.externalId)).toEqual([NEW, "other"]);
  });
});
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/ofd/normalise.test.ts`
Expected: FAIL — cannot resolve `./normalise.js`.

- [ ] **Step 9: Implement the normaliser**

Create `worker/src/catalogue/ofd/normalise.ts`:

```ts
import { createHash } from "node:crypto";
import type { ExistingRecord } from "../plan.js";
import type { OfdSpool } from "./schema.js";

/** 87 + "-" + 8 uuid chars = 96 = product_ranges.slug width. */
const RANGE_SLUG_STEM = 87;

/** One OFD spool SKU, shaped for one CatalogueProduct (kind FILAMENT) with one ProductVariant. */
export interface NormalisedSpool {
  /** OFD size uuid. */
  externalId: string;
  /** Older uuids of this spool; not part of the content hash. */
  movedFrom: string[];
  brandName: string;
  brandSlug: string;
  /** Range = OFD filament line, e.g. "Prusament PLA". */
  rangeName: string;
  /** OFD reuses filament slugs within a brand (31 pairs), so the filament uuid prefix keeps ranges apart. */
  rangeSlug: string;
  rangeDiscontinued: boolean;
  material: string;
  /** Colour name, e.g. "Galaxy Black". */
  name: string;
  /** e.g. "1 kg · 1.75 mm" or "750 g · 2.85 mm · refill". */
  label: string;
  code: string | null;
  gtin: string | null;
  colorHex: string | null;
  netWeightG: number;
  emptySpoolWeightG: number | null;
  diameterMm: number;
  discontinued: boolean;
  contentHash: string;
}

export interface Rename {
  from: string;
  to: string;
}

export function spoolLabel(weightG: number, diameterMm: number, refill: boolean): string {
  const weight = weightG >= 1000 ? `${Number((weightG / 1000).toFixed(3))} kg` : `${weightG} g`;
  return `${weight} · ${diameterMm} mm${refill ? " · refill" : ""}`;
}

export function normaliseOfdSpool(s: OfdSpool): NormalisedSpool {
  const rangeDiscontinued = s.filament.discontinued || s.brand.discontinued;
  const base = {
    externalId: s.size.uuid,
    brandName: s.brand.name,
    brandSlug: s.brand.slug,
    rangeName: s.filament.name,
    rangeSlug: `${s.filament.slug.slice(0, RANGE_SLUG_STEM).replace(/-+$/, "")}-${s.filament.uuid.slice(0, 8)}`,
    rangeDiscontinued,
    material: s.filament.material,
    name: s.variant.name,
    label: spoolLabel(s.size.weightG, s.size.diameterMm, s.size.refill),
    code: s.size.articleNumber,
    gtin: s.size.gtin,
    colorHex: s.variant.colorHex,
    netWeightG: s.size.weightG,
    emptySpoolWeightG: s.size.emptySpoolWeightG,
    diameterMm: s.size.diameterMm,
    discontinued: rangeDiscontinued || s.variant.discontinued || s.size.discontinued,
  };
  const contentHash = createHash("sha256").update(JSON.stringify(base)).digest("hex");
  return { ...base, movedFrom: s.size.movedFrom, contentHash };
}

/**
 * OFD keeps a spool's previous uuids in `moved_from`. When we hold a record under
 * an old uuid that is gone upstream and the new uuid is not held yet, rename the
 * record instead of unlisting it and creating a new variant, so user filaments
 * linked to that variant stay linked. Each old uuid is claimed at most once.
 */
export function resolveMoves(incoming: NormalisedSpool[], existing: ExistingRecord[]): Rename[] {
  const held = new Set(existing.map((e) => e.externalId));
  const upstream = new Set(incoming.map((s) => s.externalId));
  const claimed = new Set<string>();
  const renames: Rename[] = [];
  for (const s of incoming) {
    if (held.has(s.externalId)) continue;
    const from = s.movedFrom.find((id) => held.has(id) && !upstream.has(id) && !claimed.has(id));
    if (!from) continue;
    claimed.add(from);
    renames.push({ from, to: s.externalId });
  }
  return renames;
}

export function applyRenames(existing: ExistingRecord[], renames: Rename[]): ExistingRecord[] {
  const to = new Map(renames.map((r) => [r.from, r.to]));
  return existing.map((e) => {
    const renamed = to.get(e.externalId);
    return renamed ? { ...e, externalId: renamed } : e;
  });
}
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/ofd/normalise.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 10: Verify**

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run && npx tsc --noEmit`
Expected: `Tests  240 passed (240)` (213 + 5 + 8 + 6 + 8); tsc clean.

- [ ] **Step 11: Commit**

```bash
git add worker/src/catalogue/http.ts worker/src/catalogue/http.test.ts worker/src/catalogue/ofd
git commit -m "feat(worker): bounded Open Filament Database snapshot parser

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: OFD importer B — schema columns, filament apply, generic source sync, triggers, sandbox sync [sonnet]

**Files:**
- Modify: `prisma/schema.prisma` (models `CatalogueProduct`, `ProductVariant`)
- Create: `prisma/migrations/20261210124000_ofd_variant_fields/migration.sql`
- Create: `worker/src/catalogue/ofd/apply.ts`, `worker/src/catalogue/ofd/apply.test.ts`
- Modify: `worker/src/catalogue/run.ts`, `worker/src/catalogue/run.test.ts`
- Modify: `worker/src/catalogue/payload.ts`, `worker/src/catalogue/payload.test.ts`
- Modify: `worker/src/catalogue/schedule.ts`
- Modify: `worker/src/catalogue/cli.ts`
- Modify: `worker/src/fetch-listener.ts` (import line 6, `handleCatalogueSync`)

**Interfaces:**
- Consumes (Task 9): `fetchOfdSnapshot`, `OfdSnapshot`, `normaliseOfdSpool`, `NormalisedSpool`, `resolveMoves`, `applyRenames`, `Rename`, fixture `INDEX`, `ofdDump`, `size`. Existing: `planImport`, `ImportPlan<T>`, `ExistingRecord` (`plan.ts`); `ApplyCounts`, `applyPaintImport` (`apply.ts`); `tryAcquireLock(key)`, `releaseLock(key)` (`db/locks.ts`); `db` (`db/client.ts`).
- Produces:
  - Columns `catalogue_products.material VARCHAR(32)`, `product_variants."diameterMm" DOUBLE PRECISION`, `product_variants."emptySpoolWeightG" DOUBLE PRECISION` (Prisma: `CatalogueProduct.material String?`, `ProductVariant.diameterMm Float?`, `ProductVariant.emptySpoolWeightG Float?`). Task 11 reads them.
  - `applyFilamentImport(tx: Prisma.TransactionClient, args: { sourceId: string; plan: ImportPlan<NormalisedSpool>; renames: Rename[]; now: Date }): Promise<ApplyCounts>`.
  - `runSourceSync(def: SyncDefinition, opts: { trigger: SyncTrigger; dryRun: boolean }): Promise<SyncResult>`, `runOfdSync(opts, deps?: { fetchSnapshot?: () => Promise<OfdSnapshot> }): Promise<SyncResult>`, `runCatalogueSync(sourceKey: CatalogueSourceKey, opts): Promise<SyncResult>`, `OFD_SOURCE` (key `"ofd"`). `runPaintdexSync` keeps its signature.
  - `CATALOGUE_SOURCE_KEYS = ["paintdex", "ofd"] as const`, `type CatalogueSourceKey`, `CatalogueSyncRequest = { sourceKey: CatalogueSourceKey; dryRun: boolean }` (`payload.ts`). The app (Task 11) sends `pg_notify('catalogue_sync', '{"sourceKey":"ofd","dryRun":…}')`.
  - Advisory lock key per source: `catalogue:paintdex`, `catalogue:ofd`.

- [ ] **Step 1: Schema**

In `prisma/schema.prisma`, model `CatalogueProduct`, add after `metallic  Boolean         @default(false)`:

```prisma
  /// Filament material from the source (PLA, PETG, PA12, …). Null for paints.
  material  String?         @db.VarChar(32)
```

In model `ProductVariant`, add after `netWeightG Float?`:

```prisma
  diameterMm        Float?
  emptySpoolWeightG Float?
```

- [ ] **Step 2: Migration**

Create `prisma/migrations/20261210124000_ofd_variant_fields/migration.sql`:

```sql
-- AlterTable
ALTER TABLE "catalogue_products" ADD COLUMN     "material" VARCHAR(32);

-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "diameterMm" DOUBLE PRECISION,
ADD COLUMN     "emptySpoolWeightG" DOUBLE PRECISION;
```

Run the **Migration procedure** from the "Sandbox database" section.
Expected: `migrate deploy` applies `20261210124000_ofd_variant_fields`; `migrate diff` prints only the two `packages` lines; both `prisma generate` runs succeed.

- [ ] **Step 3: Filament apply — failing tests**

Create `worker/src/catalogue/ofd/apply.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { applyFilamentImport } from "./apply.js";
import { normaliseOfdSpool, type NormalisedSpool } from "./normalise.js";
import { parseOfdDump } from "./schema.js";
import { ofdDump } from "./fixture.js";
import type { ImportPlan } from "../plan.js";

const spool = normaliseOfdSpool(parseOfdDump(ofdDump()).spools[0]);
const now = new Date("2026-12-10T12:00:00Z");
const OLD = "66666666-6666-4666-8666-666666666666";
const emptyPlan: ImportPlan<NormalisedSpool> = { create: [], update: [], unchanged: [], missing: [] };

/** Only the methods the importer may call. There is deliberately no delete method. */
function txMock() {
  return {
    catalogueBrand: { upsert: vi.fn(async (_args: unknown) => ({ id: "brand-1" })) },
    productRange: { upsert: vi.fn(async (_args: unknown) => ({ id: "range-1" })) },
    catalogueProduct: {
      create: vi.fn(async (_args: unknown) => ({ id: "prod-1", variants: [{ id: "var-1" }] })),
      update: vi.fn(async (_args: unknown) => ({})),
      updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
    },
    productVariant: {
      update: vi.fn(async (_args: unknown) => ({})),
      updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
    },
    sourceRecord: {
      create: vi.fn(async (_args: unknown) => ({})),
      update: vi.fn(async (_args: unknown) => ({ variantId: "var-1", variant: { productId: "prod-1" } })),
      updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
      findMany: vi.fn(async (_args: unknown): Promise<Array<{ variantId: string; variant: { productId: string } }>> => []),
    },
  };
}
const asTx = (tx: ReturnType<typeof txMock>) => tx as unknown as Prisma.TransactionClient;

describe("applyFilamentImport", () => {
  it("creates a FILAMENT product with spool data, never a price, and leaves a shared brand's name alone", async () => {
    const tx = txMock();
    const counts = await applyFilamentImport(asTx(tx), { sourceId: "src-ofd", plan: { ...emptyPlan, create: [spool] }, renames: [], now });
    expect(counts).toEqual({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
    expect(tx.catalogueBrand.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: "prusament" }, update: {} }));
    expect(tx.productRange.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { brandId_kind_slug: { brandId: "brand-1", kind: "FILAMENT", slug: "prusament-pla-2a2a2a2a" } },
        update: { name: "Prusament PLA", line: "PLA", format: null, discontinued: false },
      }),
    );
    const data = (tx.catalogueProduct.create.mock.calls[0][0] as { data: Record<string, unknown> & { variants: { create: Record<string, unknown> } } }).data;
    expect(data).toMatchObject({ kind: "FILAMENT", name: "Galaxy Black", material: "PLA", rangeId: "range-1", brandId: "brand-1" });
    expect(data.variants.create).toEqual({
      label: "1 kg · 1.75 mm",
      code: "PRM-PLA-GB-1000",
      gtin: "8594173675193",
      colorHex: "#3D3E3D",
      netWeightG: 1000,
      emptySpoolWeightG: 186,
      diameterMm: 1.75,
      status: "ACTIVE",
    });
    expect(JSON.stringify(tx.catalogueProduct.create.mock.calls)).not.toMatch(/price|cost/i);
    expect(tx.sourceRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ sourceId: "src-ofd", externalId: spool.externalId, variantId: "var-1", lastSeenAt: now }),
    });
  });

  it("renames moved records before updating them", async () => {
    const tx = txMock();
    await applyFilamentImport(asTx(tx), {
      sourceId: "src-ofd",
      plan: { ...emptyPlan, update: [spool] },
      renames: [{ from: OLD, to: spool.externalId }],
      now,
    });
    const [rename, update] = tx.sourceRecord.update.mock.calls.map((c) => c[0]);
    expect(rename).toEqual({
      where: { sourceId_externalId: { sourceId: "src-ofd", externalId: OLD } },
      data: { externalId: spool.externalId },
    });
    expect(update).toMatchObject({ where: { sourceId_externalId: { sourceId: "src-ofd", externalId: spool.externalId } } });
    expect(tx.productVariant.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "var-1" }, data: expect.objectContaining({ netWeightG: 1000, status: "ACTIVE" }) }),
    );
  });

  it("splits large id lists into chunks of at most 5000", async () => {
    const tx = txMock();
    const unchanged = Array.from({ length: 12_001 }, (_, i) => `u-${i}`);
    await applyFilamentImport(asTx(tx), { sourceId: "src-ofd", plan: { ...emptyPlan, unchanged }, renames: [], now });
    const sizes = tx.sourceRecord.updateMany.mock.calls.map(
      (c) => (c[0] as { where: { externalId: { in: string[] } } }).where.externalId.in.length,
    );
    expect(sizes).toEqual([5000, 5000, 2001]);
  });

  it("marks missing spools UNLISTED and deletes nothing", async () => {
    const tx = txMock();
    tx.sourceRecord.findMany.mockResolvedValueOnce([{ variantId: "var-9", variant: { productId: "prod-9" } }]);
    const counts = await applyFilamentImport(asTx(tx), { sourceId: "src-ofd", plan: { ...emptyPlan, missing: ["gone"] }, renames: [], now });
    expect(counts.unlisted).toBe(1);
    expect(tx.sourceRecord.updateMany).toHaveBeenCalledWith({ where: { sourceId: "src-ofd", externalId: { in: ["gone"] } }, data: { missingSince: now } });
    expect(tx.productVariant.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["var-9"] } }, data: { status: "UNLISTED" } });
    expect(tx.catalogueProduct.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["prod-9"] } }, data: { status: "UNLISTED" } });
  });
});
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/ofd/apply.test.ts`
Expected: FAIL — cannot resolve `./apply.js`.

- [ ] **Step 4: Implement the filament apply**

Create `worker/src/catalogue/ofd/apply.ts`:

```ts
import type { Prisma } from "@prisma/client";
import type { ApplyCounts } from "../apply.js";
import type { ImportPlan } from "../plan.js";
import type { NormalisedSpool, Rename } from "./normalise.js";

/** Keeps every `IN (…)` list far below PostgreSQL's 65535 bind-parameter limit. */
const CHUNK = 5_000;

function chunk<T>(xs: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
}

function statusOf(s: NormalisedSpool) {
  return s.discontinued ? ("DISCONTINUED" as const) : ("ACTIVE" as const);
}

function variantData(s: NormalisedSpool) {
  return {
    label: s.label,
    code: s.code,
    gtin: s.gtin,
    colorHex: s.colorHex,
    netWeightG: s.netWeightG,
    emptySpoolWeightG: s.emptySpoolWeightG,
    diameterMm: s.diameterMm,
    status: statusOf(s),
  };
}

async function ensureBrandsAndRanges(tx: Prisma.TransactionClient, spools: NormalisedSpool[]) {
  const brandIds = new Map<string, string>();
  for (const s of spools) {
    if (brandIds.has(s.brandSlug)) continue;
    // update: {} — a brand another source already created keeps the name that source gave it.
    const b = await tx.catalogueBrand.upsert({
      where: { slug: s.brandSlug },
      create: { slug: s.brandSlug, name: s.brandName },
      update: {},
      select: { id: true },
    });
    brandIds.set(s.brandSlug, b.id);
  }

  const rangeIds = new Map<string, string>();
  for (const s of spools) {
    const key = `${s.brandSlug}|${s.rangeSlug}`;
    if (rangeIds.has(key)) continue;
    const brandId = brandIds.get(s.brandSlug)!;
    const data = { name: s.rangeName, line: s.material, format: null, discontinued: s.rangeDiscontinued };
    const r = await tx.productRange.upsert({
      where: { brandId_kind_slug: { brandId, kind: "FILAMENT", slug: s.rangeSlug } },
      create: { brandId, kind: "FILAMENT", slug: s.rangeSlug, ...data },
      update: data,
      select: { id: true },
    });
    rangeIds.set(key, r.id);
  }
  return { brandIds, rangeIds };
}

/**
 * Apply a planned OFD import inside one transaction. Writes catalogue tables
 * only — never inventory, wishlist or price data — and deletes nothing:
 * spools missing upstream become UNLISTED. Moved spools are renamed first so
 * the plan's updates find their records under the new uuid.
 */
export async function applyFilamentImport(
  tx: Prisma.TransactionClient,
  args: { sourceId: string; plan: ImportPlan<NormalisedSpool>; renames: Rename[]; now: Date },
): Promise<ApplyCounts> {
  const { sourceId, plan, renames, now } = args;

  for (const r of renames) {
    await tx.sourceRecord.update({
      where: { sourceId_externalId: { sourceId, externalId: r.from } },
      data: { externalId: r.to },
    });
  }

  const { brandIds, rangeIds } = await ensureBrandsAndRanges(tx, [...plan.create, ...plan.update]);
  const productData = (s: NormalisedSpool) => ({
    brandId: brandIds.get(s.brandSlug)!,
    rangeId: rangeIds.get(`${s.brandSlug}|${s.rangeSlug}`) ?? null,
    name: s.name,
    status: statusOf(s),
    material: s.material,
  });

  for (const s of plan.create) {
    const product = await tx.catalogueProduct.create({
      data: { kind: "FILAMENT", ...productData(s), variants: { create: variantData(s) } },
      include: { variants: { select: { id: true } } },
    });
    await tx.sourceRecord.create({
      data: {
        sourceId,
        externalId: s.externalId,
        variantId: product.variants[0].id,
        contentHash: s.contentHash,
        payload: s as unknown as Prisma.InputJsonValue,
        lastSeenAt: now,
      },
    });
  }

  for (const s of plan.update) {
    const record = await tx.sourceRecord.update({
      where: { sourceId_externalId: { sourceId, externalId: s.externalId } },
      data: { contentHash: s.contentHash, payload: s as unknown as Prisma.InputJsonValue, lastSeenAt: now, missingSince: null },
      select: { variantId: true, variant: { select: { productId: true } } },
    });
    await tx.productVariant.update({ where: { id: record.variantId }, data: variantData(s) });
    await tx.catalogueProduct.update({ where: { id: record.variant.productId }, data: productData(s) });
  }

  for (const ids of chunk(plan.unchanged)) {
    await tx.sourceRecord.updateMany({ where: { sourceId, externalId: { in: ids } }, data: { lastSeenAt: now } });
  }

  for (const ids of chunk(plan.missing)) {
    const records = await tx.sourceRecord.findMany({
      where: { sourceId, externalId: { in: ids } },
      select: { variantId: true, variant: { select: { productId: true } } },
    });
    await tx.sourceRecord.updateMany({ where: { sourceId, externalId: { in: ids } }, data: { missingSince: now } });
    await tx.productVariant.updateMany({ where: { id: { in: records.map((r) => r.variantId) } }, data: { status: "UNLISTED" } });
    await tx.catalogueProduct.updateMany({
      where: { id: { in: records.map((r) => r.variant.productId) } },
      data: { status: "UNLISTED" },
    });
  }

  return { created: plan.create.length, updated: plan.update.length, unchanged: plan.unchanged.length, unlisted: plan.missing.length };
}
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/ofd/apply.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Payload accepts `ofd` (test first)**

Append inside `describe("parseCatalogueSyncPayload", …)` in `worker/src/catalogue/payload.test.ts`:

```ts
  it("accepts an ofd request", () => {
    expect(parseCatalogueSyncPayload('{"sourceKey":"ofd","dryRun":true}')).toEqual({ ok: true, request: { sourceKey: "ofd", dryRun: true } });
  });
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/payload.test.ts`
Expected: FAIL — `{ ok: false, error: "unknown source ofd" }`.

Replace the whole of `worker/src/catalogue/payload.ts` with:

```ts
export const CATALOGUE_SOURCE_KEYS = ["paintdex", "ofd"] as const;
export type CatalogueSourceKey = (typeof CATALOGUE_SOURCE_KEYS)[number];
export type CatalogueSyncRequest = { sourceKey: CatalogueSourceKey; dryRun: boolean };

export function isCatalogueSourceKey(v: unknown): v is CatalogueSourceKey {
  return typeof v === "string" && (CATALOGUE_SOURCE_KEYS as readonly string[]).includes(v);
}

export function parseCatalogueSyncPayload(
  payload: string,
): { ok: true; request: CatalogueSyncRequest } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return { ok: false, error: "payload is not JSON" };
  }
  const r = raw as { sourceKey?: unknown; dryRun?: unknown } | null;
  const key = r?.sourceKey;
  if (!isCatalogueSourceKey(key)) {
    return { ok: false, error: `unknown source ${typeof key === "string" ? key.slice(0, 32) : typeof key}` };
  }
  return { ok: true, request: { sourceKey: key, dryRun: r?.dryRun === true } };
}
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/payload.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 6: Runner tests for OFD (failing)**

In `worker/src/catalogue/run.test.ts`:

Replace the line `import { runPaintdexSync, markStaleCatalogueRunsFailed } from "./run.js";` with:

```ts
import { runPaintdexSync, runOfdSync, markStaleCatalogueRunsFailed } from "./run.js";
import { normaliseOfdSpool } from "./ofd/normalise.js";
import { parseOfdDump } from "./ofd/schema.js";
import { INDEX, ofdDump, size } from "./ofd/fixture.js";
```

Append at the end of the file:

```ts
const OLD = "66666666-6666-4666-8666-666666666666";
const NEW = "77777777-7777-4777-8777-777777777777";
function ofdSnapshot(sizes: Record<string, unknown>[] = [size()]) {
  const parsed = parseOfdDump(ofdDump({ sizes }));
  return { ref: INDEX.commit, version: parsed.version, spools: parsed.spools, errors: parsed.errors };
}

describe("runOfdSync", () => {
  it("dry run takes the OFD lock and counts new spools without writing", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const res = await runOfdSync({ trigger: "manual", dryRun: true }, { fetchSnapshot: async () => ofdSnapshot() });
    expect(res.status).toBe("SUCCEEDED");
    expect(tryAcquireLock).toHaveBeenCalledWith("catalogue:ofd");
    expect(db.catalogueSource.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: "ofd" } }));
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "SUCCEEDED", created: 1, upstreamRef: INDEX.commit }) }),
    );
    expect(releaseLock).toHaveBeenCalledWith("catalogue:ofd");
  });

  it("treats a moved spool as the same record, not unlisted plus new", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const snap = ofdSnapshot([size({ uuid: NEW, moved_from: [OLD] })]);
    const contentHash = normaliseOfdSpool(snap.spools[0]).contentHash;
    db.sourceRecord.findMany.mockResolvedValue([{ externalId: OLD, contentHash, missingSince: null }]);
    await runOfdSync({ trigger: "manual", dryRun: true }, { fetchSnapshot: async () => snap });
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ created: 0, unchanged: 1, unlisted: 0 }) }),
    );
  });

  it("applies a real run in one long transaction", async () => {
    tryAcquireLock.mockResolvedValue(true);
    db.$transaction.mockResolvedValue({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
    const res = await runOfdSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => ofdSnapshot() });
    expect(res.status).toBe("SUCCEEDED");
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ timeout: 900_000 }));
  });
});
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/run.test.ts`
Expected: FAIL — `runOfdSync` is not exported.

- [ ] **Step 7: Generalise the runner**

Replace the whole of `worker/src/catalogue/run.ts` with:

```ts
import type { Prisma } from "@prisma/client";
import { db } from "../db/client.js";
import { tryAcquireLock, releaseLock } from "../db/locks.js";
import { childLogger } from "../util/logger.js";
import { fetchPaintdexSnapshot, type PaintdexSnapshot } from "./paintdex/fetch.js";
import { normalisePaintdexPaint } from "./normalise.js";
import { planImport, type ImportPlan } from "./plan.js";
import { applyPaintImport, type ApplyCounts } from "./apply.js";
import { fetchOfdSnapshot, type OfdSnapshot } from "./ofd/fetch.js";
import { applyRenames, normaliseOfdSpool, resolveMoves } from "./ofd/normalise.js";
import { applyFilamentImport } from "./ofd/apply.js";
import type { CatalogueSourceKey } from "./payload.js";

const log = childLogger("catalogue");

export const PAINTDEX_SOURCE = {
  key: "paintdex",
  name: "Paintdex",
  homepage: "https://github.com/s10-steve/paintdex",
  license: "MIT",
  attribution:
    "Paint data from Paintdex (MIT), originally imported from Arcturus5404/miniature-paints (MIT, © 2022 Rick Fleuren / the Miniature Painter Pro team). Brand and product names are trademarks of their owners.",
} as const;

export const OFD_SOURCE = {
  key: "ofd",
  name: "Open Filament Database",
  homepage: "https://openfilamentdatabase.org",
  license: "MIT",
  attribution:
    "Filament data from the Open Filament Database (https://openfilamentdatabase.org), MIT licence, maintained by SimplyPrint. Missing or wrong filament? Add it at https://openfilamentdatabase.org. Brand logos are not imported. Brand and product names are trademarks of their owners.",
} as const;

export type SyncTrigger = "schedule" | "manual";

export interface SyncResult {
  status: "SUCCEEDED" | "FAILED" | "SKIPPED";
  runId?: string;
  error?: string;
}

export interface SourceInfo {
  key: string;
  name: string;
  homepage: string;
  license: string;
  attribution: string;
}

/** Everything a source needs to do once its snapshot is downloaded and planned. */
export interface PreparedSync {
  ref: string;
  skipped: number;
  /** Counts the plan implies; recorded as-is on a dry run. */
  counts: ApplyCounts;
  apply: (tx: Prisma.TransactionClient, now: Date) => Promise<ApplyCounts>;
}

export interface SyncDefinition {
  source: SourceInfo;
  /** Name used in log lines, e.g. "Paintdex". */
  label: string;
  /** Interactive transaction timeout for the apply step. */
  timeoutMs: number;
  prepare: (sourceId: string) => Promise<PreparedSync>;
}

function countsOf<T>(plan: ImportPlan<T>): ApplyCounts {
  return { created: plan.create.length, updated: plan.update.length, unchanged: plan.unchanged.length, unlisted: plan.missing.length };
}

/**
 * Shared sync shell: one advisory lock per source, a CatalogueSyncRun row,
 * dry-run support and failure bookkeeping. The source's `prepare` downloads,
 * validates and plans; `apply` runs inside one transaction.
 */
export async function runSourceSync(def: SyncDefinition, opts: { trigger: SyncTrigger; dryRun: boolean }): Promise<SyncResult> {
  const lockKey = `catalogue:${def.source.key}`;
  if (!(await tryAcquireLock(lockKey))) {
    log.info({ trigger: opts.trigger }, `${def.label} sync already running — skipping`);
    return { status: "SKIPPED" };
  }

  let runId: string | undefined;
  try {
    const { key, ...sourceData } = def.source;
    const source = await db.catalogueSource.upsert({ where: { key }, create: { key, ...sourceData }, update: sourceData });
    const run = await db.catalogueSyncRun.create({ data: { sourceId: source.id, trigger: opts.trigger, dryRun: opts.dryRun } });
    runId = run.id;

    const prepared = await def.prepare(source.id);
    let counts = prepared.counts;
    if (!opts.dryRun) {
      const now = new Date();
      counts = await db.$transaction((tx) => prepared.apply(tx, now), { timeout: def.timeoutMs, maxWait: 30_000 });
    }

    await db.catalogueSyncRun.update({
      where: { id: run.id },
      data: { status: "SUCCEEDED", finishedAt: new Date(), upstreamRef: prepared.ref, skipped: prepared.skipped, ...counts },
    });
    log.info({ ...counts, skipped: prepared.skipped, ref: prepared.ref, dryRun: opts.dryRun }, `${def.label} sync finished`);
    return { status: "SUCCEEDED", runId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error({ err }, `${def.label} sync failed`);
    if (runId) {
      try {
        await db.catalogueSyncRun.update({
          where: { id: runId },
          data: { status: "FAILED", finishedAt: new Date(), errorMessage: message.slice(0, 2000) },
        });
      } catch (e) {
        log.error({ err: e }, "Could not record sync failure");
      }
    }
    return { status: "FAILED", runId, error: message };
  } finally {
    try {
      await releaseLock(lockKey);
    } catch (err) {
      log.error({ err }, "Could not release catalogue lock");
    }
  }
}

async function heldRecords(sourceId: string) {
  return db.sourceRecord.findMany({
    where: { sourceId },
    select: { externalId: true, contentHash: true, missingSince: true },
  });
}

export async function runPaintdexSync(
  opts: { trigger: SyncTrigger; dryRun: boolean },
  deps: { fetchSnapshot?: () => Promise<PaintdexSnapshot> } = {},
): Promise<SyncResult> {
  const fetchSnapshot = deps.fetchSnapshot ?? (() => fetchPaintdexSnapshot());
  return runSourceSync(
    {
      source: PAINTDEX_SOURCE,
      label: "Paintdex",
      timeoutMs: 300_000,
      prepare: async (sourceId) => {
        const snapshot = await fetchSnapshot();
        const rangeSlugs = new Map(snapshot.ranges.map((r) => [`${r.brand}|${r.name}`, r.slug]));
        const incoming = snapshot.paints.map((p) => normalisePaintdexPaint(p, rangeSlugs));
        const keep = new Set(snapshot.errors.map((e) => e.id).filter((id): id is string => id !== null));
        const plan = planImport(incoming, await heldRecords(sourceId), { keep });
        return {
          ref: snapshot.ref,
          skipped: snapshot.errors.length,
          counts: countsOf(plan),
          apply: (tx, now) => applyPaintImport(tx, { sourceId, plan, ranges: snapshot.ranges, now }),
        };
      },
    },
    opts,
  );
}

export async function runOfdSync(
  opts: { trigger: SyncTrigger; dryRun: boolean },
  deps: { fetchSnapshot?: () => Promise<OfdSnapshot> } = {},
): Promise<SyncResult> {
  const fetchSnapshot = deps.fetchSnapshot ?? (() => fetchOfdSnapshot());
  return runSourceSync(
    {
      source: OFD_SOURCE,
      label: "OFD",
      // ~25k spools → ~75k sequential writes on the first import.
      timeoutMs: 900_000,
      prepare: async (sourceId) => {
        const snapshot = await fetchSnapshot();
        const incoming = snapshot.spools.map(normaliseOfdSpool);
        const keep = new Set(snapshot.errors.map((e) => e.id).filter((id): id is string => id !== null));
        const held = await heldRecords(sourceId);
        const renames = resolveMoves(incoming, held);
        const plan = planImport(incoming, applyRenames(held, renames), { keep });
        if (renames.length > 0) log.info({ renames: renames.length }, "OFD spools moved upstream; renaming records");
        return {
          ref: snapshot.ref,
          skipped: snapshot.errors.length,
          counts: countsOf(plan),
          apply: (tx, now) => applyFilamentImport(tx, { sourceId, plan, renames, now }),
        };
      },
    },
    opts,
  );
}

export function runCatalogueSync(
  sourceKey: CatalogueSourceKey,
  opts: { trigger: SyncTrigger; dryRun: boolean },
): Promise<SyncResult> {
  return sourceKey === "ofd" ? runOfdSync(opts) : runPaintdexSync(opts);
}

/**
 * Mark any CatalogueSyncRun left RUNNING as FAILED. Safe to call unconditionally at
 * worker startup: only one worker process runs, so a RUNNING row at startup can only
 * mean the previous process died mid-sync, never a sync actually in progress.
 */
export async function markStaleCatalogueRunsFailed(): Promise<number> {
  const result = await db.catalogueSyncRun.updateMany({
    where: { status: "RUNNING" },
    data: { status: "FAILED", finishedAt: new Date(), errorMessage: "Interrupted (worker restarted)" },
  });
  return result.count;
}
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/run.test.ts`
Expected: PASS (8 tests: the 5 existing round-1 tests unchanged, plus 3 new).

- [ ] **Step 8: Scheduler, CLI and listener dispatch by source**

In `worker/src/catalogue/schedule.ts`:

Replace `import { runPaintdexSync } from "./run.js";` with:

```ts
import { runCatalogueSync } from "./run.js";
import { CATALOGUE_SOURCE_KEYS } from "./payload.js";
```

Replace the whole `tick` function with:

```ts
async function tick(): Promise<void> {
  // Sources run one after the other; each has its own lock and its own daily clock.
  for (const key of CATALOGUE_SOURCE_KEYS) {
    try {
      const last = await db.catalogueSyncRun.findFirst({
        where: { status: "SUCCEEDED", dryRun: false, source: { key } },
        orderBy: { startedAt: "desc" },
        select: { startedAt: true },
      });
      if (isSyncDue(last?.startedAt ?? null, new Date())) {
        await runCatalogueSync(key, { trigger: "schedule", dryRun: false });
      }
    } catch (err) {
      log.error({ err, source: key }, "Catalogue schedule tick failed");
    }
  }
}
```

Replace `log.info("Catalogue scheduler started (daily Paintdex sync)");` with `log.info("Catalogue scheduler started (daily Paintdex and OFD sync)");`.

Replace the whole of `worker/src/catalogue/cli.ts` with:

```ts
/** Manual run: `DATABASE_URL=… npx tsx src/catalogue/cli.ts [--source=paintdex|ofd] [--dry-run]` */
import { runCatalogueSync } from "./run.js";
import { CATALOGUE_SOURCE_KEYS, isCatalogueSourceKey } from "./payload.js";
import { db, pool } from "../db/client.js";

const dryRun = process.argv.includes("--dry-run");
const sourceArg = process.argv.find((a) => a.startsWith("--source="))?.slice("--source=".length) ?? "paintdex";
if (!isCatalogueSourceKey(sourceArg)) {
  console.error(`Unknown source ${JSON.stringify(sourceArg.slice(0, 32))}; expected one of ${CATALOGUE_SOURCE_KEYS.join(", ")}`);
  process.exit(2);
}
const result = await runCatalogueSync(sourceArg, { trigger: "manual", dryRun });
console.log(JSON.stringify(result));
await db.$disconnect();
await pool.end();
process.exit(result.status === "FAILED" ? 1 : 0);
```

In `worker/src/fetch-listener.ts`, replace line 6 `import { runPaintdexSync } from "./catalogue/run.js";` with `import { runCatalogueSync } from "./catalogue/run.js";`, and in `handleCatalogueSync` replace

```ts
  runPaintdexSync({ trigger: "manual", dryRun: parsed.request.dryRun }).catch((err) =>
```

with

```ts
  runCatalogueSync(parsed.request.sourceKey, { trigger: "manual", dryRun: parsed.request.dryRun }).catch((err) =>
```

Run: `cd worker && grep -rn "runPaintdexSync" src --include=*.ts | grep -v "\.test\.ts"`
Expected: only `src/catalogue/run.ts` (definition and the `runCatalogueSync` dispatch).

- [ ] **Step 9: Verify (unit)**

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run && npx tsc --noEmit`
Expected: `Tests  248 passed (248)` (240 + 4 apply + 1 payload + 3 run); tsc clean.

Run (root): `npx tsc --noEmit`
Expected: clean (the regenerated Prisma client only adds optional fields). If `tsconfig.tsbuildinfo` changed: `git checkout tsconfig.tsbuildinfo`.

- [ ] **Step 10: Sandbox sync against the real OFD (3 runs = 6 public GETs)**

Record inventory counts first; they must not change:

```bash
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc "SELECT (SELECT count(*) FROM \"Filament\"), (SELECT count(*) FROM \"Paint\"), (SELECT count(*) FROM catalogue_products WHERE kind = 'PAINT');"
```

Expected: `<filaments>|<paints>|5403` — note the first two numbers.

Dry run, then the real import, then a second real run (idempotence):

```bash
cd worker
DATABASE_URL=$SANDBOX_DB npx tsx src/catalogue/cli.ts --source=ofd --dry-run
DATABASE_URL=$SANDBOX_DB npx tsx src/catalogue/cli.ts --source=ofd
DATABASE_URL=$SANDBOX_DB npx tsx src/catalogue/cli.ts --source=ofd
cd ..
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc "SELECT r.\"dryRun\", r.status, r.created, r.updated, r.unchanged, r.unlisted, r.skipped, r.\"upstreamRef\" FROM catalogue_sync_runs r JOIN catalogue_sources s ON s.id = r.\"sourceId\" WHERE s.key = 'ofd' ORDER BY r.\"startedAt\""
```

Expected: each CLI run prints `{"status":"SUCCEEDED","runId":"…"}`. Three rows: `t|SUCCEEDED|N|0|0|0|S|<40-hex>`, `f|SUCCEEDED|N|0|0|0|S|<40-hex>`, `f|SUCCEEDED|0|0|N|0|S|<40-hex>`, where N + S equals the upstream spool count (25535 on 2026-12-10, S expected 0; the 67-char article number is nulled, not skipped). If upstream published a new version between runs the third row may show a few `created`/`updated`; it must never show a large `unlisted`.

```bash
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -At \
  -c "SELECT count(*) FROM product_ranges WHERE kind = 'FILAMENT';" \
  -c "SELECT count(*) FROM catalogue_products WHERE kind = 'FILAMENT' AND material IS NOT NULL;" \
  -c "SELECT count(*) FROM product_variants v JOIN catalogue_products p ON p.id = v.\"productId\" WHERE p.kind = 'FILAMENT' AND v.\"netWeightG\" IS NOT NULL AND v.\"diameterMm\" IS NOT NULL;" \
  -c "SELECT count(*) FROM product_variants v JOIN catalogue_products p ON p.id = v.\"productId\" WHERE p.kind = 'FILAMENT' AND v.\"emptySpoolWeightG\" IS NOT NULL;" \
  -c "SELECT (SELECT count(*) FROM \"Filament\"), (SELECT count(*) FROM \"Paint\"), (SELECT count(*) FROM catalogue_products WHERE kind = 'PAINT');"
```

Expected: about 2284 filament ranges; N filament products, all with a material; N variants with weight and diameter; about 5123 with an empty-spool weight; the last line identical to the first check (inventory untouched, 5403 paint products).

- [ ] **Step 11: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261210124000_ofd_variant_fields worker/src/catalogue worker/src/fetch-listener.ts
git commit -m "feat(worker): import Open Filament Database spools into the catalogue

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Filament catalogue in the app — Postgres browser, link on pick, OFD admin card, Shopify filaments retired [sonnet]

The filament catalogue browser and autocomplete read the OFD rows Task 10 imported. Picking a spool links the new filament (`Filament.catalogueVariantId`) and fills diameter, net weight and empty-spool weight. Before the first OFD sync the browser is simply empty: there is no Shopify fallback. The live Shopify **filament** fetch goes away and resin stays as it is. The admin Catalogue page gets per-source sync buttons and the OFD attribution.

**Files:**
- Create: `prisma/migrations/20261210125000_filament_catalogue_link/migration.sql`
- Modify: `prisma/schema.prisma` (models `Filament`, `ProductVariant`)
- Create: `src/lib/catalogue/ofd-material.ts`, `src/lib/catalogue/ofd-material.test.ts`
- Modify: `src/lib/catalogue/attribution.ts`
- Modify: `src/types/catalog.types.ts` (`CatalogItem.diameter`, `CatalogItem.emptySpoolWeight`)
- Modify: `src/data/catalogue.queries.ts`, `src/data/catalogue.queries.test.ts`
- Modify: `src/app/api/catalog/filaments/route.ts`; Create: `src/app/api/catalog/filaments/route.test.ts`
- Modify: `src/lib/catalog/shopify.ts` (remove the filament code)
- Modify: `src/schemas/filament.schema.ts`
- Modify: `src/app/(app)/filaments/actions.ts`, `src/app/(app)/filaments/actions.test.ts` (from Task 1)
- Modify: `src/app/(app)/filaments/_components/filament-form.tsx`, `filament-columns.tsx`, `filament-table.tsx`
- Modify: `src/components/shared/catalog-browser.tsx`
- Modify: `src/app/(app)/catalogue/actions.ts`, `actions.test.ts`, `page.tsx`, `_components/catalogue-sync-panel.tsx`

**Interfaces:**
- Consumes:
  - From Task 10: columns `CatalogueProduct.material: string | null`, `ProductVariant.diameterMm: number | null` and `ProductVariant.emptySpoolWeightG: number | null`.
  - Worker payload `{ sourceKey: "paintdex" | "ofd"; dryRun: boolean }` on channel `catalogue_sync`.
  - OFD rows are shaped as: range = filament line ("Prusament PLA"), product name = colour ("Galaxy Black"), and one variant per product with `label` ("1 kg · 1.75 mm").
  - From Task 2: `CATALOG_DISPLAY_LIMIT` and `CatalogResponse.total`.
  - From Task 5: `InventoryPrefill.catalogueVariantId` and `FilamentForm`'s `prefill` prop.
  - From Task 1: the filament action smoke tests, which stay green unchanged.
- Produces:
  - `resolveCatalogueVariantId(input: string | undefined, kind?: "PAINT" | "FILAMENT"): Promise<{ ok: true; id: string | null } | { ok: false }>`. The default `"PAINT"` keeps every existing caller.
  - `searchCatalogueFilaments(userId: string, opts: { brand?: string; search?: string; limit?: number }): Promise<{ items: CatalogItem[]; brands: CatalogBrand[]; total: number }>`. It never returns null.
  - `toAppMaterial(raw: string | null | undefined): AppMaterial`, where `AppMaterial = (typeof MATERIALS)[number]`.
  - `OFD_ATTRIBUTION: string` and `CATALOGUE_SYNC_SOURCES` (`{ key, label, attribution }[]`). `type CatalogueSyncSourceKey = "paintdex" | "ofd"`.
  - `triggerCatalogueSync(input: { sourceKey: CatalogueSyncSourceKey; dryRun: boolean }): Promise<ActionResult>`.
  - `Filament.catalogueVariantId: string | null` (FK to `product_variants`, `ON DELETE SET NULL`).

- [ ] **Step 1: Schema**

In `prisma/schema.prisma`, model `Filament`, add after `locationId String?`:

```prisma
  /// Optional link to a catalogue spool (FILAMENT product). Set only when the user picks one; never by sync.
  catalogueVariantId String?
```

after `location  Location?      @relation(fields: [locationId], references: [id], onDelete: SetNull)`:

```prisma
  catalogueVariant ProductVariant? @relation(fields: [catalogueVariantId], references: [id], onDelete: SetNull)
```

and after `@@index([brand])`:

```prisma
  @@index([catalogueVariantId])
```

In model `ProductVariant`, add after `paints        Paint[]`:

```prisma
  filaments     Filament[]
```

- [ ] **Step 2: Migration**

Create `prisma/migrations/20261210125000_filament_catalogue_link/migration.sql`:

```sql
-- AlterTable
ALTER TABLE "Filament" ADD COLUMN     "catalogueVariantId" TEXT;

-- CreateIndex
CREATE INDEX "Filament_catalogueVariantId_idx" ON "Filament"("catalogueVariantId");

-- AddForeignKey
ALTER TABLE "Filament" ADD CONSTRAINT "Filament_catalogueVariantId_fkey" FOREIGN KEY ("catalogueVariantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

Run the migration procedure from the "Sandbox database" section:

```bash
DATABASE_URL=$SANDBOX_DB npx prisma migrate deploy
DATABASE_URL=$SANDBOX_DB npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
npx prisma generate
(cd worker && npx prisma generate --schema ../prisma/schema.prisma)
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc "SELECT count(*) FROM \"Filament\" WHERE \"catalogueVariantId\" IS NOT NULL;"
```

Expected:
- `migrate deploy` applies `20261210125000_filament_catalogue_link`.
- `migrate diff` prints only the two known lines, `DROP INDEX "packages_search_vector_idx";` and `ALTER TABLE "packages" DROP COLUMN "searchVector";`, plus their comment lines. Never copy those into a migration.
- The psql count is `0`, because existing filaments are not linked by the migration.

- [ ] **Step 3: Material mapping (test first)**

Create `src/lib/catalogue/ofd-material.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { toAppMaterial } from "./ofd-material";

describe("toAppMaterial", () => {
  it("keeps the materials the app knows, ignoring case and suffixes", () => {
    expect(toAppMaterial("PLA")).toBe("PLA");
    expect(toAppMaterial("petg-cf")).toBe("PETG");
    expect(toAppMaterial("PLA+")).toBe("PLA");
    expect(toAppMaterial("TPU 95A")).toBe("TPU");
    expect(toAppMaterial("HIPS")).toBe("HIPS");
  });

  it("folds the polyamide family into Nylon", () => {
    for (const m of ["PA", "PA6", "PA12-CF", "PAHT-CF", "PPA-GF", "Nylon"]) expect(toAppMaterial(m)).toBe("Nylon");
  });

  it("falls back to Other for unknown, empty or missing materials", () => {
    for (const m of ["PCTG", "PVB", "PET", "", null, undefined]) expect(toAppMaterial(m)).toBe("Other");
  });
});
```

Run: `npx vitest run src/lib/catalogue/ofd-material.test.ts`
Expected: FAIL because `./ofd-material` is not found.

Create `src/lib/catalogue/ofd-material.ts`:

```ts
import { MATERIALS } from "@/lib/constants";

export type AppMaterial = (typeof MATERIALS)[number];

const NYLON = new Set(["PA", "PPA", "PAHT", "NYLON"]);

/**
 * Maps an OFD material ("PLA", "PETG-CF", "PA12", "PLA+") onto the app's fixed MATERIALS list
 * by its leading letters. The full OFD material stays on the catalogue range (`line`).
 */
export function toAppMaterial(raw: string | null | undefined): AppMaterial {
  const base = (raw ?? "").trim().toUpperCase().match(/^[A-Z]+/)?.[0] ?? "";
  if (NYLON.has(base)) return "Nylon";
  return MATERIALS.find((m) => m.toUpperCase() === base) ?? "Other";
}
```

Run: `npx vitest run src/lib/catalogue/ofd-material.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 4: Item type and attribution**

In `src/types/catalog.types.ts`, add to `CatalogItem` after `weight?: number;`:

```ts
  /** Filament diameter in mm (filament catalogue only). */
  diameter?: number;
  /** Weight of the empty spool in g (filament catalogue only). */
  emptySpoolWeight?: number;
```

Replace the whole of `src/lib/catalogue/attribution.ts` with:

```ts
export const PAINTDEX_ATTRIBUTION =
  "Paint data from Paintdex (MIT), originally imported from Arcturus5404/miniature-paints (MIT, © 2022 Rick Fleuren / the Miniature Painter Pro team). Brand and product names are trademarks of their owners.";

/** Same text as OFD_SOURCE.attribution in worker/src/catalogue/run.ts. */
export const OFD_ATTRIBUTION =
  "Filament data from the Open Filament Database (https://openfilamentdatabase.org), MIT licence, maintained by SimplyPrint. Missing or wrong filament? Add it at https://openfilamentdatabase.org. Brand logos are not imported. Brand and product names are trademarks of their owners.";

/** Sources the admin can sync by hand. Keys must match CATALOGUE_SOURCE_KEYS in worker/src/catalogue/payload.ts. */
export const CATALOGUE_SYNC_SOURCES = [
  { key: "paintdex", label: "Paintdex", attribution: PAINTDEX_ATTRIBUTION },
  { key: "ofd", label: "Open Filament Database", attribution: OFD_ATTRIBUTION },
] as const;

export type CatalogueSyncSourceKey = (typeof CATALOGUE_SYNC_SOURCES)[number]["key"];
```

- [ ] **Step 5: Write failing query tests**

In `src/data/catalogue.queries.test.ts`:
- Change the import line to `import { resolveCatalogueVariantId, searchCataloguePaints, searchCatalogueFilaments, getPaintLinkSuggestions } from "./catalogue.queries";`.
- Append inside `describe("resolveCatalogueVariantId", …)`:

```ts
  it("resolves filament variants only when asked for FILAMENT", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v9" });
    expect(await resolveCatalogueVariantId("v9", "FILAMENT")).toEqual({ ok: true, id: "v9" });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({ id: "v9", product: { kind: "FILAMENT" } });
  });
```

Append a new block at the end of the file:

```ts
describe("searchCatalogueFilaments", () => {
  const spool = {
    id: "p1", name: "Galaxy Black", status: "ACTIVE", material: "PA11-CF",
    brand: { name: "Prusament" }, range: { name: "Prusament PA11 CF" },
    variants: [{ id: "v1", label: "1 kg · 1.75 mm", code: "PRM-1", colorHex: "#1A1A1A", netWeightG: 1000, diameterMm: 1.75, emptySpoolWeightG: 193 }],
  };

  function mockCatalogue(products: unknown[]) {
    prismaMock.catalogueProduct.findMany.mockResolvedValue(products);
    prismaMock.catalogueProduct.count.mockResolvedValue(products.length);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue(products.length ? [{ brandId: "b1", _count: { _all: products.length } }] : []);
    prismaMock.catalogueBrand.findMany.mockResolvedValue(products.length ? [{ id: "b1", name: "Prusament" }] : []);
    prismaMock.filament.groupBy.mockResolvedValue([]);
  }

  it("returns an empty result, not null, before the first OFD sync", async () => {
    mockCatalogue([]);
    expect(await searchCatalogueFilaments("user-1", {})).toEqual({ items: [], brands: [], total: 0 });
    expect(prismaMock.catalogueProduct.findMany.mock.calls[0][0].where).toMatchObject({ kind: "FILAMENT", status: { not: "UNLISTED" } });
  });

  it("maps a spool to a linkable item with size data and an owned count, and no price", async () => {
    mockCatalogue([spool]);
    prismaMock.filament.groupBy.mockResolvedValue([{ catalogueVariantId: "v1", _count: { _all: 2 } }]);
    const res = await searchCatalogueFilaments("user-1", {});
    expect(res.items).toEqual([{
      id: "v1", variantId: "v1",
      name: "Prusament PA11 CF Galaxy Black (1 kg · 1.75 mm)",
      brand: "Prusament", type: "filament", color: "Galaxy Black", colorHex: "#1A1A1A",
      material: "Nylon", line: "Prusament PA11 CF",
      weight: 1000, diameter: 1.75, emptySpoolWeight: 193,
      productCode: "PRM-1", status: "ACTIVE", owned: 2,
    }]);
    expect(res.brands).toEqual([{ id: "b1", name: "Prusament", type: "filament", itemCount: 1 }]);
    expect(res.total).toBe(1);
    expect(prismaMock.filament.groupBy.mock.calls[0][0].where).toEqual({
      userId: "user-1", archived: false, catalogueVariantId: { in: ["v1"] },
    });
  });

  it("requires every search word (2+ chars, max 5) to match a name, material, brand, range or listed code/GTIN", async () => {
    mockCatalogue([]);
    await searchCatalogueFilaments("user-1", { search: "prusament  galaxy x" });
    const where = prismaMock.catalogueProduct.findMany.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(2);
    expect(where.AND[1].OR).toContainEqual({ name: { contains: "galaxy", mode: "insensitive" } });
    expect(where.AND[1].OR).toContainEqual({
      variants: { some: { status: { not: "UNLISTED" }, OR: [{ code: { contains: "galaxy", mode: "insensitive" } }, { gtin: "galaxy" }] } },
    });
    expect(prismaMock.catalogueProduct.count.mock.calls[0][0]).toEqual({ where });
  });
});
```

Run: `npx vitest run src/data/catalogue.queries.test.ts`
Expected: FAIL. `searchCatalogueFilaments` is not exported, and the FILAMENT resolve still queries `kind: "PAINT"`.

- [ ] **Step 6: Implement the queries**

In `src/data/catalogue.queries.ts`, add the import `import { toAppMaterial } from "@/lib/catalogue/ofd-material";` and replace `resolveCatalogueVariantId` with:

```ts
export async function resolveCatalogueVariantId(
  input: string | undefined,
  kind: "PAINT" | "FILAMENT" = "PAINT",
): Promise<{ ok: true; id: string | null } | { ok: false }> {
  if (!input) return { ok: true, id: null };
  const v = await prisma.productVariant.findFirst({ where: { id: input, product: { kind } }, select: { id: true } });
  return v ? { ok: true, id: v.id } : { ok: false };
}
```

Add after `searchCataloguePaints`:

```ts
/**
 * Filament catalogue (Open Filament Database import). One product per spool size, so the
 * item name carries the variant label. Empty until the first OFD sync; there is no fallback list.
 */
export async function searchCatalogueFilaments(
  userId: string,
  opts: { brand?: string; search?: string; limit?: number },
): Promise<{ items: CatalogItem[]; brands: CatalogBrand[]; total: number }> {
  const where: Prisma.CatalogueProductWhereInput = { kind: "FILAMENT", status: { not: "UNLISTED" } };
  if (opts.brand) where.brand = { name: { equals: opts.brand, mode: "insensitive" } };
  const words = (opts.search ?? "").trim().split(/\s+/).filter((w) => w.length >= 2).slice(0, 5);
  if (words.length) {
    where.AND = words.map((w): Prisma.CatalogueProductWhereInput => ({
      OR: [
        { name: { contains: w, mode: "insensitive" } },
        { material: { contains: w, mode: "insensitive" } },
        { brand: { name: { contains: w, mode: "insensitive" } } },
        { range: { name: { contains: w, mode: "insensitive" } } },
        { variants: { some: { status: { not: "UNLISTED" }, OR: [{ code: { contains: w, mode: "insensitive" } }, { gtin: w }] } } },
      ],
    }));
  }

  const [products, brandCounts, total] = await Promise.all([
    prisma.catalogueProduct.findMany({
      where,
      orderBy: [{ brand: { name: "asc" } }, { range: { name: "asc" } }, { name: "asc" }],
      take: opts.limit ?? 200,
      select: {
        id: true, name: true, status: true, material: true,
        brand: { select: { name: true } },
        range: { select: { name: true } },
        variants: {
          where: { status: { not: "UNLISTED" } },
          orderBy: { id: "asc" },
          take: 1,
          select: { id: true, label: true, code: true, colorHex: true, netWeightG: true, diameterMm: true, emptySpoolWeightG: true },
        },
      },
    }),
    prisma.catalogueProduct.groupBy({
      by: ["brandId"],
      where: { kind: "FILAMENT", status: { not: "UNLISTED" } },
      _count: { _all: true },
    }),
    prisma.catalogueProduct.count({ where }),
  ]);

  const brandRows = await prisma.catalogueBrand.findMany({
    where: { id: { in: brandCounts.map((b) => b.brandId) } },
    select: { id: true, name: true },
  });
  const brandName = new Map(brandRows.map((b) => [b.id, b.name]));
  const brands: CatalogBrand[] = brandCounts
    .map((b) => ({ id: b.brandId, name: brandName.get(b.brandId) ?? "?", type: "filament" as const, itemCount: b._count._all }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const variantIds = products.map((p) => p.variants[0]?.id).filter((id): id is string => !!id);
  const owned = variantIds.length
    ? await prisma.filament.groupBy({
        by: ["catalogueVariantId"],
        where: { userId, archived: false, catalogueVariantId: { in: variantIds } },
        _count: { _all: true },
      })
    : [];
  const ownedBy = new Map(owned.map((o) => [o.catalogueVariantId, o._count._all]));

  // Inventory widths: Filament.name VARCHAR(128), brand VARCHAR(64), color VARCHAR(64).
  const items: CatalogItem[] = products.flatMap((p) => {
    const v = p.variants[0];
    if (!v) return [];
    const base = p.range ? `${p.range.name} ${p.name}` : p.name;
    return [{
      id: v.id,
      variantId: v.id,
      name: (v.label ? `${base} (${v.label})` : base).slice(0, 128),
      brand: p.brand.name.slice(0, 64),
      type: "filament" as const,
      color: p.name.slice(0, 64),
      colorHex: v.colorHex ?? undefined,
      material: toAppMaterial(p.material),
      line: p.range?.name,
      weight: v.netWeightG ?? undefined,
      diameter: v.diameterMm ?? undefined,
      emptySpoolWeight: v.emptySpoolWeightG ?? undefined,
      productCode: v.code ?? undefined,
      status: p.status,
      owned: ownedBy.get(v.id) ?? 0,
    }];
  });

  return { items, brands, total };
}
```

Run: `npx vitest run src/data/catalogue.queries.test.ts`
Expected: PASS. The existing paint tests and the new 4 all pass.

- [ ] **Step 7: Route reads Postgres (test first)**

Create `src/app/api/catalog/filaments/route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { signedIn, signedOut } from "@/test/mocks";

const { searchCatalogueFilaments } = vi.hoisted(() => ({ searchCatalogueFilaments: vi.fn() }));
vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/data/catalogue.queries", () => ({ searchCatalogueFilaments }));

import { GET } from "./route";

const req = (qs: string) => new NextRequest(`http://localhost/api/catalog/filaments${qs}`);

beforeEach(() => vi.clearAllMocks());

describe("GET /api/catalog/filaments", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect((await GET(req(""))).status).toBe(401);
    expect(searchCatalogueFilaments).not.toHaveBeenCalled();
  });

  it("reads the Postgres catalogue with bounded parameters and never calls out to a shop", async () => {
    signedIn("user-1");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    searchCatalogueFilaments.mockResolvedValue({ items: [], brands: [], total: 4321 });
    const res = await GET(req(`?brand=${"b".repeat(300)}&search=${"s".repeat(300)}`));
    expect(await res.json()).toEqual({ items: [], brands: [], total: 4321 });
    expect(searchCatalogueFilaments).toHaveBeenCalledWith("user-1", { brand: "b".repeat(128), search: "s".repeat(100), limit: 200 });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
```

Run: `npx vitest run src/app/api/catalog/filaments/route.test.ts`
Expected: FAIL. The old route has no auth check (status 200), and it imports the Shopify fetch.

Replace the whole of `src/app/api/catalog/filaments/route.ts` with:

```ts
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import type { CatalogResponse } from "@/types/catalog.types";
import { searchCatalogueFilaments } from "@/data/catalogue.queries";
import { CATALOG_DISPLAY_LIMIT } from "@/lib/catalogue/count-label";

export const dynamic = "force-dynamic";

/** Filament catalogue from Postgres (Open Filament Database import). Empty until the first OFD sync. */
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const brand = req.nextUrl.searchParams.get("brand")?.slice(0, 128) || undefined;
  const search = req.nextUrl.searchParams.get("search")?.slice(0, 100) || undefined;

  const db = await searchCatalogueFilaments(session.user.id, { brand, search, limit: CATALOG_DISPLAY_LIMIT });
  const response: CatalogResponse = { items: db.items, brands: db.brands, total: db.total };
  return NextResponse.json(response);
}
```

Run: `npx vitest run src/app/api/catalog/filaments/route.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 8: Retire the Shopify filament fetch (resin stays)**

In `src/lib/catalog/shopify.ts`, delete these three blocks entirely:
- the `const KNOWN_MATERIALS = [...]` line;
- the whole `function normaliseFilament(product: ShopifyProduct, storeUrl: string): CatalogItem[] { … }`, which ends just before `function normaliseResin(`;
- the whole `export async function fetchFilaments(): Promise<CatalogItem[]> { … }`, which ends just before `export async function fetchResins(`.

Keep `COLOR_HEX_MAP`, `guessHex`, `fetchShopifyProducts`, `parseResinVolumeMl`, `normaliseResin` and `fetchResins`; the resin code still uses them.

Run: `grep -rn "fetchFilaments\|normaliseFilament\|KNOWN_MATERIALS" src`
Expected: no output.

Run: `npx vitest run src/lib/catalog/shopify.test.ts`
Expected: PASS (`parseResinVolumeMl` unchanged).

- [ ] **Step 9: Write failing filament action tests (link + ownership-atomic update)**

In `src/schemas/filament.schema.ts`, add after `notes: z.string().max(1024).optional(),`:

```ts
  catalogueVariantId: z.string().max(64).optional().or(z.literal("")),
```

Append inside `describe("filament actions", …)` in `src/app/(app)/filaments/actions.test.ts`, before its closing `});`. The Task 1 tests stay as they are. "refuses to update another user's filament" still holds: `findFirst` returns null, so neither `update` nor `updateMany` runs.

```ts
  it("links a created filament to a FILAMENT catalogue variant and keeps the user's cost", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    prismaMock.filament.create.mockResolvedValue({ id: "f1" });
    expect(await createFilament({ ...valid, catalogueVariantId: "v1" })).toEqual({ success: true, data: { id: "f1" } });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({ id: "v1", product: { kind: "FILAMENT" } });
    expect(prismaMock.filament.create.mock.calls[0][0].data).toMatchObject({ catalogueVariantId: "v1", cost: 19.99 });
  });

  it("refuses a forged or paint variant id without writing", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await createFilament({ ...valid, catalogueVariantId: "paint-variant" })).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.filament.create).not.toHaveBeenCalled();
  });

  it("updates through updateMany keyed on id and the session user", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 1 });
    expect(await updateFilament("f1", { ...valid, catalogueVariantId: "" })).toEqual({ success: true, data: undefined });
    const call = prismaMock.filament.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: "f1", userId: "user-1" });
    expect(call.data).toMatchObject({ catalogueVariantId: null, diameter: 1.75 });
    expect(prismaMock.filament.update).not.toHaveBeenCalled();
  });

  it("reports Not found when the row vanished or changed owner before the write", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 0 });
    expect(await updateFilament("f1", valid)).toEqual({ success: false, error: "Not found" });
  });
```

Run: `npx vitest run "src/app/(app)/filaments/actions.test.ts"`
Expected: FAIL. The variant is not resolved or stored, and the update still uses `filament.update`.

- [ ] **Step 10: Implement the actions**

In `src/app/(app)/filaments/actions.ts`, add the import `import { resolveCatalogueVariantId } from "@/data/catalogue.queries";`.

In `createFilament`, insert after the `if (!parsed.success) { … }` block:

```ts
  const variant = await resolveCatalogueVariantId(parsed.data.catalogueVariantId, "FILAMENT");
  if (!variant.ok) return { success: false, error: "Catalogue item not found" };
```

and in its `prisma.filament.create({ data: { … } })` add `catalogueVariantId: variant.id,` directly before `userId: session.user.id,`.

In `updateFilament`, insert after `if (!existing) return { success: false, error: "Not found" };`:

```ts
  const variant = await resolveCatalogueVariantId(parsed.data.catalogueVariantId, "FILAMENT");
  if (!variant.ok) return { success: false, error: "Catalogue item not found" };
```

Replace its whole `try { … } catch { … }` with:

```ts
  try {
    const { count } = await prisma.filament.updateMany({
      where: { id, userId: session.user.id },
      data: {
        name: parsed.data.name,
        brand: parsed.data.brand,
        material: parsed.data.material,
        color: parsed.data.color,
        colorHex: parsed.data.colorHex,
        diameter: parsed.data.diameter,
        spoolWeight: parsed.data.spoolWeight,
        usedWeight: parsed.data.usedWeight,
        emptySpoolWeight: parsed.data.emptySpoolWeight,
        purchaseDate: parsed.data.purchaseDate ? new Date(parsed.data.purchaseDate) : null,
        cost: parsed.data.cost ?? null,
        notes: parsed.data.notes || null,
        vendorId: parsed.data.vendorId || null,
        locationId: parsed.data.locationId || null,
        catalogueVariantId: variant.id,
      },
    });
    if (count === 0) return { success: false, error: "Not found" };

    revalidatePath("/filaments");
    revalidatePath("/dashboard");
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Failed to update filament" };
  }
```

`deleteFilament`, `archiveFilament` and `logFilamentUsage` are unchanged, so the Task 1 archive and usage tests (`filament.update` with `where: { id: "f1" }`) still hold.

Run: `npx vitest run "src/app/(app)/filaments/actions.test.ts"`
Expected: PASS. The Task 1 tests and the 4 new ones all pass.

- [ ] **Step 11: Filament form links on pick; edit keeps diameter, empty-spool weight and notes**

`src/app/(app)/filaments/_components/filament-form.tsx`:
- In `FilamentFormProps.filament`, add after `locationId: string | null;`:

```ts
    catalogueVariantId?: string | null;
```

- In `defaultValues`, add after `locationId: filament?.locationId ?? "",`:

```ts
      catalogueVariantId: filament?.catalogueVariantId ?? prefill?.catalogueVariantId ?? "",
```

- Replace `handleCatalogSelect` with:

```ts
  function handleCatalogSelect(item: CatalogItem) {
    form.setValue("catalogueVariantId", item.variantId ?? "");
    form.setValue("name", item.name);
    form.setValue("brand", item.brand);
    if (item.color) form.setValue("color", item.color);
    if (item.colorHex) form.setValue("colorHex", item.colorHex);
    if (item.material) {
      const match = MATERIALS.find(
        (m) => m.toUpperCase() === item.material!.toUpperCase(),
      );
      if (match) form.setValue("material", match);
    }
    if (item.weight) form.setValue("spoolWeight", item.weight);
    if (item.diameter) form.setValue("diameter", item.diameter);
    if (item.emptySpoolWeight != null) form.setValue("emptySpoolWeight", item.emptySpoolWeight);
  }
```

- Directly before `<div className="flex justify-end gap-2">`, add the same link line the paint form uses:

```tsx
        {form.watch("catalogueVariantId") ? (
          <p className="text-xs text-muted-foreground">
            Linked to the filament catalogue.{" "}
            <button type="button" className="underline" onClick={() => form.setValue("catalogueVariantId", "")}>
              Unlink
            </button>
          </p>
        ) : null}
```

`src/app/(app)/filaments/_components/filament-columns.tsx`, in `FilamentRow`, add after `purchaseDate: Date | null;`:

```ts
  diameter: number;
  emptySpoolWeight: number;
  notes: string | null;
  catalogueVariantId: string | null;
```

`getFilaments` already returns every scalar column.

`src/app/(app)/filaments/_components/filament-table.tsx`, inside the `filament={editFilament ? { … } : undefined}` object:
- replace `diameter: 1.75,` with `diameter: editFilament.diameter,`;
- replace `emptySpoolWeight: 0,` with `emptySpoolWeight: editFilament.emptySpoolWeight,`;
- replace `notes: null,` with `notes: editFilament.notes,`;
- add after `locationId: editFilament.location?.id ?? null,`:

```ts
                catalogueVariantId: editFilament.catalogueVariantId ?? null,
```

Before this change, editing a filament silently reset diameter to 1.75, empty-spool weight to 0 and notes to empty. Catalogue picks now set real values, so the reset would destroy them.

- [ ] **Step 12: Catalogue browser attribution for filaments**

In `src/components/shared/catalog-browser.tsx`, change the attribution import to `import { OFD_ATTRIBUTION, PAINTDEX_ATTRIBUTION } from "@/lib/catalogue/attribution";`. After the `{type === "paint" && ( … )}` footer, add:

```tsx
      {type === "filament" && (
        <p className="border-t px-3 py-2 text-[10px] leading-snug text-muted-foreground">{OFD_ATTRIBUTION}</p>
      )}
```

- [ ] **Step 13: Admin sync per source (test first)**

Replace the whole of `src/app/(app)/catalogue/actions.test.ts` with:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { triggerCatalogueSync } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("triggerCatalogueSync", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await triggerCatalogueSync({ sourceKey: "paintdex", dryRun: false })).toEqual({ success: false, error: "Unauthorized" });
  });

  it("requires ADMIN", async () => {
    signedIn("user-1", "USER");
    expect(await triggerCatalogueSync({ sourceKey: "ofd", dryRun: false })).toEqual({ success: false, error: "Admin access required" });
    expect(prismaMock.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("notifies the worker with a fixed payload", async () => {
    signedIn("admin-1", "ADMIN");
    const res = await triggerCatalogueSync({ sourceKey: "paintdex", dryRun: true });
    expect(res).toEqual({ success: true, data: undefined });
    expect(prismaMock.$executeRawUnsafe).toHaveBeenCalledWith(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey: "paintdex", dryRun: true }),
    );
  });

  it("can request an Open Filament Database sync", async () => {
    signedIn("admin-1", "ADMIN");
    await triggerCatalogueSync({ sourceKey: "ofd", dryRun: false });
    expect(prismaMock.$executeRawUnsafe).toHaveBeenCalledWith(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey: "ofd", dryRun: false }),
    );
  });

  it("rejects an unknown source key without notifying", async () => {
    signedIn("admin-1", "ADMIN");
    const forged = { sourceKey: "ofd', 'x", dryRun: false } as unknown as Parameters<typeof triggerCatalogueSync>[0];
    expect(await triggerCatalogueSync(forged)).toEqual({ success: false, error: "Unknown catalogue source" });
    expect(prismaMock.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});
```

Run: `npx vitest run "src/app/(app)/catalogue/actions.test.ts"`
Expected: FAIL. The OFD payload is sent as paintdex, and the unknown key is not rejected.

Replace the whole of `src/app/(app)/catalogue/actions.ts` with:

```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { CATALOGUE_SYNC_SOURCES, type CatalogueSyncSourceKey } from "@/lib/catalogue/attribution";
import type { ActionResult } from "@/types/api.types";

const SOURCE_KEYS: readonly string[] = CATALOGUE_SYNC_SOURCES.map((s) => s.key);

export async function triggerCatalogueSync(input: { sourceKey: CatalogueSyncSourceKey; dryRun: boolean }): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (session.user.role !== "ADMIN") return { success: false, error: "Admin access required" };

  const sourceKey = input?.sourceKey;
  if (typeof sourceKey !== "string" || !SOURCE_KEYS.includes(sourceKey)) {
    return { success: false, error: "Unknown catalogue source" };
  }

  try {
    await prisma.$executeRawUnsafe(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey, dryRun: input.dryRun === true }),
    );
    revalidatePath("/catalogue");
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Could not reach the worker" };
  }
}
```

Run: `npx vitest run "src/app/(app)/catalogue/actions.test.ts"`
Expected: PASS (5 tests).

In `src/app/(app)/catalogue/_components/catalogue-sync-panel.tsx`:
- Add the import `import { CATALOGUE_SYNC_SOURCES, type CatalogueSyncSourceKey } from "@/lib/catalogue/attribution";`.
- Replace the `trigger` function with:

```ts
  function trigger(sourceKey: CatalogueSyncSourceKey, label: string, dryRun: boolean) {
    startTransition(async () => {
      const res = await triggerCatalogueSync({ sourceKey, dryRun });
      if (res.success) toast.success(dryRun ? `${label} dry run requested` : `${label} sync requested — refresh in a minute`);
      else toast.error(res.error);
    });
  }
```

- Replace the first `<div className="flex gap-2"> … </div>` (the three buttons) with:

```tsx
      <div className="flex flex-wrap gap-2">
        {CATALOGUE_SYNC_SOURCES.map((src) => (
          <div key={src.key} className="flex gap-2">
            <Button onClick={() => trigger(src.key, src.label, false)} disabled={isPending}>Sync {src.label} now</Button>
            <Button variant="outline" onClick={() => trigger(src.key, src.label, true)} disabled={isPending}>Dry run</Button>
          </div>
        ))}
        <Button variant="ghost" onClick={() => router.refresh()}>
          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
        </Button>
      </div>
```

- In the empty-state paragraph, replace `or use “Sync Paintdex now”.` with `or use one of the “Sync … now” buttons.`. Keep the curly quotes, which avoids `react/no-unescaped-entities`.

In `src/app/(app)/catalogue/page.tsx`:
- Replace `import { PAINTDEX_ATTRIBUTION } from "@/lib/catalogue/attribution";` with `import { CATALOGUE_SYNC_SOURCES } from "@/lib/catalogue/attribution";`.
- Replace the `<p className="max-w-2xl text-xs text-muted-foreground">{PAINTDEX_ATTRIBUTION}</p>` line with:

```tsx
      {CATALOGUE_SYNC_SOURCES.map((s) => (
        <p key={s.key} className="max-w-2xl text-xs text-muted-foreground">{s.attribution}</p>
      ))}
```

Run: `grep -rn "triggerCatalogueSync(" src --include=*.tsx`
Expected: only the call in `catalogue-sync-panel.tsx`, which passes `{ sourceKey, dryRun }`.

- [ ] **Step 14: Verify**

Run: `npm test && npx tsc --noEmit && npm run lint`
Expected:
- Tests PASS: 162 + 3 material + 4 queries + 2 route + 4 actions + 2 catalogue = 177.
- tsc clean.
- Lint shows only the 9 pre-existing errors. If `tsconfig.tsbuildinfo` changed, run `git checkout tsconfig.tsbuildinfo`.

Run (sandbox data, read-only):

```bash
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -At \
  -c "SELECT count(*) FROM catalogue_products p JOIN product_variants v ON v.\"productId\" = p.id WHERE p.kind = 'FILAMENT' AND p.status <> 'UNLISTED' AND v.status <> 'UNLISTED';" \
  -c "SELECT count(*) FROM \"Filament\" WHERE \"catalogueVariantId\" IS NOT NULL;"
```

Expected:
- First line: about 25535 listed spools, the same N as in Task 10 Step 10. This is what the browser pages through, 200 at a time.
- Second line: `0`. Nothing links filaments except a user's pick.

- [ ] **Step 15: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261210125000_filament_catalogue_link \
  src/lib/catalogue/ofd-material.ts src/lib/catalogue/ofd-material.test.ts src/lib/catalogue/attribution.ts \
  src/types/catalog.types.ts src/data/catalogue.queries.ts src/data/catalogue.queries.test.ts \
  src/app/api/catalog/filaments/route.ts src/app/api/catalog/filaments/route.test.ts src/lib/catalog/shopify.ts \
  src/schemas/filament.schema.ts "src/app/(app)/filaments" src/components/shared/catalog-browser.tsx "src/app/(app)/catalogue"
git commit -m "feat(catalogue): filament catalogue from the Open Filament Database with link on pick

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Final verification, docs, stop [haiku]

**Files:**
- Modify: `CLAUDE.md`
- Modify: `docs/catalogue/DECISIONS.md` (append one line to `## Status`)

**Interfaces:**
- Consumes: everything from Tasks 1–11.
- Produces: nothing new in code. The docs describe what Tasks 1–11 built.

- [ ] **Step 1: Full test suites**

Run: `npm test`
Expected: `Tests  177 passed (177)`.

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npm test`
Expected: `Tests  248 passed (248)`.

If either number differs, stop and report which test files changed count. Do not edit tests to make the numbers match.

- [ ] **Step 2: Type-check and lint**

Run: `npx tsc --noEmit && (cd worker && npx tsc --noEmit) && npm run lint`
Expected:
- Both tsc runs are clean.
- Lint shows exactly the 9 pre-existing errors (STL/Telegram/notification files) and **none** in files this plan touched.
- If `tsconfig.tsbuildinfo` changed: `git checkout tsconfig.tsbuildinfo`.

- [ ] **Step 3: Production build**

Run: `AUTH_SECRET=local-build-only AUTH_TRUST_HOST=true NEXT_PUBLIC_APP_URL=http://localhost:3000 DATABASE_URL=$SANDBOX_DB npm run build`
Expected: the build succeeds and the route list includes `/share/[token]`, `/wishlist`, `/showcase` and `/ranges`. Then `git status --short` shows no tracked changes from the build, apart from the pre-existing ` M .claude/settings.local.json`.

- [ ] **Step 4: Sandbox migration state**

```bash
DATABASE_URL=$SANDBOX_DB npx prisma migrate status
DATABASE_URL=$SANDBOX_DB npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
ls prisma/migrations | grep '^2026121012'
```

Expected:
- `Database schema is up to date!`
- The diff prints only the two known `packages` lines.
- Exactly six folders:
  - `20261210120000_range_follow`
  - `20261210121000_wishlist`
  - `20261210122000_showcase`
  - `20261210123000_gift_reservations`
  - `20261210124000_ofd_variant_fields`
  - `20261210125000_filament_catalogue_link`

Run: `grep -l "DROP" prisma/migrations/2026121012*/migration.sql`
Expected: no output.

- [ ] **Step 5: Update CLAUDE.md**

1. Replace the line

```
- `app/(app)/` — Protected routes behind auth middleware (dashboard, filaments, resins, paints, supplies, vendors, locations, settings, stls, telegram, usage)
```

with

```
- `app/(app)/` — Protected routes behind auth middleware (dashboard, filaments, resins, paints, supplies, vendors, locations, settings, stls, telegram, usage, catalogue, ranges, wishlist, showcase)
- `app/share/[token]` — Public, read-only, `noindex` showcase reached by a secret share link (allowed through the auth middleware; no mutations)
```

2. In "### Key Patterns", replace `Inventory rows (\`Paint\`, …) may point at a variant` with `Inventory rows (\`Paint\`, \`Filament\`) may point at a variant`, and add after that bullet:

```
- **Wishlist, showcase, share links** — Wishlist/showcase reads select explicit columns and never return cost, purchase date, notes, vendor, location or (to the owner) who reserved a gift. Mutations are keyed on the session user (`updateMany`/`deleteMany where {id, userId}`). Share tokens are stored only as SHA-256 hashes; revoke clears, regenerate rotates. Gift reservations need a logged-in user.
```

3. Replace the whole paragraph under `### Catalogue Sync (worker/src/catalogue)` with:

```
Two sources, each synced daily and on `pg_notify('catalogue_sync', '{"sourceKey":"paintdex"|"ofd","dryRun":false}')` (the admin Catalogue page sends these): Paintdex (paints, pinned commit) and the Open Filament Database (filament spools, one bounded JSON dump from `api.openfilamentdatabase.org`, version-checked against its index). `runSourceSync` validates, diffs against `catalogue_source_records` and applies in one transaction under the advisory lock `catalogue:<sourceKey>`. It never deletes catalogue rows (missing → UNLISTED), follows OFD renames (`moved_from`) instead of re-creating, and never writes inventory, wishlist or reservation tables. Manual run: `cd worker && DATABASE_URL=… npx tsx src/catalogue/cli.ts [--source=paintdex|ofd] [--dry-run]`.
```

- [ ] **Step 6: Append status to DECISIONS.md**

Append this line at the end of the `## Status` list in `docs/catalogue/DECISIONS.md`:

```markdown
- 2026-12-10: Round 2 implemented on `feat/catalogue-v2` (see `docs/superpowers/plans/2026-12-10-catalogue-round-2.md`): round-1 leftovers, paint range progress and follows, wishlist, opt-in showcase with a hashed, revocable share link and logged-in gift reservations (owner never sees the reserver), and the Open Filament Database filament catalogue with `Filament.catalogueVariantId` (Shopify filament fetch retired). Six additive migrations; sandbox Paintdex + OFD syncs ran twice with inventory row counts unchanged. Not merged. Next gate: owner reviews, then runs `docs/catalogue/MIGRATION-RUNBOOK.md` including the six new migrations.
```

- [ ] **Step 7: Commit**

```bash
git add CLAUDE.md docs/catalogue/DECISIONS.md
git commit -m "docs: describe round-2 catalogue features and record status

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

Run: `git status --short`
Expected: only ` M .claude/settings.local.json`, which is never committed.

- [ ] **Step 8: Stop**

Do not push, open a PR or merge. Report to the owner:
- the test counts from Step 1;
- the OFD sync rows from Task 10 Step 10;
- the build result;
- any deviation from this plan.

UI is verified manually by the owner. There is no browser step in this plan.

---

## Known follow-ups (out of this round)

- `worker/src/catalogue/paintdex/fetch.ts` could reuse the generic bounded `http.ts` from Task 9.
- Range progress is paint-only; OFD filament lines are ranges too but are not shown on `/ranges`.
- Filament match-review screen: existing filaments link only when re-created from the browser (out of scope this round).
- Reservations by share-link visitors without an account (R2-1).
- `searchCatalogueFilaments` and `searchCataloguePaints` duplicate the brand summary and owned-count code; extract when a third kind arrives.
- OFD spools appear once per size in the picker (one product per spool). A colour-first picker with a size step would be cleaner.
- Resin catalogue still uses the live Shopify fetch (resin adapter out of scope).
- Price data, offers, SSRF-safe URL fetcher (D9).
- The 9 pre-existing lint errors and the worker `/tmp/zips` test dependency.
