# Catalogue v2 — Round 3 (Colour Intelligence, Manual Resin, Usage Safety, Filament Follow-ups, No Share Links) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the catalogue release on `feat/catalogue-v2`. Remove public share links. Make resin manual-only with explicit ml/g units and expiry. Make usage logging idempotent and keep history when an item is deleted. Add filament match-review, filament lines on `/ranges` and a colour-first filament picker. Add colour intelligence: OKLab colour library, similar paints, a paint explorer, collection gaps and user-defined colour goals. Then rehearse the whole upgrade in a rebuilt sandbox.

**Architecture:** Round 2 has not shipped, so share links are removed by editing round-2 code and its unshipped migration. Everything else is layered on top with six new migrations: five additive, plus the `UsageLog` foreign-key swap (`Cascade` → `SetNull`, no data loss) with an `itemName` backfill. Colour maths lives in a pure library (`src/lib/colour/`) and is mirrored in the worker (`worker/src/catalogue/colour.ts`). Both copies are pinned to the same golden vectors. The worker stores OKLab values, colour family and lightness band on `product_variants` inside its apply transactions. After each successful sync it fills any variant whose `colourComputedFrom` differs from `colorHex`. The worker writes catalogue tables only. Owned `Paint` rows get no colour columns: the app computes their colour when a page loads. All new reads go through `src/data/*.queries.ts` with explicit `select`s and the session user's id. All new mutations use `updateMany`/`deleteMany where {id, userId}`. The only action a suggestion offers is the existing `addCatalogueWishlistItem`.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7.4 + PostgreSQL 16, Auth.js v5, Zod v4 (`zod/v4`), vitest 3 (app + worker), `node:crypto` / Web Crypto `crypto.randomUUID()`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-10-catalogue-round-3-design.md` is the authority for this round. Background: `docs/catalogue/SPEC.md`, `docs/catalogue/DECISIONS.md`. Conventions: round-2 plan `docs/superpowers/plans/2026-12-10-catalogue-round-2.md`.

## Global Constraints

- Branch `feat/catalogue-v2` only. Never `main`. No push, PR or merge.
- **Protected paths.** After every task, and in the final review, this command must print nothing:

  ```bash
  git diff b33824f --stat -- bot 'worker/src' ':!worker/src/catalogue' 'src/app/(app)/telegram' 'src/app/(app)/stls' 'src/app/(app)/kickstarters' src/app/api/telegram src/app/api/packages src/app/api/groups src/app/api/ingestion src/app/api/notifications src/app/api/uploads src/app/api/zips src/lib/telegram
  ```

  `b33824f` is the round-3 starting commit. Do not compare against `main`: rounds 1 and 2 already changed five approved files in these paths (`kickstarters/actions.test.ts`, `api/packages/linked/route.ts`, `lib/telegram/api-auth.ts`, `worker/src/fetch-listener.ts`, `worker/src/index.ts`). Round 3 must leave them exactly as they are.

  The Prisma models for Telegram, packages and Kickstarters stay unchanged: no column, index or relation changes. The dead root `middleware.ts` stays dead. Do not activate it.
- Production runs on this host. Never touch the containers `dragonsstash*`, `lorehaven*`, `gitea`, `traefik` or `drone`. Never run `docker compose`. Never use port 55432.
- Every Prisma CLI or DB command sets `DATABASE_URL` inline to the sandbox: `postgresql://sandbox:sandbox@127.0.0.1:55439/dragonsstash` (container `ds-sandbox-pg`). Run psql with `docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc '<sql>'`.
- Migration SQL is hand-written, in `prisma/migrations/20261211xxxxxx_<name>/migration.sql` (the six names are listed under File Structure), in the order of the tasks. All migrations are additive except these two:
  - the `UsageLog` FK swap in Task 3;
  - the edit to the unshipped `20261210122000_showcase` migration in Task 1.

  **Never** include `DROP INDEX "packages_search_vector_idx";` or `ALTER TABLE "packages" DROP COLUMN "searchVector";` in a migration.
- Catalogue or list price is never written into any `cost` field (D10).
- The worker writes catalogue tables only: `catalogue_*`, `product_ranges`, `product_variants`, `catalogue_source_records`. It never writes `Paint`, `Filament`, `Resin`, `Supply`, `UsageLog`, `wishlist_items`, `gift_reservations` or the colour goal and dismissal tables.
- Every read is scoped to the session user. Every mutation is keyed on the session user, using `updateMany`/`deleteMany where {id, userId}`, or `create` with `userId` taken from the session. A forged or foreign id writes nothing and returns `"Not found"`.
- Conventions:
  - IDs use `cuid()`.
  - Zod is imported from `zod/v4`.
  - Components are server components by default. Use `"use client"` only for interactive components.
  - Prisma reads live in `src/data/*.queries.ts`.
  - Mutations live in `actions.ts` next to the page.
- Nothing is ever added to a wishlist or inventory automatically. The only action a suggestion offers is the explicit "Add to wishlist" button (`AddToWishlistButton` → `addCatalogueWishlistItem`).
- No ml↔g conversion anywhere.
- No new runtime or dev dependencies.
- Do not read or print secrets from `.env`. Never commit `.claude/settings.local.json`.
- Never run `git checkout`/`git restore` on a file you did not change. There is one exception: after `npx tsc --noEmit`, if `tsc` itself rewrote `tsconfig.tsbuildinfo`, restore it with `git checkout tsconfig.tsbuildinfo`.
- The tool channel decodes backslash-u escapes, so never write them in code. Use literal characters such as `—`, `€`, `Δ`, `×` and `·`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Verification commands:
  - App tests: `npm test`
  - Worker tests: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run`
  - Type check: `npx tsc --noEmit`, and `(cd worker && npx tsc --noEmit)` for worker tasks
  - Lint: `npm run lint`
- Baselines before this plan:
  - App: 191 passed (33 files).
  - Worker: 263 passed (29 files).
  - Lint: 9 errors and 16 warnings. Task 13 fixes the 2 errors outside protected paths and lists the 7 inside them.

## Review Focus

1. **A usage entry is submitted twice** (double click, retry after a timeout). It must produce one log and one stock deduction, and the second reply must still be success. → Task 3: `"returns success without a second deduction when the key was already used"`, in both `src/app/(app)/usage/actions.test.ts` and `src/app/(app)/paints/actions.test.ts`.
2. **An item with usage history is deleted.** Its logs survive with `itemName`, and the history shows "(deleted)". → Task 3: `src/lib/usage/schema-guard.test.ts` (`"item relations use onDelete: SetNull; the user relation keeps Cascade"`) and `src/lib/usage/item-name.test.ts` (`"falls back to the stored name with (deleted)"`). Task 15 also deletes a real item in the sandbox.
3. **The app and worker colour copies drift apart.** A paint would then be classified differently in the explorer (worker-stored) and in gaps or goals (app-computed). → Task 5 `src/lib/colour/oklab.test.ts` and Task 6 `worker/src/catalogue/colour.test.ts` hold the **same** golden-vector table. Both must pass `"matches the golden vectors"`, and the reviewer diffs the two tables.
4. **Matching crosses a specialty class, matches a `NONE` paint (varnish/medium), or matches a paint without a hex.** → Task 5 `src/lib/colour/match.test.ts` (`"never matches across classes, NONE, or unknown colour"`). Task 7 `src/data/colour.queries.test.ts` (`"restricts catalogue candidates to the source's class and an OKLab box"`, `"returns nothing for a NONE or hex-less source"`).
5. **A forged or foreign id reaches a new mutation**: another user's goal, target, filament or dismissal. Nothing is written and the reply is `"Not found"`. → Task 10 `paints/goals/actions.test.ts` (`"never touches another user's goal"`). Task 4 `filaments/link/actions.test.ts` (`"refuses another user's filament"`). Task 9 `paints/gaps/actions.test.ts` (`"only deletes the session user's dismissals"`).

---

## File Structure

**Removed (Task 1, Task 2)**
- `src/app/share/[token]/page.tsx`
- `src/lib/security/share-token.ts` and `share-token.test.ts`
- `src/lib/security/share-headers.ts` and `share-headers.test.ts`
- `src/app/api/catalog/resins/route.ts`
- `src/lib/catalog/shopify.ts`, `shopify.test.ts` and `cache.ts` (the whole `src/lib/catalog/` directory)

**App (new)**
- `src/lib/usage/idempotency.ts` and its test: `isUniqueViolation`, `snapshotItemName`, `batchEntryKey`.
- `src/lib/usage/item-name.ts` and its test: `usageItemName`, the "(deleted)" fallback.
- `src/lib/usage/schema-guard.test.ts`: the FK guard over `prisma/schema.prisma`.
- `src/lib/resin/resin.ts` and its test: `resinUnitLabel`, `resinExpiryStatus`.
- `src/lib/catalogue/filament-match.ts` and its test: `suggestFilamentMatches`.
- `src/lib/catalogue/filament-sizes.ts` and its test: the colour-first picker's size step.
- `src/lib/colour/{oklab,classify,specialty,match,labels,dismissal-keys}.ts`, each with a test (the golden-vector table lives in `oklab.test.ts`).
- `src/data/colour.queries.ts` and its test: similar, explorer, gaps, goals and dismissals reads.
- `src/data/filament-range.queries.ts` and its test: filament line progress and detail.
- `src/schemas/{paint-explorer,colour-gaps,colour-goal}.schema.ts`, each with a test.
- `src/types/colour.types.ts`.
- `src/components/shared/colour-note.tsx`: the "swatches are approximate" line.
- `src/app/(app)/paints/_components/catalogue-paint-row.tsx`: the shared row for similar, explorer, gaps and goals.
- `src/app/(app)/filaments/link/{page.tsx,actions.ts,actions.test.ts,_components/filament-link-review.tsx}`.
- `src/app/(app)/paints/similar/page.tsx`.
- `src/app/(app)/paints/explore/page.tsx`.
- `src/app/(app)/paints/gaps/{page.tsx,actions.ts,actions.test.ts,_components/dismiss-button.tsx}`.
- `src/app/(app)/paints/goals/{page.tsx,actions.ts,actions.test.ts,_components/goal-form.tsx,_components/goal-card-actions.tsx}`.
- `src/app/(app)/usage/actions.test.ts`.

**App (modified)**
- `prisma/schema.prisma` and `prisma/migrations/20261210122000_showcase/migration.sql`.
- `next.config.ts`, `src/lib/auth.config.ts` and its test.
- Showcase: `src/data/showcase.queries.ts` and its test, `src/types/showcase.types.ts`, `src/app/(app)/showcase/{actions.ts,actions.test.ts,reservation-actions.test.ts,_components/showcase-settings.tsx}`.
- Resin: `src/schemas/resin.schema.ts`, `src/app/(app)/resins/{actions.ts,actions.test.ts,_components/resin-form.tsx,_components/resin-columns.tsx,_components/resin-table.tsx}`.
- Catalogue browser: `src/types/catalog.types.ts`, `src/components/shared/{catalog-browser.tsx,autocomplete-input.tsx}`.
- Usage: `src/schemas/usage-log.schema.ts`, `src/components/shared/{usage-log-dialog.tsx,quick-usage-dialog.tsx}`, `src/app/(app)/usage/actions.ts`, the four item `actions.ts` files, `src/app/(app)/{paints,filaments,resins}/actions.test.ts`, the four `*-table.tsx` files, `src/data/usage.queries.ts`.
- Dashboard: `src/data/dashboard.queries.ts`, `src/app/(app)/dashboard/page.tsx`.
- Filament link and picker: `src/data/catalogue.queries.ts` and its test, `src/app/(app)/filaments/_components/filament-table.tsx`.
- Paints: `src/app/(app)/paints/_components/{paint-columns.tsx,paint-table.tsx}`, `src/app/(app)/paints/link/actions.test.ts` (Task 13).
- Ranges: `src/data/range-progress.queries.ts` (Task 8 exports `sourceBaselines`), `src/app/(app)/ranges/{page.tsx,actions.ts,actions.test.ts,[rangeId]/page.tsx}`.
- Other: `src/test/mocks.ts`, `src/components/layout/notification-bell.tsx` (Task 13).
- Docs (Task 14): `CLAUDE.md`, `docs/catalogue/DECISIONS.md`, `docs/catalogue/MIGRATION-RUNBOOK.md`.

**Worker (only `worker/src/catalogue/**`)**
- New: `colour.ts`, `colour.test.ts`, `colour-fill.ts`, `colour-fill.test.ts`, `apply.test.ts` (Paintdex apply).
- Modified: `apply.ts`, `ofd/apply.ts` and `ofd/apply.test.ts`, `cli.ts` (`--fill-colours`), `run.ts` and `run.test.ts` (Tasks 6 and 13).

**Migrations (new)**
- `20261211100000_resin_units`
- `20261211110000_usage_safety`
- `20261211120000_filament_link_dismissal`
- `20261211130000_variant_colour`
- `20261211140000_colour_dismissals`
- `20261211150000_colour_goals`

---

## Sandbox database

The sandbox is container `ds-sandbox-pg` on port 55439. It is currently migrated through `20261210125000_filament_catalogue_link`, synced from Paintdex (5,403 paint products) and OFD (25,535 filament spools), and holds 10 `Paint` rows and 5 `UsageLog` rows. Check it before Task 1:

```bash
ss -ltn | grep ':55439 '            # must show the sandbox listener
docker ps --filter name=ds-sandbox-pg --format '{{.Names}} {{.Status}}'
export SANDBOX_DB=postgresql://sandbox:sandbox@127.0.0.1:55439/dragonsstash
```

**The edited showcase migration.** Task 1 edits `20261210122000_showcase`, which is already applied in the sandbox. Prisma stores each migration's checksum as the SHA-256 of its file. Task 1 therefore brings the sandbox in line in two ways:
- it drops the two share columns by hand;
- it rewrites that one checksum row.

This lets Tasks 2–13 keep using `migrate deploy` and `migrate diff` normally. Task 15 then throws the sandbox away and rebuilds it from `main`, which is the real rehearsal.

**Migration procedure (every schema task):**

```bash
DATABASE_URL=$SANDBOX_DB npx prisma migrate deploy
DATABASE_URL=$SANDBOX_DB npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
npx prisma generate
(cd worker && npx prisma generate --schema ../prisma/schema.prisma)
```

The expected `migrate diff` output is **exactly** these two statements, with their `-- DropIndex` / `-- AlterTable` comment lines, and nothing else. Anything more means the hand-written SQL and the schema disagree: fix the SQL before committing, then re-run. Never put these two lines into a migration. `--exit-code` cannot be used because of them.

```sql
DROP INDEX "packages_search_vector_idx";
ALTER TABLE "packages" DROP COLUMN "searchVector";
```

If `migrate deploy` reports that a migration failed halfway, stop and report. Do not run `migrate resolve` or `migrate reset`.

---

### Task 1: Remove share links — route, token helpers, actions, UI, middleware exception, header rule, schema columns [sonnet]

**Model:** sonnet

Round 2 has not shipped, so this task edits round-2 code directly. It also edits the unshipped migration `20261210122000_showcase` (spec §2). The in-app showcase (`/showcase`, `/showcase/[userId]`) and logged-in gift reservations stay exactly as they are. `src/lib/security/safe-equal.ts` and `safe-url.ts` stay, because other code uses them. `src/app/(app)/loading.tsx` stays where commit `af2a42f` moved it.

**Files:**
- Delete: `src/app/share/[token]/page.tsx` (and the now-empty `src/app/share/` directory)
- Delete: `src/lib/security/share-token.ts`, `src/lib/security/share-token.test.ts`
- Delete: `src/lib/security/share-headers.ts`, `src/lib/security/share-headers.test.ts`
- Modify: `src/app/(app)/showcase/actions.ts`, `src/app/(app)/showcase/actions.test.ts`
- Modify: `src/app/(app)/showcase/_components/showcase-settings.tsx`
- Modify: `src/app/(app)/showcase/reservation-actions.test.ts` (one test name)
- Modify: `src/data/showcase.queries.ts`, `src/data/showcase.queries.test.ts`
- Modify: `src/types/showcase.types.ts`
- Modify: `src/lib/auth.config.ts`, `src/lib/auth.config.test.ts`
- Modify: `next.config.ts`
- Modify: `prisma/schema.prisma` (model `Showcase`)
- Modify: `prisma/migrations/20261210122000_showcase/migration.sql`

**Interfaces:**
- Consumes: `setShowcaseEnabled(enabled: boolean): Promise<ActionResult>` (unchanged). `getShowcaseByUserId(ownerId: string, viewerId: string)` (unchanged). `toShowcaseWishlist(rows, viewerId: string | null)` (unchanged).
- Produces: `ShowcaseSettings = { enabled: boolean }`. `getShowcaseSettings(userId: string): Promise<ShowcaseSettings>`. These are removed: `createShareLink`, `revokeShareLink`, `getShowcaseByToken`, `generateShareToken`, `hashShareToken`, `isWellFormedShareToken`, `SHARE_METADATA` and the `/share/*` middleware exception.

- [ ] **Step 1: Delete the share route and the token and header helpers**

```bash
git rm -q 'src/app/share/[token]/page.tsx' \
  src/lib/security/share-token.ts src/lib/security/share-token.test.ts \
  src/lib/security/share-headers.ts src/lib/security/share-headers.test.ts
test ! -e src/app/share && echo "share route gone"
```

Expected: `share route gone`. If `src/app/share` still exists (an empty directory), remove it with `rmdir -p 'src/app/share/[token]' 2>/dev/null || true`.

- [ ] **Step 2: Remove the share actions**

Replace the whole of `src/app/(app)/showcase/actions.ts` with:

```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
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
```

Replace the whole of `src/app/(app)/showcase/actions.test.ts` with:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import * as actions from "./actions";
import { setShowcaseEnabled } from "./actions";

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

describe("share links are gone", () => {
  it("exports no share-link actions", () => {
    expect(Object.keys(actions).sort()).toEqual(["setShowcaseEnabled"]);
  });
});
```

- [ ] **Step 3: Strip the share UI from the settings card**

Replace the whole of `src/app/(app)/showcase/_components/showcase-settings.tsx` with:

```tsx
"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ShowcaseSettings } from "@/types/showcase.types";
import { setShowcaseEnabled } from "../actions";

export function ShowcaseSettingsCard({ settings, userId }: { settings: ShowcaseSettings; userId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function toggle(enabled: boolean) {
    startTransition(async () => {
      const res = await setShowcaseEnabled(enabled);
      if (!res.success) return void toast.error(res.error);
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your showcase</CardTitle>
        <CardDescription>
          Off by default. When on, signed-in users can see what you own, your open wishlist and your range progress.
          Prices, notes, vendors and locations are never shown.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center gap-3">
          <Switch id="showcase-enabled" checked={settings.enabled} onCheckedChange={toggle} disabled={isPending} />
          <label htmlFor="showcase-enabled" className="text-sm">{settings.enabled ? "Showcase is on" : "Showcase is off"}</label>
          {settings.enabled && <Link href={`/showcase/${userId}`} className="text-sm underline">Preview</Link>}
        </div>
      </CardContent>
    </Card>
  );
}
```

- [ ] **Step 4: Simplify the settings type**

In `src/types/showcase.types.ts`, replace

```ts
  /** The current viewer is the one who reserved it (false for the owner and for share-link visitors). */
```

with

```ts
  /** The current viewer is the one who reserved it (always false for the owner). */
```

and in the same file replace

```ts
export interface ShowcaseSettings { enabled: boolean; hasShareLink: boolean; shareCreatedAt: Date | null }
```

with

```ts
export interface ShowcaseSettings { enabled: boolean }
```

- [ ] **Step 5: Remove the token lookup from the showcase queries**

In `src/data/showcase.queries.ts`, delete the line

```ts
import { hashShareToken, isWellFormedShareToken } from "@/lib/security/share-token";
```

and in the same file replace

```ts
async function loadShowcase(ownerId: string, ownerName: string | null, viewerId: string | null): Promise<ShowcaseData> {
```

with

```ts
async function loadShowcase(ownerId: string, ownerName: string | null, viewerId: string): Promise<ShowcaseData> {
```

and in the same file replace

```ts
        // Read only to compute reserved / reservedByViewer; toShowcaseWishlist never outputs it.
        // The owner and anonymous share-link visitors (viewerId null or the owner) must NEVER have
        // reserverId selected — only existence. Only a different logged-in viewer gets reserverId,
        // to tell them apart from other reservers.
        reservation: viewerId && viewerId !== ownerId ? { select: { reserverId: true } } : { select: { id: true } },
```

with

```ts
        // Read only to compute reserved / reservedByViewer; toShowcaseWishlist never outputs it.
        // The owner must NEVER have reserverId selected — only existence. Only a different
        // logged-in viewer gets reserverId, to tell them apart from other reservers.
        reservation: viewerId !== ownerId ? { select: { reserverId: true } } : { select: { id: true } },
```

and in the same file replace

```ts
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
```

with

```ts
export async function getShowcaseSettings(userId: string): Promise<ShowcaseSettings> {
  const row = await prisma.showcase.findUnique({ where: { userId }, select: { enabled: true } });
  return { enabled: row?.enabled ?? false };
}
```

and in the same file replace (this deletes `getShowcaseByToken` and its doc comment)

```ts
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
```

with

```ts
export async function getShowcaseDirectory(viewerId: string): Promise<ShowcaseDirectoryEntry[]> {
```

- [ ] **Step 6: Rewrite the showcase query tests without the token path**

Replace the whole of `src/data/showcase.queries.test.ts` with:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

const { getRangeProgress } = vi.hoisted(() => ({ getRangeProgress: vi.fn() }));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("@/data/range-progress.queries", () => ({ getRangeProgress }));

import * as queries from "./showcase.queries";
import { getShowcaseByUserId, getShowcaseSettings, getMyReservations } from "./showcase.queries";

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

describe("share-link lookups are gone", () => {
  it("exports no token-based reader", () => {
    expect(Object.keys(queries)).not.toContain("getShowcaseByToken");
  });
});

describe("getShowcaseByUserId", () => {
  it("returns null unless the owner enabled their showcase", async () => {
    prismaMock.showcase.findFirst.mockResolvedValue(null);
    expect(await getShowcaseByUserId("owner-1", "viewer-1")).toBeNull();
    expect(prismaMock.showcase.findFirst.mock.calls[0][0].where).toEqual({ userId: "owner-1", enabled: true });
    expect(prismaMock.paint.findMany).not.toHaveBeenCalled();
  });

  it("returns the collection without prices, notes, vendors, locations or e-mail", async () => {
    prismaMock.showcase.findFirst.mockResolvedValue({ user: { id: "owner-1", name: "Sam" } });
    primeCollection();
    const data = await getShowcaseByUserId("owner-1", "viewer-1");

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

describe("showcase reservations", () => {
  it("selects only existence (never reserverId) for the owner; selects reserverId only for another logged-in viewer", async () => {
    prismaMock.showcase.findFirst.mockResolvedValue({ user: { id: "owner-1", name: "Sam" } });
    primeCollection();

    const reservedRow = (reservation: { id?: string; reserverId?: string }) => [{
      id: "w1", kind: "PAINT", name: "Dragon Red", brand: "Vallejo", url: null, quantity: 1, priority: "HIGH",
      catalogueVariant: null, reservation,
    }];
    prismaMock.wishlistItem.findMany
      .mockResolvedValueOnce(reservedRow({ id: "g1" }))
      .mockResolvedValueOnce(reservedRow({ reserverId: "user-2" }))
      .mockResolvedValueOnce(reservedRow({ reserverId: "user-2" }));

    const asOwner = await getShowcaseByUserId("owner-1", "owner-1");
    expect(asOwner!.wishlist[0]).toMatchObject({ reserved: true, reservedByViewer: false });
    expect(JSON.stringify(asOwner)).not.toContain("user-2");
    expect(prismaMock.wishlistItem.findMany.mock.calls[0][0].select.reservation).toEqual({ select: { id: true } });

    const asReserver = await getShowcaseByUserId("owner-1", "user-2");
    expect(asReserver!.wishlist[0]).toMatchObject({ reserved: true, reservedByViewer: true });
    expect(prismaMock.wishlistItem.findMany.mock.calls[1][0].select.reservation).toEqual({ select: { reserverId: true } });

    // A third, different logged-in viewer (neither owner nor reserver) sees the item as
    // reserved-not-by-them, and the actual reserver's identity never reaches them.
    const asThirdViewer = await getShowcaseByUserId("owner-1", "user-3");
    expect(asThirdViewer!.wishlist[0]).toMatchObject({ reserved: true, reservedByViewer: false });
    expect(JSON.stringify(asThirdViewer)).not.toContain("user-2");
    expect(prismaMock.wishlistItem.findMany.mock.calls[2][0].select.reservation).toEqual({ select: { reserverId: true } });
  });

  it("lists the viewer's own reservations with the owner's display name only", async () => {
    prismaMock.giftReservation.findMany.mockResolvedValue([
      { wishlistItem: { id: "w1", name: "Dragon Red", brand: "Vallejo", user: { id: "owner-1", name: null } } },
    ]);
    expect(await getMyReservations("user-2")).toEqual([
      { wishlistItemId: "w1", name: "Dragon Red", brand: "Vallejo", ownerId: "owner-1", ownerName: "A Dragon's Stash collector" },
    ]);
    expect(prismaMock.giftReservation.findMany.mock.calls[0][0].where).toEqual({
      reserverId: "user-2",
      wishlistItem: { purchasedAt: null, user: { showcase: { is: { enabled: true } } } },
    });
  });
});

describe("getShowcaseSettings", () => {
  it("defaults to off and selects only the enabled flag", async () => {
    prismaMock.showcase.findUnique.mockResolvedValue(null);
    expect(await getShowcaseSettings("user-1")).toEqual({ enabled: false });
    prismaMock.showcase.findUnique.mockResolvedValue({ enabled: true });
    expect(await getShowcaseSettings("user-1")).toEqual({ enabled: true });
    expect(prismaMock.showcase.findUnique.mock.calls[0][0]).toEqual({ where: { userId: "user-1" }, select: { enabled: true } });
  });
});
```

- [ ] **Step 7: Rename the reservation test that mentions share links**

In `src/app/(app)/showcase/reservation-actions.test.ts`, replace

```ts
  it("requires sign-in (share-link visitors cannot reserve)", async () => {
```

with

```ts
  it("requires sign-in", async () => {
```

- [ ] **Step 8: Close the middleware exception**

In `src/lib/auth.config.ts`, replace

```ts
      const isHealth = nextUrl.pathname.startsWith("/api/health");
      // Public, read-only showcase links. The page itself 404s unless the token matches an enabled showcase.
      const isShare = /^\/share\/[^/]+$/.test(nextUrl.pathname);

      if (isHealth || isApiAuth || isShare) return true;
```

with

```ts
      const isHealth = nextUrl.pathname.startsWith("/api/health");

      if (isHealth || isApiAuth) return true;
```

Replace the whole of `src/lib/auth.config.test.ts` with:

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
  it("has no public share route", () => {
    expect(check("/share/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ")).toBe(false);
    expect(check("/share/anything")).toBe(false);
    expect(check("/share")).toBe(false);
  });

  it("keeps the app behind the login and leaves health and auth endpoints open", () => {
    expect(check("/showcase")).toBe(false);
    expect(check("/showcase/user-1")).toBe(false);
    expect(check("/wishlist")).toBe(false);
    expect(check("/wishlist", true)).toBe(true);
    expect(check("/api/health")).toBe(true);
    expect(check("/api/auth/session")).toBe(true);
  });
});
```

- [ ] **Step 9: Drop the share header rule**

Replace the whole of `next.config.ts` with:

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
};

export default nextConfig;
```

Check that it now matches `main`: `git diff main -- next.config.ts` must print nothing.

- [ ] **Step 10: Remove the share columns from the schema and the unshipped migration**

In `prisma/schema.prisma`, model `Showcase`, replace

```prisma
  enabled        Boolean   @default(false)
  /// sha256 hex of the share token; the token itself is never stored.
  shareTokenHash String?   @unique @db.VarChar(64)
  shareCreatedAt DateTime?
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt
```

with

```prisma
  enabled        Boolean   @default(false)
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt
```

Replace the whole of `prisma/migrations/20261210122000_showcase/migration.sql` with:

```sql
-- Round 2: opt-in showcase. Additive only.

-- CreateTable
CREATE TABLE "showcases" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "showcases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "showcases_userId_key" ON "showcases"("userId");

-- AddForeignKey
ALTER TABLE "showcases" ADD CONSTRAINT "showcases_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

Do not run `npx prisma format` (it would realign unrelated models). Check with `npx prisma validate` and `git diff prisma/schema.prisma`: the diff must touch only the `Showcase` model.

- [ ] **Step 11: Bring the sandbox in line with the edited migration (sandbox only)**

The sandbox already applied the old version. Drop the two columns (the unique index goes with its column) and store the new checksum, so that later `migrate deploy` runs do not refuse:

```bash
NEW_SUM=$(sha256sum prisma/migrations/20261210122000_showcase/migration.sql | cut -d' ' -f1)
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc \
  "ALTER TABLE \"showcases\" DROP COLUMN IF EXISTS \"shareTokenHash\", DROP COLUMN IF EXISTS \"shareCreatedAt\";"
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc \
  "UPDATE \"_prisma_migrations\" SET \"checksum\" = '$NEW_SUM' WHERE \"migration_name\" = '20261210122000_showcase';"
DATABASE_URL=$SANDBOX_DB npx prisma migrate deploy
DATABASE_URL=$SANDBOX_DB npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
npx prisma generate
(cd worker && npx prisma generate --schema ../prisma/schema.prisma)
```

Expected:
- `ALTER TABLE` then `UPDATE 1`;
- `migrate deploy` reports no pending migrations;
- `migrate diff` prints only the two `packages` statements.

This is a sandbox-only shortcut. Task 15 rebuilds the sandbox from `main`.

- [ ] **Step 12: Prove nothing still references share links**

```bash
grep -rn "share-token\|share-headers\|getShowcaseByToken\|createShareLink\|revokeShareLink\|shareTokenHash\|shareCreatedAt\|hasShareLink\|SHARE_METADATA" src prisma/schema.prisma next.config.ts || echo "clean"
```

Expected: `clean`.

- [ ] **Step 13: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- `npm test`: all pass. The 7 tests in the two deleted share files are gone, and the 2 new "gone" guards are added.
- `tsc`: clean.
- Lint: still 9 errors, none in the files touched here.

Run the protected-path check from Global Constraints; it must print nothing.

- [ ] **Step 14: Commit**

```bash
git add -A src/app/share src/lib/security 'src/app/(app)/showcase' src/data/showcase.queries.ts src/data/showcase.queries.test.ts \
  src/types/showcase.types.ts src/lib/auth.config.ts src/lib/auth.config.test.ts next.config.ts prisma/schema.prisma \
  prisma/migrations/20261210122000_showcase/migration.sql
git commit -m "$(cat <<'EOF'
feat(showcase)!: remove public share links

The showcase is in-app only. Drops the /share route, token helpers,
share actions and UI, the middleware exception and the noindex header,
and removes the share columns from the unshipped showcase migration.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Resin — manual entry only, explicit ml/g unit, opened/expiry dates, batch [sonnet]

**Model:** sonnet

This task retires the live Shopify resin fetch (spec §3). Resin is entered by hand. `Resin` gains:
- `unit AmountUnit @default(ML)`, using the new enum `ML | G`;
- `openedAt`;
- `expiresAt`;
- `batch`.

The column names `bottleSize` and `usedML` stay as they are, because renaming them would not be additive. The UI labels amounts by `unit` instead. Nothing converts between ml and g. A resin's usage logs record the resin's own unit.

**Files:**
- Delete: `src/app/api/catalog/resins/route.ts`, `src/lib/catalog/shopify.ts`, `src/lib/catalog/shopify.test.ts`, `src/lib/catalog/cache.ts`
- Create: `prisma/migrations/20261211100000_resin_units/migration.sql`
- Create: `src/lib/resin/resin.ts`, `src/lib/resin/resin.test.ts`
- Modify: `prisma/schema.prisma` (model `Resin`, new enum `AmountUnit`)
- Modify: `src/schemas/resin.schema.ts`
- Modify: `src/app/(app)/resins/actions.ts`, `src/app/(app)/resins/actions.test.ts`
- Modify: `src/app/(app)/resins/_components/resin-form.tsx`, `resin-columns.tsx`, `resin-table.tsx`
- Modify: `src/types/catalog.types.ts`, `src/components/shared/catalog-browser.tsx`, `src/components/shared/autocomplete-input.tsx`
- Modify: `src/data/dashboard.queries.ts`, `src/app/(app)/dashboard/page.tsx`, `src/data/usage.queries.ts`

**Interfaces:**
- Consumes: `resinSchema`, `usageLogSchema` (Task 3 extends this one), `getResins` (uses `include`, so it returns the new columns without changes).
- Produces:
  - `enum AmountUnit { ML G }`, and the `Resin` fields `unit`, `openedAt`, `expiresAt`, `batch`.
  - `resinUnitLabel(unit: "ML" | "G" | null | undefined): "ml" | "g"`.
  - `resinExpiryStatus(expiresAt: Date | string | null | undefined, now?: Date): "expired" | "soon" | null`.
  - `EXPIRY_SOON_DAYS = 30`.
  - `CatalogItemType = "filament" | "paint"`.
  - `LowStockItem.unit: string`.
  - `PickerItem.unit`, which for resin now follows the resin's unit.

- [ ] **Step 1: Delete the Shopify resin fetch**

```bash
git rm -q src/app/api/catalog/resins/route.ts src/lib/catalog/shopify.ts src/lib/catalog/shopify.test.ts src/lib/catalog/cache.ts
test ! -e src/lib/catalog && test ! -e src/app/api/catalog/resins && echo "resin fetch gone"
grep -rn "lib/catalog/\|api/catalog/resins" src || echo "no references"
```

Expected:
- `resin fetch gone`;
- `src/components/shared/catalog-browser.tsx` and `autocomplete-input.tsx` are listed; Step 6 fixes both.

- [ ] **Step 2: Schema — the enum and the four columns**

In `prisma/schema.prisma`, model `Resin`, replace

```prisma
  bottleSize   Float
  usedML       Float     @default(0)
  purchaseDate DateTime?
```

with

```prisma
  /// Amount in `unit` (column name kept for compatibility; it is not always ml).
  bottleSize   Float
  /// Amount used, in `unit` (column name kept for compatibility).
  usedML       Float      @default(0)
  unit         AmountUnit @default(ML)
  openedAt     DateTime?
  expiresAt    DateTime?
  batch        String?    @db.VarChar(64)
  purchaseDate DateTime?
```

and in the same file replace (the end of model `Resin` and the start of model `Paint`)

```prisma
  @@index([brand])
}

model Paint {
```

with

```prisma
  @@index([brand])
}

/// Unit a resin bottle is measured in. Never converted.
enum AmountUnit {
  ML
  G
}

model Paint {
```

- [ ] **Step 3: Write the migration**

Create `prisma/migrations/20261211100000_resin_units/migration.sql`:

```sql
-- Round 3: explicit resin unit, opened/expiry dates and batch. Additive only; existing rows become ML.

-- CreateEnum
CREATE TYPE "AmountUnit" AS ENUM ('ML', 'G');

-- AlterTable
ALTER TABLE "Resin" ADD COLUMN     "batch" VARCHAR(64),
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "openedAt" TIMESTAMP(3),
ADD COLUMN     "unit" "AmountUnit" NOT NULL DEFAULT 'ML';
```

Run the migration procedure (see "Sandbox database"). `migrate diff` must print only the two `packages` statements. Then:

```bash
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc 'SELECT "unit", count(*) FROM "Resin" GROUP BY 1'
```

Expected: one line per unit, every existing row `ML`. Empty output is also fine if the sandbox has no resins.

- [ ] **Step 4: Write the failing tests for the resin helpers**

Create `src/lib/resin/resin.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { resinUnitLabel, resinExpiryStatus, EXPIRY_SOON_DAYS } from "./resin";

const NOW = new Date("2026-12-11T12:00:00.000Z");

describe("resinUnitLabel", () => {
  it("labels G as g and everything else (ML, missing) as ml", () => {
    expect(resinUnitLabel("G")).toBe("g");
    expect(resinUnitLabel("ML")).toBe("ml");
    expect(resinUnitLabel(null)).toBe("ml");
    expect(resinUnitLabel(undefined)).toBe("ml");
  });
});

describe("resinExpiryStatus", () => {
  it("is null without an expiry date or with an invalid one", () => {
    expect(resinExpiryStatus(null, NOW)).toBeNull();
    expect(resinExpiryStatus(undefined, NOW)).toBeNull();
    expect(resinExpiryStatus("not a date", NOW)).toBeNull();
  });

  it("counts the expiry day itself as still usable", () => {
    expect(resinExpiryStatus("2026-12-11", NOW)).toBe("soon");
    expect(resinExpiryStatus("2026-12-10", NOW)).toBe("expired");
  });

  it("flags dates within the next 30 days as soon, later ones as fine", () => {
    expect(EXPIRY_SOON_DAYS).toBe(30);
    expect(resinExpiryStatus("2027-01-09", NOW)).toBe("soon");
    expect(resinExpiryStatus("2027-01-12", NOW)).toBeNull();
    expect(resinExpiryStatus(new Date("2026-01-01T00:00:00.000Z"), NOW)).toBe("expired");
  });
});
```

Run: `npx vitest run src/lib/resin/resin.test.ts`. Expected: FAIL, because `./resin` does not exist yet.

- [ ] **Step 5: Implement the resin helpers**

Create `src/lib/resin/resin.ts`:

```ts
export type ResinUnit = "ML" | "G";
export type ResinExpiry = "expired" | "soon" | null;

export const EXPIRY_SOON_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Display label for a resin's unit. A missing unit is ML (the column default). No conversion. */
export function resinUnitLabel(unit: ResinUnit | null | undefined): "ml" | "g" {
  return unit === "G" ? "g" : "ml";
}

/**
 * Expiry badge state. Dates are stored as the start of the day (UTC), and the expiry day itself still
 * counts as usable: "expired" only once that whole day has passed.
 */
export function resinExpiryStatus(expiresAt: Date | string | null | undefined, now: Date = new Date()): ResinExpiry {
  if (!expiresAt) return null;
  const start = new Date(expiresAt).getTime();
  if (Number.isNaN(start)) return null;
  const endOfDay = start + DAY_MS;
  if (now.getTime() >= endOfDay) return "expired";
  if (start - now.getTime() <= EXPIRY_SOON_DAYS * DAY_MS) return "soon";
  return null;
}
```

Run: `npx vitest run src/lib/resin/resin.test.ts`. Expected: PASS (4 tests).

- [ ] **Step 6: Remove the resin type from the catalogue browser**

In `src/types/catalog.types.ts`, replace

```ts
export type CatalogItemType = "filament" | "resin" | "paint";
```

with

```ts
export type CatalogItemType = "filament" | "paint";
```

and in the same file delete the line

```ts
  resinType?: string;
```

In `src/components/shared/catalog-browser.tsx`, replace

```ts
const TYPE_LABELS: Record<CatalogItemType, string> = {
  filament: "Filaments",
  resin: "Resins",
  paint: "Paints",
};

const API_PATHS: Record<CatalogItemType, string> = {
  filament: "/api/catalog/filaments",
  resin: "/api/catalog/resins",
  paint: "/api/catalog/paints",
};
```

with

```ts
const TYPE_LABELS: Record<CatalogItemType, string> = {
  filament: "Filaments",
  paint: "Paints",
};

const API_PATHS: Record<CatalogItemType, string> = {
  filament: "/api/catalog/filaments",
  paint: "/api/catalog/paints",
};
```

and in the same file delete the line

```ts
    if (item.type === "resin" && item.resinType) return item.resinType;
```

In `src/components/shared/autocomplete-input.tsx`, replace

```ts
const API_PATHS: Record<CatalogItemType, string> = {
  filament: "/api/catalog/filaments",
  resin: "/api/catalog/resins",
  paint: "/api/catalog/paints",
};
```

with

```ts
const API_PATHS: Record<CatalogItemType, string> = {
  filament: "/api/catalog/filaments",
  paint: "/api/catalog/paints",
};
```

and in the same file delete the line

```ts
    if (item.type === "resin" && item.resinType) return item.resinType;
```

- [ ] **Step 7: Extend the resin schema**

Replace the whole of `src/schemas/resin.schema.ts` with:

```ts
import { z } from "zod/v4";
import { RESIN_TYPES } from "@/lib/constants";

/** Optional calendar date from an `<input type="date">`: "YYYY-MM-DD" or empty. */
const optionalDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date").optional().or(z.literal(""));

export const RESIN_UNITS = ["ML", "G"] as const;

export const resinSchema = z.object({
  name: z.string().min(1, "Name is required").max(128),
  brand: z.string().min(1, "Brand is required").max(64),
  resinType: z.enum(RESIN_TYPES),
  color: z.string().min(1, "Color name is required").max(64),
  colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Invalid hex color"),
  unit: z.enum(RESIN_UNITS).default("ML"),
  bottleSize: z.coerce.number().positive("Bottle size must be positive"),
  usedML: z.coerce.number().min(0).default(0),
  openedAt: optionalDay,
  expiresAt: optionalDay,
  batch: z.string().max(64).optional(),
  vendorId: z.string().optional().or(z.literal("")),
  locationId: z.string().optional().or(z.literal("")),
  purchaseDate: z.string().optional().or(z.literal("")),
  cost: z.coerce.number().min(0).optional(),
  notes: z.string().max(1024).optional(),
});

export type ResinInput = z.output<typeof resinSchema>;
```

- [ ] **Step 8: Write the failing action tests**

In `src/app/(app)/resins/actions.test.ts`, replace the end of the existing `"logs usage in ml and increments usedML"` test

```ts
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemType: "RESIN", resinId: "r1", unit: "ml", amount: 40, userId: "user-1" });
    expect(prismaMock.resin.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { usedML: { increment: 40 } } });
  });
```

with the same lines followed by the new tests

```ts
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemType: "RESIN", resinId: "r1", unit: "ml", amount: 40, userId: "user-1" });
    expect(prismaMock.resin.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { usedML: { increment: 40 } } });
  });

  it("stores the unit, opened and expiry dates and batch", async () => {
    signedIn("user-1");
    prismaMock.resin.create.mockResolvedValue({ id: "r1" });
    await createResin({ ...valid, unit: "G", openedAt: "2026-11-01", expiresAt: "2027-05-01", batch: "B-42" });
    expect(prismaMock.resin.create.mock.calls[0][0].data).toMatchObject({
      unit: "G",
      openedAt: new Date("2026-11-01"),
      expiresAt: new Date("2027-05-01"),
      batch: "B-42",
      bottleSize: 1000,
    });
  });

  it("defaults to ML and stores empty dates and batch as null", async () => {
    signedIn("user-1");
    prismaMock.resin.create.mockResolvedValue({ id: "r1" });
    await createResin({ ...valid, openedAt: "", expiresAt: "", batch: "" });
    expect(prismaMock.resin.create.mock.calls[0][0].data).toMatchObject({ unit: "ML", openedAt: null, expiresAt: null, batch: null });
  });

  it("rejects an unknown unit, a malformed date and an over-long batch", async () => {
    signedIn("user-1");
    expect(await createResin({ ...valid, unit: "L" })).toEqual({ success: false, error: "Validation failed" });
    expect(await createResin({ ...valid, expiresAt: "next week" })).toEqual({ success: false, error: "Validation failed" });
    expect(await createResin({ ...valid, batch: "x".repeat(65) })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.resin.create).not.toHaveBeenCalled();
  });

  it("updates the unit fields on the session user's resin", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue({ id: "r1" });
    await updateResin("r1", { ...valid, unit: "G", expiresAt: "2027-05-01" });
    expect(prismaMock.resin.update.mock.calls[0][0]).toMatchObject({
      where: { id: "r1" },
      data: { unit: "G", expiresAt: new Date("2027-05-01"), openedAt: null, batch: null },
    });
  });

  it("logs usage in g for a gram resin, with the amount unchanged (no conversion)", async () => {
    signedIn("user-1");
    prismaMock.resin.findFirst.mockResolvedValue({ id: "r1", unit: "G" });
    expect(await logResinUsage("r1", { amount: 40 })).toEqual({ success: true, data: undefined });
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemType: "RESIN", resinId: "r1", unit: "g", amount: 40 });
    expect(prismaMock.resin.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { usedML: { increment: 40 } } });
  });
```

Run: `npx vitest run 'src/app/(app)/resins/actions.test.ts'`. Expected: the five new tests FAIL, because the actions do not write `unit`, `openedAt`, `expiresAt` or `batch` yet, and the log is always `ml`.

- [ ] **Step 9: Write the fields in the actions**

In `src/app/(app)/resins/actions.ts`, replace

```ts
import type { ActionResult } from "@/types/api.types";
```

with

```ts
import type { ActionResult } from "@/types/api.types";
import { resinUnitLabel } from "@/lib/resin/resin";
import type { ResinInput } from "@/schemas/resin.schema";

/** "YYYY-MM-DD" → Date at 00:00 UTC; empty → null. */
function day(value: string | undefined): Date | null {
  return value ? new Date(value) : null;
}

function resinUnitFields(data: ResinInput) {
  return {
    unit: data.unit,
    openedAt: day(data.openedAt),
    expiresAt: day(data.expiresAt),
    batch: data.batch?.trim() || null,
  };
}
```

and in the same file replace (in `createResin`)

```ts
        bottleSize: parsed.data.bottleSize,
        usedML: parsed.data.usedML,
        purchaseDate: parsed.data.purchaseDate ? new Date(parsed.data.purchaseDate) : null,
        cost: parsed.data.cost ?? null,
        notes: parsed.data.notes || null,
        vendorId: parsed.data.vendorId || null,
        locationId: parsed.data.locationId || null,
        userId: session.user.id,
```

with

```ts
        bottleSize: parsed.data.bottleSize,
        usedML: parsed.data.usedML,
        ...resinUnitFields(parsed.data),
        purchaseDate: parsed.data.purchaseDate ? new Date(parsed.data.purchaseDate) : null,
        cost: parsed.data.cost ?? null,
        notes: parsed.data.notes || null,
        vendorId: parsed.data.vendorId || null,
        locationId: parsed.data.locationId || null,
        userId: session.user.id,
```

and in the same file replace (in `updateResin`)

```ts
        bottleSize: parsed.data.bottleSize,
        usedML: parsed.data.usedML,
        purchaseDate: parsed.data.purchaseDate ? new Date(parsed.data.purchaseDate) : null,
        cost: parsed.data.cost ?? null,
        notes: parsed.data.notes || null,
        vendorId: parsed.data.vendorId || null,
        locationId: parsed.data.locationId || null,
      },
```

with

```ts
        bottleSize: parsed.data.bottleSize,
        usedML: parsed.data.usedML,
        ...resinUnitFields(parsed.data),
        purchaseDate: parsed.data.purchaseDate ? new Date(parsed.data.purchaseDate) : null,
        cost: parsed.data.cost ?? null,
        notes: parsed.data.notes || null,
        vendorId: parsed.data.vendorId || null,
        locationId: parsed.data.locationId || null,
      },
```

and in the same file replace (in `logResinUsage`)

```ts
          unit: "ml",
```

with

```ts
          unit: resinUnitLabel(existing.unit),
```

Run: `npx vitest run 'src/app/(app)/resins/actions.test.ts'`. Expected: PASS (11 tests). The old `"logs usage in ml"` test still passes: its mock has no `unit`, which means ML.

- [ ] **Step 10: Rewrite the resin form (no catalogue, unit, dates, batch)**

Replace the whole of `src/app/(app)/resins/_components/resin-form.tsx` with:

```tsx
"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { resinSchema, type ResinInput } from "@/schemas/resin.schema";
import { RESIN_TYPES } from "@/lib/constants";
import { resinUnitLabel } from "@/lib/resin/resin";
import { createResin, updateResin } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { ColorSwatch } from "@/components/shared/color-swatch";
import type { InventoryPrefill } from "@/types/wishlist.types";

interface ResinFormProps {
  resin?: {
    id: string;
    name: string;
    brand: string;
    resinType: string;
    color: string;
    colorHex: string;
    unit: "ML" | "G";
    bottleSize: number;
    usedML: number;
    openedAt: Date | string | null;
    expiresAt: Date | string | null;
    batch: string | null;
    cost: number | null;
    purchaseDate: Date | null;
    notes: string | null;
    vendorId: string | null;
    locationId: string | null;
  };
  prefill?: InventoryPrefill;
  vendors: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  onSuccess: () => void;
}

function toDayInput(value: Date | string | null | undefined): string {
  return value ? new Date(value).toISOString().split("T")[0] : "";
}

export function ResinForm({ resin, prefill, vendors, locations, onSuccess }: ResinFormProps) {
  const [isPending, startTransition] = useTransition();
  const isEditing = !!resin;

  const form = useForm<ResinInput>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(resinSchema) as any,
    defaultValues: {
      name: resin?.name ?? prefill?.name ?? "",
      brand: resin?.brand ?? prefill?.brand ?? "",
      resinType: (resin?.resinType as ResinInput["resinType"]) ?? "Standard",
      color: resin?.color ?? prefill?.color ?? "",
      colorHex: resin?.colorHex ?? prefill?.colorHex ?? "#000000",
      unit: resin?.unit ?? "ML",
      bottleSize: resin?.bottleSize ?? 500,
      usedML: resin?.usedML ?? 0,
      openedAt: toDayInput(resin?.openedAt),
      expiresAt: toDayInput(resin?.expiresAt),
      batch: resin?.batch ?? "",
      cost: resin?.cost ?? undefined,
      purchaseDate: toDayInput(resin?.purchaseDate),
      notes: resin?.notes ?? "",
      vendorId: resin?.vendorId ?? "",
      locationId: resin?.locationId ?? "",
    },
  });

  // eslint-disable-next-line react-hooks/incompatible-library -- RHF watch is safe here, used only for previews and labels
  const [watchColorHex, watchUnit] = form.watch(["colorHex", "unit"]);
  const unitLabel = resinUnitLabel(watchUnit);

  function onSubmit(values: ResinInput) {
    startTransition(async () => {
      const result = isEditing
        ? await updateResin(resin!.id, values)
        : await createResin(values);

      if (!result.success) {
        toast.error(result.error);
        return;
      }

      toast.success(isEditing ? "Resin updated" : "Resin created");
      form.reset();
      onSuccess();
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem className="col-span-2">
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input placeholder="Resin name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="brand"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Brand</FormLabel>
                <FormControl>
                  <Input placeholder="Brand name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="resinType"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Type</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {RESIN_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="color"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Color Name</FormLabel>
                <FormControl>
                  <Input placeholder="e.g. Clear Grey" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="colorHex"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Color Hex</FormLabel>
                <div className="flex items-center gap-2">
                  <FormControl>
                    <Input placeholder="#000000" {...field} className="flex-1" />
                  </FormControl>
                  <input
                    type="color"
                    value={field.value}
                    onChange={(e) => field.onChange(e.target.value)}
                    className="h-9 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5"
                  />
                  <ColorSwatch hex={watchColorHex || "#000000"} size="md" />
                </div>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="unit"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Measured in</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select unit" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="ML">Millilitres (ml)</SelectItem>
                    <SelectItem value="G">Grams (g)</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="bottleSize"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Bottle Size ({unitLabel})</FormLabel>
                <FormControl>
                  <Input type="number" step="1" min="0" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="usedML"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Used ({unitLabel})</FormLabel>
                <FormControl>
                  <Input type="number" step="0.1" min="0" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="batch"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Batch</FormLabel>
                <FormControl>
                  <Input placeholder="Optional lot / batch number" maxLength={64} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="openedAt"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Opened</FormLabel>
                <FormControl>
                  <Input type="date" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="expiresAt"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Expires</FormLabel>
                <FormControl>
                  <Input type="date" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="vendorId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Vendor</FormLabel>
                <Select
                  onValueChange={(val) => field.onChange(val === "none" ? "" : val)}
                  value={field.value || "none"}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select vendor" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {vendors.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="locationId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Location</FormLabel>
                <Select
                  onValueChange={(val) => field.onChange(val === "none" ? "" : val)}
                  value={field.value || "none"}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select location" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {locations.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="cost"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Cost</FormLabel>
                <FormControl>
                  <Input type="number" step="0.01" min="0" placeholder="0.00" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="purchaseDate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Purchase Date</FormLabel>
                <FormControl>
                  <Input type="date" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="notes"
            render={({ field }) => (
              <FormItem className="col-span-2">
                <FormLabel>Notes</FormLabel>
                <FormControl>
                  <Textarea placeholder="Optional notes" rows={2} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className="flex justify-end gap-2">
          <Button type="submit" disabled={isPending}>
            {isPending ? "Saving..." : isEditing ? "Update" : "Create"}
          </Button>
        </div>
      </form>
    </Form>
  );
}
```

- [ ] **Step 11: Show the unit, batch and expiry in the table**

In `src/app/(app)/resins/_components/resin-columns.tsx`, replace

```tsx
import { ColorSwatch } from "@/components/shared/color-swatch";
```

with

```tsx
import { ColorSwatch } from "@/components/shared/color-swatch";
import { resinExpiryStatus, resinUnitLabel } from "@/lib/resin/resin";
```

and in the same file replace (in `interface ResinRow`)

```ts
  bottleSize: number;
  usedML: number;
```

with

```ts
  unit: "ML" | "G";
  bottleSize: number;
  usedML: number;
  openedAt: Date | string | null;
  expiresAt: Date | string | null;
  batch: string | null;
```

and in the same file replace (in the `name` column cell)

```tsx
        return (
          <div className="flex items-center gap-2">
            <span className="font-medium">{row.original.name}</span>
            <StatusBadge variant={status} />
          </div>
        );
```

with

```tsx
        const expiry = resinExpiryStatus(row.original.expiresAt);
        return (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{row.original.name}</span>
            <StatusBadge variant={status} />
            {expiry === "expired" && <Badge variant="destructive" className="text-xs">Expired</Badge>}
            {expiry === "soon" && <Badge variant="outline" className="text-xs">Expires within 30 days</Badge>}
            {row.original.batch && <span className="text-xs text-muted-foreground">Batch {row.original.batch}</span>}
          </div>
        );
```

and in the same file replace (in the `remaining` column cell)

```tsx
              {remaining.toFixed(0)} ml
```

with

```tsx
              {remaining.toFixed(0)} {resinUnitLabel(row.original.unit)}
```

In `src/app/(app)/resins/_components/resin-table.tsx`, replace (in the `ResinModal` `resin` prop)

```tsx
                colorHex: editResin.colorHex,
                bottleSize: editResin.bottleSize,
                usedML: editResin.usedML,
```

with

```tsx
                colorHex: editResin.colorHex,
                unit: editResin.unit,
                bottleSize: editResin.bottleSize,
                usedML: editResin.usedML,
                openedAt: editResin.openedAt,
                expiresAt: editResin.expiresAt,
                batch: editResin.batch,
```

and in the same file replace (in the `UsageLogDialog`)

```tsx
          itemName={usageResin.name}
          unit="ml"
```

with

```tsx
          itemName={usageResin.name}
          unit={resinUnitLabel(usageResin.unit)}
```

and in the same file replace

```tsx
import { UsageLogDialog } from "@/components/shared/usage-log-dialog";
```

with

```tsx
import { UsageLogDialog } from "@/components/shared/usage-log-dialog";
import { resinUnitLabel } from "@/lib/resin/resin";
```

- [ ] **Step 12: Use the resin's unit on the dashboard and in the usage picker**

In `src/data/dashboard.queries.ts`, replace

```ts
import { prisma } from "@/lib/prisma";
```

with

```ts
import { prisma } from "@/lib/prisma";
import { resinUnitLabel } from "@/lib/resin/resin";
```

and in the same file replace

```ts
  type: "filament" | "resin" | "paint" | "supply";
  colorHex: string;
  remaining: number;
```

with

```ts
  type: "filament" | "resin" | "paint" | "supply";
  colorHex: string;
  /** Display unit of `remaining`/`total` (g, ml, or the supply's own unit). */
  unit: string;
  remaining: number;
```

and in the same file replace (in the `prisma.resin.findMany` select)

```ts
        bottleSize: true,
        usedML: true,
```

with

```ts
        bottleSize: true,
        usedML: true,
        unit: true,
```

and in the same file replace (in the `prisma.supply.findMany` select)

```ts
        totalAmount: true,
        usedAmount: true,
```

with

```ts
        totalAmount: true,
        usedAmount: true,
        unit: true,
```

and in the same file replace (in the filament `lowStockItems.push`)

```ts
        type: "filament",
        colorHex: f.colorHex,
```

with

```ts
        type: "filament",
        colorHex: f.colorHex,
        unit: "g",
```

and in the same file replace (in the resin `lowStockItems.push`)

```ts
        type: "resin",
        colorHex: r.colorHex,
```

with

```ts
        type: "resin",
        colorHex: r.colorHex,
        unit: resinUnitLabel(r.unit),
```

and in the same file replace (in the paint `lowStockItems.push`)

```ts
        type: "paint",
        colorHex: p.colorHex,
```

with

```ts
        type: "paint",
        colorHex: p.colorHex,
        unit: "ml",
```

and in the same file replace (in the supply `lowStockItems.push`)

```ts
        type: "supply",
        colorHex: s.colorHex ?? "#6b7280",
```

with

```ts
        type: "supply",
        colorHex: s.colorHex ?? "#6b7280",
        unit: s.unit,
```

In `src/app/(app)/dashboard/page.tsx`, replace

```tsx
                        {item.type === "filament" ? "g" : "ml"}
```

with

```tsx
                        {item.unit}
```

In `src/data/usage.queries.ts`, replace (in `getAllUserItems`)

```ts
    prisma.resin.findMany({
      where: { userId, archived: false },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
```

with

```ts
    prisma.resin.findMany({
      where: { userId, archived: false },
      select: { id: true, name: true, unit: true },
      orderBy: { name: "asc" },
    }),
```

and in the same file replace

```ts
    ...resins.map((r) => ({ id: r.id, name: r.name, type: "RESIN" as const, unit: "ml" })),
```

with

```ts
    ...resins.map((r) => ({ id: r.id, name: r.name, type: "RESIN" as const, unit: resinUnitLabel(r.unit) })),
```

and in the same file replace

```ts
import { Prisma } from "@prisma/client";
```

with

```ts
import { Prisma } from "@prisma/client";
import { resinUnitLabel } from "@/lib/resin/resin";
```

- [ ] **Step 13: Prove no conversion path and no Shopify code remains**

```bash
grep -rniE "shopify|fetchResins|api/catalog/resins|item\.resinType" src || echo "clean"
grep -rnE "\* ?1000 ?/ ?|density|ml ?(to|->) ?g|g ?(to|->) ?ml" src/lib/resin 'src/app/(app)/resins' || echo "no conversion"
```

Expected: `clean`, then `no conversion`.

- [ ] **Step 14: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- All tests pass. `shopify.test.ts` is gone, and the 4 resin helper tests and 5 resin action tests are new.
- `tsc` is clean.
- Lint: still 9 errors, none in touched files.

Run the protected-path check; it must print nothing.

- [ ] **Step 15: Commit**

```bash
git add -A src/app/api/catalog/resins src/lib/catalog src/lib/resin prisma/schema.prisma prisma/migrations/20261211100000_resin_units \
  src/schemas/resin.schema.ts 'src/app/(app)/resins' src/types/catalog.types.ts src/components/shared/catalog-browser.tsx \
  src/components/shared/autocomplete-input.tsx src/data/dashboard.queries.ts 'src/app/(app)/dashboard/page.tsx' src/data/usage.queries.ts
git commit -m "$(cat <<'EOF'
feat(resin): manual entry only, explicit ml/g unit, opened/expiry, batch

Retires the Shopify resin fetch and the resin catalogue type. Resin gets
an AmountUnit (ML default), opened and expiry dates and a batch; amounts
are labelled by unit and never converted, and usage logs use the
resin's unit. Expired / expiring-soon badges in the table.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Usage safety — idempotency key, item-name snapshot, keep history on delete (FK swap + backfill) [sonnet]

**Model:** sonnet

This task covers spec §4 and acceptance item A13.

Every usage form generates `crypto.randomUUID()` once per dialog open and sends it with the request. The server stores it on the log as `idempotencyKey`, which has a unique constraint on `(userId, idempotencyKey)`. The log row and the stock increment are written in the same array `$transaction`. If the same key comes in a second time, the insert hits a unique violation (`P2002`) and the whole transaction rolls back. The action then returns success, so the stock is deducted only once.

The item foreign keys change from `Cascade` to `SetNull`, so deleting an item keeps its history. New logs snapshot `itemName`, and the migration backfills it for existing rows.

**Files:**
- Create: `prisma/migrations/20261211110000_usage_safety/migration.sql`
- Create: `src/lib/usage/idempotency.ts`, `src/lib/usage/idempotency.test.ts`
- Create: `src/lib/usage/item-name.ts`, `src/lib/usage/item-name.test.ts`
- Create: `src/lib/usage/schema-guard.test.ts`
- Create: `src/app/(app)/usage/actions.test.ts`
- Modify: `prisma/schema.prisma` (model `UsageLog`)
- Modify: `src/schemas/usage-log.schema.ts`
- Modify: `src/app/(app)/usage/actions.ts`
- Modify: `src/app/(app)/{paints,filaments,resins,supplies}/actions.ts` (the `log*Usage` functions)
- Modify: `src/app/(app)/paints/actions.test.ts`, `src/app/(app)/filaments/actions.test.ts`
- Modify: `src/components/shared/usage-log-dialog.tsx`, `src/components/shared/quick-usage-dialog.tsx`
- Modify: `src/app/(app)/{paints,filaments,resins,supplies}/_components/*-table.tsx` (the `UsageLogDialog` `onSubmit` and the delete text)
- Modify: `src/data/usage.queries.ts`, `src/data/dashboard.queries.ts`

**Interfaces:**
- Consumes:
  - `resinUnitLabel` (Task 2);
  - `logPaintUsage(paintId, input)`, `logFilamentUsage`, `logResinUsage`, `logSupplyUsage`, `logBatchUsage(input)`. Their signatures are unchanged; the input now also accepts `idempotencyKey`.
- Produces:
  - `UsageLog.idempotencyKey String? @db.VarChar(64)`, `UsageLog.itemName String? @db.VarChar(128)`, `@@unique([userId, idempotencyKey])`, item relations `onDelete: SetNull`.
  - `usageLogSchema` gains `idempotencyKey?: string` (UUID).
  - `isUniqueViolation(err: unknown): boolean`.
  - `snapshotItemName(name: unknown): string | null`.
  - `batchEntryKey(key: string | undefined, index: number): string | null`.
  - `usageItemName(log: UsageLogNames): string`.
  - `UsageLogDialog` `onSubmit: (amount: number, notes: string | undefined, idempotencyKey: string) => Promise<{ success: boolean; error?: string }>`.

- [ ] **Step 1: Write the schema guard test (fails first)**

Create `src/lib/usage/schema-guard.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function modelBlock(name: string): string {
  const schema = readFileSync(resolve(process.cwd(), "prisma/schema.prisma"), "utf8");
  const start = schema.indexOf(`model ${name} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return schema.slice(start, schema.indexOf("\n}", start));
}

describe("UsageLog keeps history when an item is deleted", () => {
  it("item relations use onDelete: SetNull; the user relation keeps Cascade", () => {
    const block = modelBlock("UsageLog");
    for (const [field, model] of [["filament", "Filament"], ["resin", "Resin"], ["paint", "Paint"], ["supply", "Supply"]]) {
      const line = block.split("\n").find((l) => l.trim().startsWith(`${field} `));
      expect(line, field).toBeDefined();
      expect(line).toContain(`${model}?`);
      expect(line).toContain("onDelete: SetNull");
    }
    const user = block.split("\n").find((l) => l.trim().startsWith("user "));
    expect(user).toContain("onDelete: Cascade");
  });

  it("stores an idempotency key unique per user and an item-name snapshot", () => {
    const block = modelBlock("UsageLog");
    expect(block).toMatch(/idempotencyKey\s+String\?\s+@db\.VarChar\(64\)/);
    expect(block).toMatch(/itemName\s+String\?\s+@db\.VarChar\(128\)/);
    expect(block).toContain("@@unique([userId, idempotencyKey])");
  });
});
```

Run: `npx vitest run src/lib/usage/schema-guard.test.ts`. Expected: FAIL. The relations are still `Cascade`, and the columns do not exist yet.

- [ ] **Step 2: Change the schema**

In `prisma/schema.prisma`, model `UsageLog`, replace

```prisma
  notes     String?  @db.Text
  createdAt DateTime @default(now())
  userId    String

  user       User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  filament   Filament? @relation(fields: [filamentId], references: [id], onDelete: Cascade)
  filamentId String?
  resin      Resin?    @relation(fields: [resinId], references: [id], onDelete: Cascade)
  resinId    String?
  paint      Paint?    @relation(fields: [paintId], references: [id], onDelete: Cascade)
  paintId    String?
  supply     Supply?   @relation(fields: [supplyId], references: [id], onDelete: Cascade)
  supplyId   String?

  @@index([userId])
```

with

```prisma
  notes     String?  @db.Text
  createdAt DateTime @default(now())
  userId    String
  /// Client-generated UUID (one per dialog open). A repeat is "already applied", never a second deduction.
  idempotencyKey String? @db.VarChar(64)
  /// Item name at logging time; shown with "(deleted)" once the item is gone.
  itemName  String?  @db.VarChar(128)

  user       User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  filament   Filament? @relation(fields: [filamentId], references: [id], onDelete: SetNull)
  filamentId String?
  resin      Resin?    @relation(fields: [resinId], references: [id], onDelete: SetNull)
  resinId    String?
  paint      Paint?    @relation(fields: [paintId], references: [id], onDelete: SetNull)
  paintId    String?
  supply     Supply?   @relation(fields: [supplyId], references: [id], onDelete: SetNull)
  supplyId   String?

  @@unique([userId, idempotencyKey])
  @@index([userId])
```

Run: `npx vitest run src/lib/usage/schema-guard.test.ts`. Expected: PASS (2 tests).

- [ ] **Step 3: Write the migration (FK swap, columns, unique index, backfill)**

Create `prisma/migrations/20261211110000_usage_safety/migration.sql`:

```sql
-- Round 3: usage safety.
-- NOT purely additive: the four item foreign keys are dropped and re-created with ON DELETE SET NULL
-- (was CASCADE). No row is changed or removed by the swap. New nullable columns, a unique index that
-- ignores old rows (NULL keys are distinct), and a backfill of the item name from the linked item.

-- DropForeignKey
ALTER TABLE "UsageLog" DROP CONSTRAINT "UsageLog_filamentId_fkey";

-- DropForeignKey
ALTER TABLE "UsageLog" DROP CONSTRAINT "UsageLog_resinId_fkey";

-- DropForeignKey
ALTER TABLE "UsageLog" DROP CONSTRAINT "UsageLog_paintId_fkey";

-- DropForeignKey
ALTER TABLE "UsageLog" DROP CONSTRAINT "UsageLog_supplyId_fkey";

-- AlterTable
ALTER TABLE "UsageLog" ADD COLUMN     "idempotencyKey" VARCHAR(64),
ADD COLUMN     "itemName" VARCHAR(128);

-- CreateIndex
CREATE UNIQUE INDEX "UsageLog_userId_idempotencyKey_key" ON "UsageLog"("userId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "UsageLog" ADD CONSTRAINT "UsageLog_filamentId_fkey" FOREIGN KEY ("filamentId") REFERENCES "Filament"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageLog" ADD CONSTRAINT "UsageLog_resinId_fkey" FOREIGN KEY ("resinId") REFERENCES "Resin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageLog" ADD CONSTRAINT "UsageLog_paintId_fkey" FOREIGN KEY ("paintId") REFERENCES "Paint"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageLog" ADD CONSTRAINT "UsageLog_supplyId_fkey" FOREIGN KEY ("supplyId") REFERENCES "Supply"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: snapshot the current item name on existing logs.
UPDATE "UsageLog" u SET "itemName" = LEFT(f."name", 128) FROM "Filament" f WHERE u."filamentId" = f."id" AND u."itemName" IS NULL;
UPDATE "UsageLog" u SET "itemName" = LEFT(r."name", 128) FROM "Resin" r WHERE u."resinId" = r."id" AND u."itemName" IS NULL;
UPDATE "UsageLog" u SET "itemName" = LEFT(p."name", 128) FROM "Paint" p WHERE u."paintId" = p."id" AND u."itemName" IS NULL;
UPDATE "UsageLog" u SET "itemName" = LEFT(s."name", 128) FROM "Supply" s WHERE u."supplyId" = s."id" AND u."itemName" IS NULL;
```

Record the row count, then run the migration procedure, then check again:

```bash
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc 'SELECT count(*) FROM "UsageLog"'      # before: note the number (5)
DATABASE_URL=$SANDBOX_DB npx prisma migrate deploy
DATABASE_URL=$SANDBOX_DB npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
npx prisma generate
(cd worker && npx prisma generate --schema ../prisma/schema.prisma)
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc 'SELECT count(*), count("itemName") FROM "UsageLog"'
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc "SELECT conname, confdeltype FROM pg_constraint WHERE conrelid = '\"UsageLog\"'::regclass AND contype = 'f' ORDER BY 1"
```

Expected:
- `migrate diff` prints only the two `packages` statements.
- The count is unchanged (`5|5`), and every existing log has a name.
- `UsageLog_userId_fkey|c`; the four item keys show `|n` (SET NULL).

- [ ] **Step 4: Write the failing helper tests**

Create `src/lib/usage/idempotency.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { isUniqueViolation, snapshotItemName, batchEntryKey } from "./idempotency";

describe("isUniqueViolation", () => {
  it("recognises Prisma's P2002 and nothing else", () => {
    expect(isUniqueViolation(Object.assign(new Error("Unique constraint"), { code: "P2002" }))).toBe(true);
    expect(isUniqueViolation(Object.assign(new Error("FK"), { code: "P2003" }))).toBe(false);
    expect(isUniqueViolation(new Error("boom"))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation("P2002")).toBe(false);
  });
});

describe("snapshotItemName", () => {
  it("keeps a real name, cut to the column width", () => {
    expect(snapshotItemName("Abaddon Black")).toBe("Abaddon Black");
    expect(snapshotItemName("x".repeat(200))).toHaveLength(128);
  });

  it("stores nothing for a missing or blank name", () => {
    expect(snapshotItemName(undefined)).toBeNull();
    expect(snapshotItemName(null)).toBeNull();
    expect(snapshotItemName("   ")).toBeNull();
    expect(snapshotItemName(42)).toBeNull();
  });
});

describe("batchEntryKey", () => {
  it("derives a stable per-entry key that fits the column", () => {
    const key = "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10";
    expect(batchEntryKey(key, 0)).toBe(`${key}:0`);
    expect(batchEntryKey(key, 99)!.length).toBeLessThanOrEqual(64);
    expect(batchEntryKey(undefined, 0)).toBeNull();
  });
});
```

Create `src/lib/usage/item-name.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { usageItemName } from "./item-name";

describe("usageItemName", () => {
  it("prefers the live item name", () => {
    expect(usageItemName({ itemName: "Old name", paint: { name: "Abaddon Black" } })).toBe("Abaddon Black");
    expect(usageItemName({ itemName: null, filament: { name: "PLA Basic" } })).toBe("PLA Basic");
  });

  it("falls back to the stored name with (deleted)", () => {
    expect(usageItemName({ itemName: "Abaddon Black", paint: null, filament: null, resin: null, supply: null })).toBe("Abaddon Black (deleted)");
    expect(usageItemName({ itemName: null })).toBe("Unknown item (deleted)");
  });
});
```

Run: `npx vitest run src/lib/usage`. Expected: the two new files FAIL because the modules do not exist; the guard still passes.

- [ ] **Step 5: Implement the helpers**

Create `src/lib/usage/idempotency.ts`:

```ts
/** Column width of UsageLog.itemName. */
const ITEM_NAME_MAX = 128;

/** Prisma unique-constraint violation. On UsageLog the only unique besides the id is (userId, idempotencyKey). */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

/** The item's name at logging time, cut to the column width; null when there is none. */
export function snapshotItemName(name: unknown): string | null {
  if (typeof name !== "string" || name.trim() === "") return null;
  return name.slice(0, ITEM_NAME_MAX);
}

/** One key per batch entry, derived from the dialog's key: "<uuid>:<index>" (≤ 39 chars for ≤ 100 entries). */
export function batchEntryKey(key: string | undefined, index: number): string | null {
  return key ? `${key}:${index}` : null;
}
```

Create `src/lib/usage/item-name.ts`:

```ts
export interface UsageLogNames {
  itemName: string | null;
  filament?: { name: string } | null;
  resin?: { name: string } | null;
  paint?: { name: string } | null;
  supply?: { name: string } | null;
}

/** Live item name, or the stored snapshot marked "(deleted)" once the item link is gone. */
export function usageItemName(log: UsageLogNames): string {
  const live = log.filament?.name ?? log.resin?.name ?? log.paint?.name ?? log.supply?.name;
  if (live) return live;
  return `${log.itemName ?? "Unknown item"} (deleted)`;
}
```

Run: `npx vitest run src/lib/usage`. Expected: PASS (7 tests).

- [ ] **Step 6: Accept the key in the usage schema**

Replace the whole of `src/schemas/usage-log.schema.ts` with:

```ts
import { z } from "zod/v4";

export const usageLogSchema = z.object({
  amount: z.coerce.number().positive("Amount must be positive"),
  notes: z.string().max(512).optional(),
  /** One per dialog open (crypto.randomUUID()). A repeat means "already applied". */
  idempotencyKey: z.uuid().optional(),
});

export type UsageLogInput = z.output<typeof usageLogSchema>;
```

- [ ] **Step 7: Write the failing action tests**

Create `src/app/(app)/usage/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { logBatchUsage } from "./actions";

const KEY = "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10";
const p2002 = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });

beforeEach(() => vi.clearAllMocks());

describe("logBatchUsage", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await logBatchUsage({ entries: [{ itemType: "PAINT", itemId: "p1", amount: 1 }] })).toEqual({ success: false, error: "Unauthorized" });
  });

  it("rejects a malformed key and oversized batches without writing", async () => {
    signedIn("user-1");
    const entry = { itemType: "PAINT", itemId: "p1", amount: 1 };
    expect(await logBatchUsage({ entries: [entry], idempotencyKey: "not-a-uuid" })).toEqual({ success: false, error: "Validation failed" });
    expect(await logBatchUsage({ entries: Array.from({ length: 101 }, () => entry) })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("refuses another user's item without writing", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await logBatchUsage({ entries: [{ itemType: "FILAMENT", itemId: "f-other", amount: 5 }] })).toEqual({ success: false, error: "Filament not found" });
    expect(prismaMock.filament.findFirst).toHaveBeenCalledWith({ where: { id: "f-other", userId: "user-1" } });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("stores a per-entry key, the item name and the resin's own unit", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    prismaMock.resin.findFirst.mockResolvedValue({ id: "r1", name: "Grey Resin", unit: "G" });
    const res = await logBatchUsage({
      idempotencyKey: KEY,
      entries: [{ itemType: "PAINT", itemId: "p1", amount: 2 }, { itemType: "RESIN", itemId: "r1", amount: 30 }],
    });
    expect(res).toEqual({ success: true, data: undefined });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({
      itemType: "PAINT", paintId: "p1", amount: 2, unit: "ml", itemName: "Abaddon Black", idempotencyKey: `${KEY}:0`, userId: "user-1",
    });
    expect(prismaMock.usageLog.create.mock.calls[1][0].data).toMatchObject({
      itemType: "RESIN", resinId: "r1", amount: 30, unit: "g", itemName: "Grey Resin", idempotencyKey: `${KEY}:1`,
    });
    expect(prismaMock.resin.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { usedML: { increment: 30 } } });
  });

  it("returns success without a second deduction when the key was already used", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    const input = { idempotencyKey: KEY, entries: [{ itemType: "PAINT", itemId: "p1", amount: 2 }] };

    expect(await logBatchUsage(input)).toEqual({ success: true, data: undefined });
    // The second submit hits the (userId, idempotencyKey) unique index; Postgres rolls the whole
    // transaction back, so the increment queued next to the insert never lands.
    prismaMock.$transaction.mockRejectedValueOnce(p2002());
    expect(await logBatchUsage(input)).toEqual({ success: true, data: undefined });

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
    expect(prismaMock.usageLog.create.mock.calls.map((c) => c[0].data.idempotencyKey)).toEqual([`${KEY}:0`, `${KEY}:0`]);
    // Every stock write is inside the transaction: nothing is written outside it.
    expect(prismaMock.paint.updateMany).not.toHaveBeenCalled();
  });

  it("still fails on any other error, and on a conflict when no key was sent", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    prismaMock.$transaction.mockRejectedValueOnce(new Error("connection lost"));
    expect(await logBatchUsage({ idempotencyKey: KEY, entries: [{ itemType: "PAINT", itemId: "p1", amount: 2 }] }))
      .toEqual({ success: false, error: "Failed to log usage" });
    prismaMock.$transaction.mockRejectedValueOnce(p2002());
    expect(await logBatchUsage({ entries: [{ itemType: "PAINT", itemId: "p1", amount: 2 }] }))
      .toEqual({ success: false, error: "Failed to log usage" });
  });
});
```

In `src/app/(app)/paints/actions.test.ts`, replace

```ts
import { createPaint } from "./actions";
```

with

```ts
import { createPaint, logPaintUsage } from "./actions";
```

Append to `src/app/(app)/paints/actions.test.ts`:

```ts
describe("logPaintUsage idempotency", () => {
  const KEY = "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10";

  it("stores the key and the item-name snapshot", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    expect(await logPaintUsage("p1", { amount: 1, idempotencyKey: KEY })).toEqual({ success: true, data: undefined });
    expect(prismaMock.paint.findFirst).toHaveBeenCalledWith({ where: { id: "p1", userId: "user-1" } });
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({
      itemType: "PAINT", paintId: "p1", amount: 1, unit: "ml", itemName: "Abaddon Black", idempotencyKey: KEY, userId: "user-1",
    });
    expect(prismaMock.paint.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { usedML: { increment: 1 } } });
  });

  it("returns success without a second deduction when the key was already used", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "p1", name: "Abaddon Black" });
    expect(await logPaintUsage("p1", { amount: 1, idempotencyKey: KEY })).toEqual({ success: true, data: undefined });
    prismaMock.$transaction.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));
    expect(await logPaintUsage("p1", { amount: 1, idempotencyKey: KEY })).toEqual({ success: true, data: undefined });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
    expect(prismaMock.paint.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a key that is not a UUID", async () => {
    signedIn("user-1");
    expect(await logPaintUsage("p1", { amount: 1, idempotencyKey: "1" })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});
```

In `src/app/(app)/filaments/actions.test.ts`, replace

```ts
  it("rejects a non-positive usage amount", async () => {
    signedIn("user-1");
    expect(await logFilamentUsage("f1", { amount: 0 })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
```

with the same test followed by the new one

```ts
  it("rejects a non-positive usage amount", async () => {
    signedIn("user-1");
    expect(await logFilamentUsage("f1", { amount: 0 })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("treats a repeated usage key as already applied", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1", name: "PLA Basic Black" });
    prismaMock.$transaction.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));
    expect(await logFilamentUsage("f1", { amount: 25, idempotencyKey: "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10" }))
      .toEqual({ success: true, data: undefined });
    expect(prismaMock.usageLog.create.mock.calls[0][0].data).toMatchObject({ itemName: "PLA Basic Black", idempotencyKey: "0b6f6a0e-3c1b-4f5e-9a51-6a1d8e9c2f10" });
  });
```

Run: `npx vitest run 'src/app/(app)/usage' 'src/app/(app)/paints/actions.test.ts' 'src/app/(app)/filaments/actions.test.ts'`. Expected: the new tests FAIL. No key or item name is stored yet, a conflict returns `"Failed to log usage"`, and there is no batch size limit.

- [ ] **Step 8: Make the batch action idempotent**

Replace the whole of `src/app/(app)/usage/actions.ts` with:

```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { z } from "zod/v4";
import { batchEntryKey, isUniqueViolation, snapshotItemName } from "@/lib/usage/idempotency";
import { resinUnitLabel } from "@/lib/resin/resin";
import type { ActionResult } from "@/types/api.types";

const batchEntrySchema = z.object({
  itemType: z.enum(["FILAMENT", "RESIN", "PAINT", "SUPPLY"]),
  itemId: z.string().min(1),
  amount: z.coerce.number().positive("Amount must be positive"),
  notes: z.string().max(512).optional(),
});

const batchUsageSchema = z.object({
  entries: z.array(batchEntrySchema).min(1, "At least one entry is required").max(100),
  /** One per dialog open; each entry stores "<key>:<index>". */
  idempotencyKey: z.uuid().optional(),
});

export async function logBatchUsage(input: unknown): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };

  const parsed = batchUsageSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: "Validation failed" };
  }

  const { entries, idempotencyKey } = parsed.data;
  const userId = session.user.id;

  try {
    // Verify ownership of all items and build transaction operations
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const operations: any[] = [];
    const affectedPaths = new Set<string>();

    for (const [index, entry] of entries.entries()) {
      const shared = {
        itemId: entry.itemId,
        amount: entry.amount,
        notes: entry.notes || null,
        idempotencyKey: batchEntryKey(idempotencyKey, index),
        userId,
      };
      switch (entry.itemType) {
        case "FILAMENT": {
          const item = await prisma.filament.findFirst({
            where: { id: entry.itemId, userId },
          });
          if (!item) return { success: false, error: `Filament not found` };

          operations.push(
            prisma.usageLog.create({
              data: { ...shared, itemType: "FILAMENT", filamentId: entry.itemId, unit: "g", itemName: snapshotItemName(item.name) },
            }),
            prisma.filament.update({
              where: { id: entry.itemId },
              data: { usedWeight: { increment: entry.amount } },
            })
          );
          affectedPaths.add("/filaments");
          break;
        }
        case "RESIN": {
          const item = await prisma.resin.findFirst({
            where: { id: entry.itemId, userId },
          });
          if (!item) return { success: false, error: `Resin not found` };

          operations.push(
            prisma.usageLog.create({
              data: { ...shared, itemType: "RESIN", resinId: entry.itemId, unit: resinUnitLabel(item.unit), itemName: snapshotItemName(item.name) },
            }),
            prisma.resin.update({
              where: { id: entry.itemId },
              data: { usedML: { increment: entry.amount } },
            })
          );
          affectedPaths.add("/resins");
          break;
        }
        case "PAINT": {
          const item = await prisma.paint.findFirst({
            where: { id: entry.itemId, userId },
          });
          if (!item) return { success: false, error: `Paint not found` };

          operations.push(
            prisma.usageLog.create({
              data: { ...shared, itemType: "PAINT", paintId: entry.itemId, unit: "ml", itemName: snapshotItemName(item.name) },
            }),
            prisma.paint.update({
              where: { id: entry.itemId },
              data: { usedML: { increment: entry.amount } },
            })
          );
          affectedPaths.add("/paints");
          break;
        }
        case "SUPPLY": {
          const item = await prisma.supply.findFirst({
            where: { id: entry.itemId, userId },
          });
          if (!item) return { success: false, error: `Supply not found` };

          operations.push(
            prisma.usageLog.create({
              data: { ...shared, itemType: "SUPPLY", supplyId: entry.itemId, unit: item.unit, itemName: snapshotItemName(item.name) },
            }),
            prisma.supply.update({
              where: { id: entry.itemId },
              data: { usedAmount: { increment: entry.amount } },
            })
          );
          affectedPaths.add("/supplies");
          break;
        }
      }
    }

    try {
      await prisma.$transaction(operations);
    } catch (err) {
      // Same dialog submitted again: the first submit already committed every entry (all-or-nothing).
      if (!(idempotencyKey && isUniqueViolation(err))) throw err;
    }

    // Revalidate all affected pages
    revalidatePath("/dashboard");
    revalidatePath("/usage");
    for (const path of affectedPaths) {
      revalidatePath(path);
    }

    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Failed to log usage" };
  }
}
```

- [ ] **Step 9: Make the four item actions idempotent**

In each of the four item action files, import the helpers, store the item name and key, and treat a repeated key as already applied. The `revalidatePath` calls move below the `catch`, so a duplicate submission also refreshes the pages.

In `src/app/(app)/paints/actions.ts`, replace

```ts
import { usageLogSchema } from "@/schemas/usage-log.schema";
```

with

```ts
import { usageLogSchema } from "@/schemas/usage-log.schema";
import { isUniqueViolation, snapshotItemName } from "@/lib/usage/idempotency";
```

and in the same file replace (in `logPaintUsage`)

```ts
          unit: "ml",
          notes: parsed.data.notes || null,
          userId: session.user.id,
```

with

```ts
          unit: "ml",
          notes: parsed.data.notes || null,
          itemName: snapshotItemName(existing.name),
          idempotencyKey: parsed.data.idempotencyKey ?? null,
          userId: session.user.id,
```

and in the same file replace (the end of `logPaintUsage`)

```ts
    ]);

    revalidatePath("/paints");
    revalidatePath("/dashboard");
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Failed to log usage" };
  }
}
```

with

```ts
    ]);
  } catch (err) {
    // Same dialog submitted again: already applied, and the rolled-back retry deducted nothing.
    if (!(parsed.data.idempotencyKey && isUniqueViolation(err))) return { success: false, error: "Failed to log usage" };
  }

  revalidatePath("/paints");
  revalidatePath("/dashboard");
  return { success: true, data: undefined };
}
```

In `src/app/(app)/filaments/actions.ts`, replace

```ts
import { usageLogSchema } from "@/schemas/usage-log.schema";
```

with

```ts
import { usageLogSchema } from "@/schemas/usage-log.schema";
import { isUniqueViolation, snapshotItemName } from "@/lib/usage/idempotency";
```

and in the same file replace (in `logFilamentUsage`)

```ts
          unit: "g",
          notes: parsed.data.notes || null,
          userId: session.user.id,
```

with

```ts
          unit: "g",
          notes: parsed.data.notes || null,
          itemName: snapshotItemName(existing.name),
          idempotencyKey: parsed.data.idempotencyKey ?? null,
          userId: session.user.id,
```

and in the same file replace (the end of `logFilamentUsage`)

```ts
    ]);

    revalidatePath("/filaments");
    revalidatePath("/dashboard");
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Failed to log usage" };
  }
}
```

with

```ts
    ]);
  } catch (err) {
    // Same dialog submitted again: already applied, and the rolled-back retry deducted nothing.
    if (!(parsed.data.idempotencyKey && isUniqueViolation(err))) return { success: false, error: "Failed to log usage" };
  }

  revalidatePath("/filaments");
  revalidatePath("/dashboard");
  return { success: true, data: undefined };
}
```

In `src/app/(app)/resins/actions.ts`, replace

```ts
import { usageLogSchema } from "@/schemas/usage-log.schema";
```

with

```ts
import { usageLogSchema } from "@/schemas/usage-log.schema";
import { isUniqueViolation, snapshotItemName } from "@/lib/usage/idempotency";
```

and in the same file replace (in `logResinUsage`)

```ts
          unit: resinUnitLabel(existing.unit),
          notes: parsed.data.notes || null,
          userId: session.user.id,
```

with

```ts
          unit: resinUnitLabel(existing.unit),
          notes: parsed.data.notes || null,
          itemName: snapshotItemName(existing.name),
          idempotencyKey: parsed.data.idempotencyKey ?? null,
          userId: session.user.id,
```

and in the same file replace (the end of `logResinUsage`)

```ts
    ]);

    revalidatePath("/resins");
    revalidatePath("/dashboard");
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Failed to log usage" };
  }
}
```

with

```ts
    ]);
  } catch (err) {
    // Same dialog submitted again: already applied, and the rolled-back retry deducted nothing.
    if (!(parsed.data.idempotencyKey && isUniqueViolation(err))) return { success: false, error: "Failed to log usage" };
  }

  revalidatePath("/resins");
  revalidatePath("/dashboard");
  return { success: true, data: undefined };
}
```

In `src/app/(app)/supplies/actions.ts`, replace

```ts
import { usageLogSchema } from "@/schemas/usage-log.schema";
```

with

```ts
import { usageLogSchema } from "@/schemas/usage-log.schema";
import { isUniqueViolation, snapshotItemName } from "@/lib/usage/idempotency";
```

and in the same file replace (in `logSupplyUsage`)

```ts
          unit: existing.unit,
          notes: parsed.data.notes || null,
          userId: session.user.id,
```

with

```ts
          unit: existing.unit,
          notes: parsed.data.notes || null,
          itemName: snapshotItemName(existing.name),
          idempotencyKey: parsed.data.idempotencyKey ?? null,
          userId: session.user.id,
```

and in the same file replace (the end of `logSupplyUsage`)

```ts
    ]);

    revalidatePath("/supplies");
    revalidatePath("/dashboard");
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Failed to log usage" };
  }
}
```

with

```ts
    ]);
  } catch (err) {
    // Same dialog submitted again: already applied, and the rolled-back retry deducted nothing.
    if (!(parsed.data.idempotencyKey && isUniqueViolation(err))) return { success: false, error: "Failed to log usage" };
  }

  revalidatePath("/supplies");
  revalidatePath("/dashboard");
  return { success: true, data: undefined };
}
```

Do not add a `select` to the `findFirst` calls. The existing tests assert the exact `{ where }` argument.

Run: `npx vitest run 'src/app/(app)'`. Expected: PASS, including every existing usage test. Their mocks return no `name`, so `itemName` is `null`, and `toMatchObject` ignores it.

- [ ] **Step 10: Generate the key once per dialog open**

In `src/components/shared/usage-log-dialog.tsx`, replace

```ts
import { useTransition } from "react";
```

with

```ts
import { useRef, useTransition } from "react";
```

and in the same file replace

```ts
  onSubmit: (amount: number, notes?: string) => Promise<{ success: boolean; error?: string }>;
```

with

```ts
  /** idempotencyKey is generated once per dialog open and reused for retries of the same entry. */
  onSubmit: (amount: number, notes: string | undefined, idempotencyKey: string) => Promise<{ success: boolean; error?: string }>;
```

and in the same file replace

```ts
  function handleSubmit(values: UsageInput) {
    startTransition(async () => {
      const result = await onSubmit(values.amount, values.notes);

      if (!result.success) {
        toast.error(result.error || "Failed to log usage");
        return;
      }

      toast.success("Usage logged successfully");
      form.reset();
      onOpenChange(false);
    });
  }
```

with

```ts
  // The tables mount this dialog per opened item, so one ref = one key per dialog open.
  const keyRef = useRef<string | null>(null);

  function handleSubmit(values: UsageInput) {
    keyRef.current ??= crypto.randomUUID();
    const idempotencyKey = keyRef.current;
    startTransition(async () => {
      const result = await onSubmit(values.amount, values.notes, idempotencyKey);

      if (!result.success) {
        toast.error(result.error || "Failed to log usage");
        return;
      }

      toast.success("Usage logged successfully");
      keyRef.current = null;
      form.reset();
      onOpenChange(false);
    });
  }
```

In `src/components/shared/quick-usage-dialog.tsx`, replace

```ts
import { useState, useTransition } from "react";
```

with

```ts
import { useRef, useState, useTransition } from "react";
```

and in the same file delete the line (`Textarea` is unused)

```ts
import { Textarea } from "@/components/ui/textarea";
```

and in the same file replace

```ts
  const [rows, setRows] = useState<UsageRow[]>([createEmptyRow()]);
  const [isPending, startTransition] = useTransition();

  function updateRow(id: string, updates: Partial<UsageRow>) {
    setRows((prev) =>
```

with

```ts
  const [rows, setRows] = useState<UsageRow[]>([createEmptyRow()]);
  const [isPending, startTransition] = useTransition();
  // One key per dialog open. Any edit to the rows makes it a different submission, so it gets a new key.
  const keyRef = useRef<string | null>(null);

  function updateRow(id: string, updates: Partial<UsageRow>) {
    keyRef.current = null;
    setRows((prev) =>
```

and in the same file replace

```ts
  function removeRow(id: string) {
    setRows((prev) => {
```

with

```ts
  function removeRow(id: string) {
    keyRef.current = null;
    setRows((prev) => {
```

and in the same file replace

```ts
  function addRow() {
    setRows((prev) => [...prev, createEmptyRow()]);
  }

  function resetAndClose() {
    setRows([createEmptyRow()]);
    onOpenChange(false);
  }
```

with

```ts
  function addRow() {
    keyRef.current = null;
    setRows((prev) => [...prev, createEmptyRow()]);
  }

  function resetAndClose() {
    keyRef.current = null;
    setRows([createEmptyRow()]);
    onOpenChange(false);
  }
```

and in the same file replace

```ts
  function handleSubmit() {
    if (!isValid()) return;

    startTransition(async () => {
```

with

```ts
  function handleSubmit() {
    if (!isValid()) return;
    keyRef.current ??= crypto.randomUUID();
    const idempotencyKey = keyRef.current;

    startTransition(async () => {
```

and in the same file replace

```ts
      const result = await logBatchUsage({ entries });
```

with

```ts
      const result = await logBatchUsage({ entries, idempotencyKey });
```

- [ ] **Step 11: Pass the key from the four tables and fix the delete text**

In `src/app/(app)/paints/_components/paint-table.tsx`, replace

```tsx
          onSubmit={async (amount, notes) => {
            const result = await logPaintUsage(usagePaint.id, { amount, notes });
            return result;
```

with

```tsx
          onSubmit={async (amount, notes, idempotencyKey) => {
            const result = await logPaintUsage(usagePaint.id, { amount, notes, idempotencyKey });
            return result;
```

and in the same file replace

```tsx
        description="This will permanently delete this paint and all its usage logs."
```

with

```tsx
        description="This will permanently delete this paint. Its usage history is kept."
```

In `src/app/(app)/filaments/_components/filament-table.tsx`, replace

```tsx
          onSubmit={async (amount, notes) => {
            const result = await logFilamentUsage(usageFilament.id, { amount, notes });
            return result;
```

with

```tsx
          onSubmit={async (amount, notes, idempotencyKey) => {
            const result = await logFilamentUsage(usageFilament.id, { amount, notes, idempotencyKey });
            return result;
```

and in the same file replace

```tsx
        description="This will permanently delete this filament spool and all its usage logs."
```

with

```tsx
        description="This will permanently delete this filament spool. Its usage history is kept."
```

In `src/app/(app)/resins/_components/resin-table.tsx`, replace

```tsx
          onSubmit={async (amount, notes) => {
            const result = await logResinUsage(usageResin.id, { amount, notes });
            return result;
```

with

```tsx
          onSubmit={async (amount, notes, idempotencyKey) => {
            const result = await logResinUsage(usageResin.id, { amount, notes, idempotencyKey });
            return result;
```

and in the same file replace

```tsx
        description="This will permanently delete this resin bottle and all its usage logs."
```

with

```tsx
        description="This will permanently delete this resin bottle. Its usage history is kept."
```

In `src/app/(app)/supplies/_components/supply-table.tsx`, replace

```tsx
          onSubmit={async (amount, notes) => {
            const result = await logSupplyUsage(usageSupply.id, { amount, notes });
            return result;
```

with

```tsx
          onSubmit={async (amount, notes, idempotencyKey) => {
            const result = await logSupplyUsage(usageSupply.id, { amount, notes, idempotencyKey });
            return result;
```

and in the same file replace

```tsx
        description="This will permanently delete this supply and all its usage logs."
```

with

```tsx
        description="This will permanently delete this supply. Its usage history is kept."
```

- [ ] **Step 12: Show "(deleted)" in the history and on the dashboard**

In `src/data/usage.queries.ts`, replace

```ts
import { resinUnitLabel } from "@/lib/resin/resin";
```

with

```ts
import { resinUnitLabel } from "@/lib/resin/resin";
import { usageItemName } from "@/lib/usage/item-name";
```

and in the same file replace

```ts
    itemName:
      log.filament?.name ?? log.resin?.name ?? log.paint?.name ?? log.supply?.name ?? "Unknown",
    amount: log.amount,
```

with

```ts
    itemName: usageItemName(log),
    amount: log.amount,
```

In `src/data/dashboard.queries.ts`, replace

```ts
import { resinUnitLabel } from "@/lib/resin/resin";
```

with

```ts
import { resinUnitLabel } from "@/lib/resin/resin";
import { usageItemName } from "@/lib/usage/item-name";
```

and in the same file replace

```ts
    itemName:
      log.filament?.name ?? log.resin?.name ?? log.paint?.name ?? log.supply?.name ?? "Unknown",
  }));
```

with

```ts
    itemName: usageItemName(log),
  }));
```

Both queries use `include` for the four relations, so `itemName` (a scalar) is already in each row.

- [ ] **Step 13: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- All tests pass.
- `tsc` is clean. Any caller still passing a two-argument `onSubmit` would type-check anyway, because fewer parameters are allowed. Make sure all four tables now pass the key.
- Lint: 9 errors. The `Textarea` warning in `quick-usage-dialog.tsx` is gone.

Then check that every table passes the key:

```bash
grep -rn "onSubmit={async (amount, notes)" src/app || echo "all tables pass the key"
```

Expected: `all tables pass the key`. Run the protected-path check; it must print nothing.

- [ ] **Step 14: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261211110000_usage_safety src/lib/usage src/schemas/usage-log.schema.ts \
  'src/app/(app)/usage/actions.ts' 'src/app/(app)/usage/actions.test.ts' \
  'src/app/(app)/paints/actions.ts' 'src/app/(app)/paints/actions.test.ts' 'src/app/(app)/filaments/actions.ts' 'src/app/(app)/filaments/actions.test.ts' \
  'src/app/(app)/resins/actions.ts' 'src/app/(app)/supplies/actions.ts' \
  src/components/shared/usage-log-dialog.tsx src/components/shared/quick-usage-dialog.tsx \
  'src/app/(app)/paints/_components/paint-table.tsx' 'src/app/(app)/filaments/_components/filament-table.tsx' \
  'src/app/(app)/resins/_components/resin-table.tsx' 'src/app/(app)/supplies/_components/supply-table.tsx' \
  src/data/usage.queries.ts src/data/dashboard.queries.ts
git commit -m "$(cat <<'EOF'
feat(usage): idempotent usage logging, keep history on delete

Usage dialogs send one UUID per open; a repeat hits the (userId,
idempotencyKey) unique index, rolls back and is reported as success, so
stock is deducted once. Item FKs move from Cascade to SetNull, logs
snapshot itemName (backfilled), and history shows "(deleted)".

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Filament match-review — `/filaments/link` and `Filament.catalogueLinkDismissedAt` [sonnet]

**Model:** sonnet

Spec §5.1. Same pattern as `/paints/link`. Suggestions need all of these to match:
- normalised brand;
- the app material (`toAppMaterial` of the OFD material);
- normalised colour name (inventory `color` ↔ OFD product name);
- equal diameter;
- equal net weight, when both weights are known.

The owner confirms or skips each suggestion; nothing is linked silently. UNLISTED variants and products are refused.

Performance note: the sandbox has 25,535 FILAMENT products, each with one variant (one OFD product = one spool). The query loads them all with a narrow select and does the matching in memory. Paint link already does the same with 5.4k products. This runs only on the review page, and only when the user has at least one unlinked, undismissed filament.

**Files:**
- Create: `prisma/migrations/20261211120000_filament_link_dismissal/migration.sql`
- Create: `src/lib/catalogue/filament-match.ts`, `src/lib/catalogue/filament-match.test.ts`
- Create: `src/app/(app)/filaments/link/actions.ts`, `src/app/(app)/filaments/link/actions.test.ts`
- Create: `src/app/(app)/filaments/link/page.tsx`, `src/app/(app)/filaments/link/_components/filament-link-review.tsx`
- Modify: `prisma/schema.prisma` (model `Filament`)
- Modify: `src/data/catalogue.queries.ts`, `src/data/catalogue.queries.test.ts`
- Modify: `src/app/(app)/filaments/actions.ts` (`updateFilament`: clear the dismissal when a link is set)
- Modify: `src/app/(app)/filaments/_components/filament-table.tsx` (header button)

**Interfaces:**
- Consumes:
  - `normaliseBrand` and `normaliseName` from `src/lib/catalogue/match.ts`;
  - `toAppMaterial`;
  - the `ownPaint` pattern from `paints/link/actions.ts`.
- Produces:
  - `Filament.catalogueLinkDismissedAt DateTime?`;
  - `suggestFilamentMatches(filaments, catalogue): FilamentMatchSuggestion[]`;
  - the types `FilamentMatchCandidate` and `FilamentMatchSuggestion`;
  - `getFilamentLinkSuggestions(userId)`;
  - `linkFilamentToVariant(filamentId, variantId)`;
  - `dismissFilamentLink(filamentId)`;
  - route `/filaments/link`.

- [ ] **Step 1: Schema and migration**

In `prisma/schema.prisma`, model `Filament`, replace

```prisma
  /// Optional link to a catalogue spool (FILAMENT product). Set only when the user picks one; never by sync.
  catalogueVariantId String?
```

with

```prisma
  /// Optional link to a catalogue spool (FILAMENT product). Set only when the user picks one; never by sync.
  catalogueVariantId       String?
  /// Set when the owner skipped catalogue matching for this filament.
  catalogueLinkDismissedAt DateTime?
```

Create `prisma/migrations/20261211120000_filament_link_dismissal/migration.sql`:

```sql
-- Round 3: filament match-review. Additive.

-- AlterTable
ALTER TABLE "Filament" ADD COLUMN     "catalogueLinkDismissedAt" TIMESTAMP(3);
```

Then run the migration procedure from the header:
- `migrate deploy` on the sandbox;
- `migrate diff`, which should print only the `packages` lines;
- `prisma generate` for the app and the worker.

- [ ] **Step 2: Write the failing matcher test**

Create `src/lib/catalogue/filament-match.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { suggestFilamentMatches, type FilamentCatalogueEntry } from "./filament-match";

const spool = {
  id: "f1", name: "Prusament PLA Galaxy Black", brand: "Prusament", material: "PLA", color: "Galaxy Black",
  colorHex: "#1C1C1C", diameter: 1.75, spoolWeight: 1000,
};

function entry(over: Partial<FilamentCatalogueEntry>): FilamentCatalogueEntry {
  return {
    variantId: "v1", productName: "Galaxy Black", brandName: "Prusament", rangeName: "PLA", material: "PLA",
    label: "1 kg · 1.75 mm", colorHex: "#1E1E1E", diameterMm: 1.75, netWeightG: 1000, ...over,
  };
}

describe("suggestFilamentMatches", () => {
  it("matches on brand, material, colour name, diameter and weight", () => {
    const res = suggestFilamentMatches([spool], [entry({})]);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ filamentId: "f1", filamentName: spool.name, filamentColorHex: "#1C1C1C" });
    expect(res[0].candidates.map((c) => c.variantId)).toEqual(["v1"]);
  });

  it("ignores case, spacing and punctuation in brand and colour", () => {
    const res = suggestFilamentMatches([{ ...spool, brand: "PRUSAMENT", color: "galaxy-black" }], [entry({})]);
    expect(res[0].candidates).toHaveLength(1);
  });

  it("maps the OFD material onto the app material (PLA+ is PLA)", () => {
    const res = suggestFilamentMatches([spool], [entry({ material: "PLA+" })]);
    expect(res[0].candidates[0].material).toBe("PLA+");
  });

  it.each([
    ["another brand", { brandName: "Hatchbox" }],
    ["another material", { material: "PETG" }],
    ["another colour", { productName: "Galaxy Purple" }],
    ["another diameter", { diameterMm: 2.85 }],
    ["an unknown diameter", { diameterMm: null }],
    ["another known weight", { netWeightG: 2000 }],
  ])("does not suggest %s", (_label, over) => {
    expect(suggestFilamentMatches([spool], [entry(over)])).toEqual([]);
  });

  it("accepts an unknown catalogue weight", () => {
    expect(suggestFilamentMatches([spool], [entry({ netWeightG: null })])[0].candidates).toHaveLength(1);
  });

  it("accepts any size when the spool weight is not known", () => {
    expect(suggestFilamentMatches([{ ...spool, spoolWeight: 0 }], [entry({ netWeightG: 2000 })])[0].candidates).toHaveLength(1);
  });

  it("ranks the exact material first and keeps at most five candidates", () => {
    const many = [
      entry({ variantId: "plus", material: "PLA+", rangeName: "A" }),
      ...Array.from({ length: 6 }, (_, i) => entry({ variantId: `v${i}`, rangeName: `R${i}` })),
    ];
    const c = suggestFilamentMatches([spool], many)[0].candidates;
    expect(c).toHaveLength(5);
    expect(c[0].variantId).toBe("v0");
    expect(c.map((x) => x.variantId)).not.toContain("plus");
  });

  it("skips filaments with no candidate", () => {
    expect(suggestFilamentMatches([spool], [])).toEqual([]);
  });
});
```

Run: `npx vitest run src/lib/catalogue/filament-match.test.ts`. Expected: FAIL (the module does not exist).

- [ ] **Step 3: Implement the matcher**

Create `src/lib/catalogue/filament-match.ts`:

```ts
import { normaliseBrand, normaliseName } from "./match";
import { toAppMaterial } from "./ofd-material";

export interface FilamentCatalogueEntry {
  variantId: string;
  /** OFD product name = the colour name. */
  productName: string;
  brandName: string;
  rangeName: string | null;
  /** Raw OFD material (PLA, PLA+, PETG-CF, …). */
  material: string | null;
  label: string | null;
  colorHex: string | null;
  diameterMm: number | null;
  netWeightG: number | null;
}

export type FilamentMatchCandidate = Pick<
  FilamentCatalogueEntry,
  "variantId" | "productName" | "brandName" | "rangeName" | "material" | "label" | "colorHex"
>;

export interface FilamentMatchSuggestion {
  filamentId: string;
  filamentName: string;
  filamentBrand: string;
  filamentMaterial: string;
  filamentColorHex: string;
  candidates: FilamentMatchCandidate[];
}

interface OwnedFilament {
  id: string;
  name: string;
  brand: string;
  material: string;
  color: string;
  colorHex: string;
  diameter: number;
  spoolWeight: number;
}

const MAX_CANDIDATES = 5;

function sameNumber(a: number, b: number, tolerance: number): boolean {
  return Math.abs(a - b) < tolerance;
}

/**
 * Proposes catalogue spools for unlinked filaments. A candidate must share the normalised brand,
 * the app material, the normalised colour name and the diameter; the net weight must match when
 * both sides know it. Exact OFD material ranks first. Never links anything by itself.
 */
export function suggestFilamentMatches(filaments: OwnedFilament[], catalogue: FilamentCatalogueEntry[]): FilamentMatchSuggestion[] {
  const byKey = new Map<string, FilamentCatalogueEntry[]>();
  for (const c of catalogue) {
    const key = `${normaliseBrand(c.brandName)}|${toAppMaterial(c.material).toLowerCase()}|${normaliseName(c.productName)}`;
    const list = byKey.get(key);
    if (list) list.push(c);
    else byKey.set(key, [c]);
  }

  const out: FilamentMatchSuggestion[] = [];
  for (const f of filaments) {
    const key = `${normaliseBrand(f.brand)}|${f.material.toLowerCase()}|${normaliseName(f.color)}`;
    // Case-insensitive but punctuation-sensitive: normaliseName would turn "PLA+" into "pla".
    const exactMaterial = f.material.trim().toLowerCase();
    const candidates = (byKey.get(key) ?? [])
      .filter((c) => c.diameterMm != null && sameNumber(c.diameterMm, f.diameter, 0.01))
      .filter((c) => c.netWeightG == null || !(f.spoolWeight > 0) || sameNumber(c.netWeightG, f.spoolWeight, 1))
      .map((c) => ({ c, exact: (c.material ?? "").trim().toLowerCase() === exactMaterial }))
      .sort((a, b) =>
        a.exact !== b.exact ? (a.exact ? -1 : 1) : (a.c.rangeName ?? "").localeCompare(b.c.rangeName ?? "") || a.c.variantId.localeCompare(b.c.variantId),
      )
      .slice(0, MAX_CANDIDATES)
      .map(({ c }) => ({
        variantId: c.variantId, productName: c.productName, brandName: c.brandName, rangeName: c.rangeName,
        material: c.material, label: c.label, colorHex: c.colorHex,
      }));
    if (candidates.length === 0) continue;
    out.push({
      filamentId: f.id, filamentName: f.name, filamentBrand: f.brand, filamentMaterial: f.material,
      filamentColorHex: f.colorHex, candidates,
    });
  }
  return out;
}
```

Run: `npx vitest run src/lib/catalogue/filament-match.test.ts`. Expected: PASS (13 tests).

- [ ] **Step 4: Write the failing query test**

In `src/data/catalogue.queries.test.ts`, replace

```ts
import { resolveCatalogueVariantId, searchCataloguePaints, searchCatalogueFilaments, getPaintLinkSuggestions } from "./catalogue.queries";
```

with

```ts
import {
  resolveCatalogueVariantId, searchCataloguePaints, searchCatalogueFilaments, getPaintLinkSuggestions, getFilamentLinkSuggestions,
} from "./catalogue.queries";
```

Append to `src/data/catalogue.queries.test.ts`:

```ts
describe("getFilamentLinkSuggestions", () => {
  it("does not query the catalogue when the user has no candidate filaments", async () => {
    prismaMock.filament.findMany.mockResolvedValue([]);
    expect(await getFilamentLinkSuggestions("user-1")).toEqual([]);
    expect(prismaMock.catalogueProduct.findMany).not.toHaveBeenCalled();
  });

  it("only reads the user's unlinked, undismissed filaments and listed FILAMENT spools", async () => {
    prismaMock.filament.findMany.mockResolvedValue([
      { id: "f1", name: "Galaxy Black", brand: "Prusament", material: "PLA", color: "Galaxy Black", colorHex: "#1C1C1C", diameter: 1.75, spoolWeight: 1000 },
    ]);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      {
        name: "Galaxy Black", material: "PLA", brand: { name: "Prusament" }, range: { name: "PLA" },
        variants: [{ id: "v1", label: "1 kg · 1.75 mm", colorHex: "#1E1E1E", diameterMm: 1.75, netWeightG: 1000 }],
      },
    ]);
    const res = await getFilamentLinkSuggestions("user-1");
    expect(prismaMock.filament.findMany.mock.calls[0][0].where).toEqual({
      userId: "user-1", archived: false, catalogueVariantId: null, catalogueLinkDismissedAt: null,
    });
    expect(prismaMock.catalogueProduct.findMany.mock.calls[0][0].where).toEqual({ kind: "FILAMENT", status: { not: "UNLISTED" } });
    expect(prismaMock.catalogueProduct.findMany.mock.calls[0][0].select.variants.where).toEqual({ status: { not: "UNLISTED" } });
    expect(res[0].candidates.map((c) => c.variantId)).toEqual(["v1"]);
  });
});
```

Run: `npx vitest run src/data/catalogue.queries.test.ts`. Expected: FAIL, because `getFilamentLinkSuggestions` is not exported.

- [ ] **Step 5: Implement the query**

In `src/data/catalogue.queries.ts`, replace

```ts
import { suggestPaintMatches, type PaintMatchSuggestion } from "@/lib/catalogue/match";
```

with

```ts
import { suggestPaintMatches, type PaintMatchSuggestion } from "@/lib/catalogue/match";
import { suggestFilamentMatches, type FilamentMatchSuggestion } from "@/lib/catalogue/filament-match";
```

Append to `src/data/catalogue.queries.ts`:

```ts
/** Match-review for filaments: the user's unlinked, undismissed spools against listed OFD spools. */
export async function getFilamentLinkSuggestions(userId: string): Promise<FilamentMatchSuggestion[]> {
  const filaments = await prisma.filament.findMany({
    where: { userId, archived: false, catalogueVariantId: null, catalogueLinkDismissedAt: null },
    select: { id: true, name: true, brand: true, material: true, color: true, colorHex: true, diameter: true, spoolWeight: true },
    orderBy: [{ brand: "asc" }, { name: "asc" }],
    take: 500,
  });
  if (filaments.length === 0) return [];

  // ~25k rows (one OFD product = one spool); narrow select, review page only.
  const products = await prisma.catalogueProduct.findMany({
    where: { kind: "FILAMENT", status: { not: "UNLISTED" } },
    select: {
      name: true,
      material: true,
      brand: { select: { name: true } },
      range: { select: { name: true } },
      variants: {
        where: { status: { not: "UNLISTED" } },
        orderBy: { id: "asc" },
        take: 1,
        select: { id: true, label: true, colorHex: true, diameterMm: true, netWeightG: true },
      },
    },
  });
  const catalogue = products.flatMap((p) => {
    const v = p.variants[0];
    return v
      ? [{
          variantId: v.id, productName: p.name, brandName: p.brand.name, rangeName: p.range?.name ?? null, material: p.material,
          label: v.label, colorHex: v.colorHex, diameterMm: v.diameterMm, netWeightG: v.netWeightG,
        }]
      : [];
  });
  return suggestFilamentMatches(filaments, catalogue);
}
```

Run: `npx vitest run src/data/catalogue.queries.test.ts`. Expected: PASS.

- [ ] **Step 6: Write the failing action tests**

Create `src/app/(app)/filaments/link/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { linkFilamentToVariant, dismissFilamentLink } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("linkFilamentToVariant", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await linkFilamentToVariant("f1", "v1")).toEqual({ success: false, error: "Unauthorized" });
  });

  it("refuses another user's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await linkFilamentToVariant("f-other", "v1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.findFirst).toHaveBeenCalledWith({ where: { id: "f-other", userId: "user-1" }, select: { id: true } });
    expect(prismaMock.productVariant.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.filament.updateMany).not.toHaveBeenCalled();
  });

  it("refuses an UNLISTED variant or product and any non-FILAMENT variant", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await linkFilamentToVariant("f1", "v-paint")).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({
      id: "v-paint",
      status: { not: "UNLISTED" },
      product: { kind: "FILAMENT", status: { not: "UNLISTED" } },
    });
    expect(prismaMock.filament.updateMany).not.toHaveBeenCalled();
  });

  it("links only the catalogue column, scoped to the owner, and clears a dismissal", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 1 });
    expect(await linkFilamentToVariant("f1", "v1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.filament.updateMany).toHaveBeenCalledWith({
      where: { id: "f1", userId: "user-1" },
      data: { catalogueVariantId: "v1", catalogueLinkDismissedAt: null },
    });
  });

  it("reports not found when updateMany touches no rows", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 0 });
    expect(await linkFilamentToVariant("f1", "v1")).toEqual({ success: false, error: "Not found" });
  });

  it("rejects malformed ids without touching the database", async () => {
    signedIn("user-1");
    expect(await linkFilamentToVariant("x".repeat(65), "v1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.findFirst).not.toHaveBeenCalled();
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    expect(await linkFilamentToVariant("f1", 7 as unknown as string)).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.productVariant.findFirst).not.toHaveBeenCalled();
  });
});

describe("dismissFilamentLink", () => {
  it("records the dismissal for the owner's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.filament.updateMany.mockResolvedValue({ count: 1 });
    expect(await dismissFilamentLink("f1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.filament.updateMany.mock.calls[0][0]).toEqual({
      where: { id: "f1", userId: "user-1" },
      data: { catalogueLinkDismissedAt: expect.any(Date) },
    });
  });

  it("refuses another user's filament", async () => {
    signedIn("user-1");
    prismaMock.filament.findFirst.mockResolvedValue(null);
    expect(await dismissFilamentLink("f-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.filament.updateMany).not.toHaveBeenCalled();
  });
});
```

Run: `npx vitest run 'src/app/(app)/filaments/link'`. Expected: FAIL (the module does not exist).

- [ ] **Step 7: Implement the actions**

Create `src/app/(app)/filaments/link/actions.ts`:

```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

function isValidId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}

async function ownFilament(
  filamentId: string,
): Promise<{ error: "Unauthorized" | "Not found" } | { filament: { id: string }; userId: string }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };
  if (!isValidId(filamentId)) return { error: "Not found" };
  const filament = await prisma.filament.findFirst({ where: { id: filamentId, userId: session.user.id }, select: { id: true } });
  if (!filament) return { error: "Not found" };
  return { filament, userId: session.user.id };
}

export async function linkFilamentToVariant(filamentId: string, variantId: string): Promise<ActionResult> {
  const owned = await ownFilament(filamentId);
  if ("error" in owned) return { success: false, error: owned.error };
  if (!isValidId(variantId)) return { success: false, error: "Catalogue item not found" };
  const variant = await prisma.productVariant.findFirst({
    where: { id: variantId, status: { not: "UNLISTED" }, product: { kind: "FILAMENT", status: { not: "UNLISTED" } } },
    select: { id: true },
  });
  if (!variant) return { success: false, error: "Catalogue item not found" };

  const result = await prisma.filament.updateMany({
    where: { id: filamentId, userId: owned.userId },
    data: { catalogueVariantId: variant.id, catalogueLinkDismissedAt: null },
  });
  if (result.count === 0) return { success: false, error: "Not found" };
  revalidatePath("/filaments/link");
  revalidatePath("/filaments");
  return { success: true, data: undefined };
}

export async function dismissFilamentLink(filamentId: string): Promise<ActionResult> {
  const owned = await ownFilament(filamentId);
  if ("error" in owned) return { success: false, error: owned.error };
  const result = await prisma.filament.updateMany({
    where: { id: filamentId, userId: owned.userId },
    data: { catalogueLinkDismissedAt: new Date() },
  });
  if (result.count === 0) return { success: false, error: "Not found" };
  revalidatePath("/filaments/link");
  return { success: true, data: undefined };
}
```

Run: `npx vitest run 'src/app/(app)/filaments/link'`. Expected: PASS (8 tests).

- [ ] **Step 8: Clear the dismissal when the edit form sets a link**

In `src/app/(app)/filaments/actions.ts`, `updateFilament`, replace

```ts
        locationId: parsed.data.locationId || null,
        catalogueVariantId: variant.id,
      },
    });
    if (count === 0) return { success: false, error: "Not found" };
```

with

```ts
        locationId: parsed.data.locationId || null,
        catalogueVariantId: variant.id,
        ...(variant.id ? { catalogueLinkDismissedAt: null } : {}),
      },
    });
    if (count === 0) return { success: false, error: "Not found" };
```

Note that `createFilament` has the same `catalogueVariantId: variant.id` line but no `count` check, so the replacement above only matches `updateFilament`. A new filament starts with no dismissal anyway.

- [ ] **Step 9: Page and review component**

Create `src/app/(app)/filaments/link/page.tsx`:

```tsx
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { getFilamentLinkSuggestions } from "@/data/catalogue.queries";
import { FilamentLinkReview } from "./_components/filament-link-review";

export const dynamic = "force-dynamic";

export default async function FilamentLinkPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const suggestions = await getFilamentLinkSuggestions(session.user.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Match filaments to the catalogue"
        description="Confirm which catalogue spool each of your filaments is. Suggestions need the same brand, material, colour name, diameter and (when known) weight. Nothing is linked until you choose, and your own names, colours and prices are never changed."
      />
      <FilamentLinkReview suggestions={suggestions} />
    </div>
  );
}
```

Create `src/app/(app)/filaments/link/_components/filament-link-review.tsx`:

```tsx
"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ColorSwatch } from "@/components/shared/color-swatch";
import type { FilamentMatchSuggestion } from "@/lib/catalogue/filament-match";
import { linkFilamentToVariant, dismissFilamentLink } from "../actions";

export function FilamentLinkReview({ suggestions }: { suggestions: FilamentMatchSuggestion[] }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const [isPending, startTransition] = useTransition();
  const remaining = suggestions.filter((s) => !done.has(s.filamentId));

  function finish(filamentId: string) {
    setDone((d) => new Set(d).add(filamentId));
  }

  function link(filamentId: string, variantId: string) {
    startTransition(async () => {
      const res = await linkFilamentToVariant(filamentId, variantId);
      if (res.success) finish(filamentId);
      else toast.error(res.error);
    });
  }

  function skip(filamentId: string) {
    startTransition(async () => {
      const res = await dismissFilamentLink(filamentId);
      if (res.success) finish(filamentId);
      else toast.error(res.error);
    });
  }

  if (remaining.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No suggestions left. Filaments you add from the catalogue are linked automatically.
      </p>
    );
  }

  return (
    <ul className="space-y-3">
      {remaining.map((s) => (
        <li key={s.filamentId} className="rounded-lg border p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <ColorSwatch hex={s.filamentColorHex} size="md" />
            <span className="font-medium">{s.filamentName}</span>
            <span className="text-sm text-muted-foreground">
              {s.filamentBrand} · {s.filamentMaterial}
            </span>
            <Button variant="ghost" size="sm" className="ml-auto" disabled={isPending} onClick={() => skip(s.filamentId)}>
              Skip
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {s.candidates.map((c) => (
              <Button key={c.variantId} variant="outline" size="sm" disabled={isPending} onClick={() => link(s.filamentId, c.variantId)}>
                {c.colorHex && <ColorSwatch hex={c.colorHex} size="sm" className="mr-2" />}
                {c.brandName} · {c.rangeName ?? "—"} · {c.productName}
                {c.label && <span className="ml-1 text-muted-foreground">({c.label})</span>}
                {c.material && c.material.toUpperCase() !== s.filamentMaterial.toUpperCase() && (
                  <Badge variant="secondary" className="ml-2 text-[10px]">{c.material}</Badge>
                )}
              </Button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
```

- [ ] **Step 10: Header button on the filaments table**

In `src/app/(app)/filaments/_components/filament-table.tsx`, replace

```tsx
import { useRouter, usePathname, useSearchParams } from "next/navigation";
```

with

```tsx
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
```

and in the same file replace

```tsx
      <PageHeader title="Filaments" description="Manage your 3D printing filament inventory">
        <Button
```

with

```tsx
      <PageHeader title="Filaments" description="Manage your 3D printing filament inventory">
        <Button variant="outline" size="sm" asChild>
          <Link href="/filaments/link">Match to catalogue</Link>
        </Button>
        <Button
```

- [ ] **Step 11: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected: all tests pass, `tsc` is clean, lint shows 9 errors. Run the protected-path check; it must print nothing.

- [ ] **Step 12: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261211120000_filament_link_dismissal src/lib/catalogue/filament-match.ts src/lib/catalogue/filament-match.test.ts \
  src/data/catalogue.queries.ts src/data/catalogue.queries.test.ts 'src/app/(app)/filaments/link' 'src/app/(app)/filaments/actions.ts' \
  'src/app/(app)/filaments/_components/filament-table.tsx'
git commit -m "$(cat <<'EOF'
feat(filaments): match-review against the catalogue

/filaments/link suggests OFD spools by normalised brand, app material,
colour name, diameter and (when known) net weight. The owner confirms or
skips; UNLISTED variants and products are refused. Adds
Filament.catalogueLinkDismissedAt.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: App colour library — OKLab, families, bands, specialty classes, matching (golden vectors) [sonnet]

**Model:** sonnet (opus reviews). The maths and the boundary rules must be exact, and Task 6 copies them.

This task covers spec §1.1. The library lives in `src/lib/colour/` and is pure: no I/O and no Prisma.

The hue bounds below are fixed here, as the spec asks, and pinned by tests. All bounds are in OKLCh degrees, with the lower bound included:
- pink: `h ≥ 335` or `h < 15`
- red: `15 ≤ h < 45`
- orange: `45 ≤ h < 75`
- yellow: `75 ≤ h < 115`
- green: `115 ≤ h < 165`
- teal: `165 ≤ h < 215`
- blue: `215 ≤ h < 280`
- purple: `280 ≤ h < 335`

Two rules override the hue:
- **brown** replaces red and orange when `L < 0.55`.
- **Neutrals** apply when `C < 0.04`: black if `L < 0.30`, white if `L ≥ 0.85`, otherwise grey.

Hue is defined as `0` when `C < 1e-4`, so that pure greys are deterministic.

These rules leave exactly 29 reachable cells:
- red and orange exist only in mid and light;
- brown exists only in dark and mid;
- black is always dark and white is always light;
- grey covers all three bands.

**Files:**
- Create: `src/lib/colour/oklab.ts`, `src/lib/colour/oklab.test.ts`
- Create: `src/lib/colour/classify.ts`, `src/lib/colour/classify.test.ts`
- Create: `src/lib/colour/specialty.ts`, `src/lib/colour/specialty.test.ts`
- Create: `src/lib/colour/match.ts`, `src/lib/colour/match.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `Oklab {L,a,b}` and `Oklch {L,C,h}`;
  - `isHexColour`, `hexToOklab(hex) → Oklab | null`, `oklabToOklch`, `oklchToOklab`, `deltaE`;
  - `COLOUR_FAMILIES` / `ColourFamily`, `LIGHTNESS_BANDS` / `LightnessBand`, `colourFamily(oklch)`, `lightnessBand(L)`;
  - `MATCH_BANDS`, `MatchBand`, `matchBand(dE)`;
  - `COLOUR_CELLS`, `ColourCell`, `cellKey`, `cellCentre`, `cellLabel`;
  - `SPECIALTY_CLASSES` / `SpecialtyClass`, `TRANSLUCENT_TYPES`, `NONE_TYPES`, `catalogueSpecialtyClass`, `finishSpecialtyClass`, `paintSpecialtyClass`;
  - `canMatch`, `rankColourMatches`, `nearestColour`, `ColourMatch`.
- Tasks 7–10 consume all of these. Task 6 mirrors `hexToOklab`, `oklabToOklch`, `colourFamily` and `lightnessBand` in the worker.

- [ ] **Step 1: Write the failing OKLab test (golden vectors)**

Create `src/lib/colour/oklab.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { hexToOklab, oklabToOklch, oklchToOklab, deltaE, isHexColour } from "./oklab";
import { colourFamily, lightnessBand } from "./classify";

/**
 * Golden vectors: hex → OKLab L, a, b, OKLCh C, h, family, band. Tolerance 1e-4.
 * The SAME table is in worker/src/catalogue/colour.test.ts; keep the two identical.
 */
const GOLDEN: [string, number, number, number, number, number, string, string][] = [
  ["#000000", 0, 0, 0, 0, 0, "black", "dark"],
  ["#FFFFFF", 1, 0, 0, 0, 0, "white", "light"],
  ["#808080", 0.599871, 0, 0, 0, 0, "grey", "mid"],
  ["#FF0000", 0.627955, 0.224863, 0.125846, 0.257683, 29.233885, "red", "mid"],
  ["#00FF00", 0.86644, -0.233888, 0.179498, 0.294827, 142.495339, "green", "light"],
  ["#0000FF", 0.452014, -0.032457, -0.311528, 0.313214, 264.052021, "blue", "mid"],
  ["#FFFF00", 0.967983, -0.071369, 0.19857, 0.211006, 109.769232, "yellow", "light"],
  ["#00FFFF", 0.905399, -0.149444, -0.039398, 0.15455, 194.768948, "teal", "light"],
  ["#FF00FF", 0.701674, 0.274566, -0.169156, 0.322491, 328.363418, "purple", "light"],
  ["#FFA500", 0.792688, 0.056611, 0.161385, 0.171026, 70.66992, "orange", "light"],
  ["#8B4513", 0.470784, 0.070809, 0.08696, 0.112142, 50.845224, "brown", "mid"],
  ["#231F20", 0.24419, 0.00638, 0.000066, 0.00638, 0.593624, "black", "dark"],
  ["#0D407F", 0.378022, -0.027512, -0.115424, 0.118658, 256.593558, "blue", "dark"],
  ["#E8B5CE", 0.826229, 0.065552, -0.014309, 0.067095, 347.686132, "pink", "light"],
  ["#FFC0CB", 0.867738, 0.07298, 0.009071, 0.073542, 7.085514, "pink", "light"],
  ["#800080", 0.420914, 0.164704, -0.101472, 0.193453, 328.363418, "purple", "dark"],
  ["#008080", 0.543123, -0.089647, -0.023634, 0.09271, 194.768948, "teal", "mid"],
  ["#9A1115", 0.438881, 0.150416, 0.076518, 0.16876, 26.962663, "brown", "dark"],
  ["#DC143C", 0.571189, 0.208438, 0.076225, 0.221938, 20.087367, "red", "mid"],
  ["#2F4F4F", 0.402963, -0.036306, -0.010245, 0.037724, 195.757696, "grey", "dark"],
  ["#A32F26", 0.481604, 0.134885, 0.073519, 0.153619, 28.59261, "brown", "mid"],
  ["#3D3E3D", 0.362532, -0.001782, 0.001223, 0.002161, 145.530794, "grey", "dark"],
];

/** ΔE samples: [from, to, ΔE]. */
const DELTA_E: [string, string, number][] = [
  ["#FF0000", "#FE0000", 0.002019],
  ["#FF0000", "#F00000", 0.03045],
  ["#FF0000", "#E00000", 0.063329],
  ["#FF0000", "#DC143C", 0.077165],
  ["#FF0000", "#C00000", 0.130462],
  ["#000000", "#FFFFFF", 1],
  ["#0D407F", "#0F4585", 0.017147],
  ["#0D407F", "#1B4F8F", 0.051304],
  ["#0D407F", "#2A5C9E", 0.097138],
  ["#0D407F", "#3D6DB0", 0.155416],
];

const TOL = 1e-4;

describe("OKLab", () => {
  it("matches the golden vectors", () => {
    for (const [hex, L, a, b, C, h, family, band] of GOLDEN) {
      const lab = hexToOklab(hex)!;
      const lch = oklabToOklch(lab);
      expect(Math.abs(lab.L - L), `${hex} L`).toBeLessThan(TOL);
      expect(Math.abs(lab.a - a), `${hex} a`).toBeLessThan(TOL);
      expect(Math.abs(lab.b - b), `${hex} b`).toBeLessThan(TOL);
      expect(Math.abs(lch.C - C), `${hex} C`).toBeLessThan(TOL);
      expect(Math.abs(lch.h - h), `${hex} h`).toBeLessThan(TOL);
      expect(colourFamily(lch), `${hex} family`).toBe(family);
      expect(lightnessBand(lab.L), `${hex} band`).toBe(band);
    }
  });

  it("computes ΔE as the OKLab distance", () => {
    for (const [from, to, expected] of DELTA_E) {
      expect(Math.abs(deltaE(hexToOklab(from)!, hexToOklab(to)!) - expected), `${from}→${to}`).toBeLessThan(TOL);
    }
    expect(deltaE(hexToOklab("#123456")!, hexToOklab("#123456")!)).toBe(0);
  });

  it("accepts lower-case hex and rejects anything that is not #RRGGBB", () => {
    expect(hexToOklab("#ff0000")).toEqual(hexToOklab("#FF0000"));
    for (const bad of [null, undefined, "", "#FFF", "FF0000", "#GG0000", "#FF00000", "red"]) {
      expect(hexToOklab(bad), String(bad)).toBeNull();
      expect(isHexColour(bad)).toBe(false);
    }
    expect(isHexColour("#a1B2c3")).toBe(true);
  });

  it("defines hue as 0 below a chroma of 1e-4", () => {
    expect(oklabToOklch({ L: 0.5, a: 0.00005, b: -0.00005 }).h).toBe(0);
    expect(oklabToOklch({ L: 0.5, a: 0, b: -0.001 }).h).toBeCloseTo(270, 6);
  });

  it("round-trips OKLCh back to OKLab", () => {
    const lab = hexToOklab("#0D407F")!;
    const back = oklchToOklab(oklabToOklch(lab));
    expect(Math.abs(back.L - lab.L)).toBeLessThan(1e-12);
    expect(Math.abs(back.a - lab.a)).toBeLessThan(1e-12);
    expect(Math.abs(back.b - lab.b)).toBeLessThan(1e-12);
  });
});
```

Run: `npx vitest run src/lib/colour`. Expected: FAIL (the modules do not exist).

- [ ] **Step 2: Implement OKLab**

Create `src/lib/colour/oklab.ts`:

```ts
/** OKLab (Björn Ottosson), sRGB D65. L in 0..1; a, b roughly -0.4..0.4. */
export interface Oklab {
  L: number;
  a: number;
  b: number;
}

/** Polar OKLab. C ≥ 0; h in degrees 0..360 (0 when C < 1e-4). */
export interface Oklch {
  L: number;
  C: number;
  h: number;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isHexColour(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

/** sRGB channel (0..255 from two hex digits) → linear light. */
function linear(hex: string, index: number): number {
  const c = parseInt(hex.slice(index, index + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** #RRGGBB → OKLab. Null for anything else: a paint without a valid hex is "colour unknown". */
export function hexToOklab(hex: string | null | undefined): Oklab | null {
  if (!isHexColour(hex)) return null;
  const r = linear(hex, 1);
  const g = linear(hex, 3);
  const b = linear(hex, 5);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function oklabToOklch(c: Oklab): Oklch {
  const C = Math.hypot(c.a, c.b);
  if (C < 1e-4) return { L: c.L, C, h: 0 };
  const h = (Math.atan2(c.b, c.a) * 180) / Math.PI;
  return { L: c.L, C, h: h < 0 ? h + 360 : h };
}

export function oklchToOklab(c: Oklch): Oklab {
  const rad = (c.h * Math.PI) / 180;
  return { L: c.L, a: c.C * Math.cos(rad), b: c.C * Math.sin(rad) };
}

/** ΔE = Euclidean distance in OKLab. */
export function deltaE(x: Oklab, y: Oklab): number {
  return Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
}
```

- [ ] **Step 3: Write the failing classification test**

Create `src/lib/colour/classify.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import {
  colourFamily, lightnessBand, matchBand, MATCH_BANDS, COLOUR_CELLS, COLOUR_FAMILIES, LIGHTNESS_BANDS, cellKey, cellCentre, cellLabel,
} from "./classify";
import { oklabToOklch } from "./oklab";

const at = (h: number, L = 0.6, C = 0.1) => colourFamily({ L, C, h });

describe("colourFamily", () => {
  it("uses the fixed hue bounds (lower bound inclusive)", () => {
    expect(at(334.99)).toBe("purple");
    expect(at(335)).toBe("pink");
    expect(at(359.9)).toBe("pink");
    expect(at(0)).toBe("pink");
    expect(at(14.99)).toBe("pink");
    expect(at(15)).toBe("red");
    expect(at(44.99)).toBe("red");
    expect(at(45)).toBe("orange");
    expect(at(74.99)).toBe("orange");
    expect(at(75)).toBe("yellow");
    expect(at(114.99)).toBe("yellow");
    expect(at(115)).toBe("green");
    expect(at(164.99)).toBe("green");
    expect(at(165)).toBe("teal");
    expect(at(214.99)).toBe("teal");
    expect(at(215)).toBe("blue");
    expect(at(279.99)).toBe("blue");
    expect(at(280)).toBe("purple");
  });

  it("turns dark reds and oranges into brown below L 0.55", () => {
    expect(at(30, 0.5499)).toBe("brown");
    expect(at(30, 0.55)).toBe("red");
    expect(at(60, 0.3)).toBe("brown");
    expect(at(60, 0.55)).toBe("orange");
    expect(at(95, 0.3)).toBe("yellow");
    expect(at(355, 0.3)).toBe("pink");
  });

  it("classifies low chroma as black, grey or white by lightness", () => {
    expect(colourFamily({ L: 0.2999, C: 0.0399, h: 30 })).toBe("black");
    expect(colourFamily({ L: 0.3, C: 0.0399, h: 30 })).toBe("grey");
    expect(colourFamily({ L: 0.8499, C: 0, h: 0 })).toBe("grey");
    expect(colourFamily({ L: 0.85, C: 0, h: 0 })).toBe("white");
    expect(colourFamily({ L: 0.6, C: 0.04, h: 30 })).toBe("red");
  });
});

describe("lightnessBand", () => {
  it("splits at 0.45 and 0.70", () => {
    expect(lightnessBand(0.4499)).toBe("dark");
    expect(lightnessBand(0.45)).toBe("mid");
    expect(lightnessBand(0.6999)).toBe("mid");
    expect(lightnessBand(0.7)).toBe("light");
  });
});

describe("matchBand", () => {
  it("labels close / near / loose and nothing beyond 0.10", () => {
    expect(matchBand(0)).toBe("close");
    expect(matchBand(MATCH_BANDS.close)).toBe("close");
    expect(matchBand(0.0301)).toBe("near");
    expect(matchBand(MATCH_BANDS.near)).toBe("near");
    expect(matchBand(0.0601)).toBe("loose");
    expect(matchBand(MATCH_BANDS.loose)).toBe("loose");
    expect(matchBand(0.1001)).toBeNull();
  });
});

describe("colour cells", () => {
  it("lists the 29 reachable family × band cells once each", () => {
    expect(COLOUR_CELLS).toHaveLength(29);
    expect(new Set(COLOUR_CELLS.map(cellKey)).size).toBe(29);
    for (const c of COLOUR_CELLS) {
      expect(COLOUR_FAMILIES).toContain(c.family);
      expect(LIGHTNESS_BANDS).toContain(c.band);
    }
    const keys = COLOUR_CELLS.map(cellKey);
    expect(keys).not.toContain("red:dark");
    expect(keys).not.toContain("orange:dark");
    expect(keys).not.toContain("brown:light");
    expect(keys).not.toContain("black:mid");
    expect(keys).not.toContain("white:mid");
  });

  it("puts each cell's centre inside its own cell", () => {
    for (const c of COLOUR_CELLS) {
      const centre = cellCentre(c);
      expect(colourFamily(oklabToOklch(centre)), cellKey(c)).toBe(c.family);
      expect(lightnessBand(centre.L), cellKey(c)).toBe(c.band);
    }
  });

  it("labels cells for people", () => {
    expect(cellLabel({ family: "blue", band: "light" })).toBe("light blue");
    expect(cellLabel({ family: "black", band: "dark" })).toBe("black");
    expect(cellLabel({ family: "white", band: "light" })).toBe("white");
    expect(cellLabel({ family: "grey", band: "mid" })).toBe("mid grey");
  });
});
```

- [ ] **Step 4: Implement the classification**

Create `src/lib/colour/classify.ts`:

```ts
import { oklchToOklab, type Oklab, type Oklch } from "./oklab";

export const COLOUR_FAMILIES = [
  "red", "orange", "brown", "yellow", "green", "teal", "blue", "purple", "pink", "black", "grey", "white",
] as const;
export type ColourFamily = (typeof COLOUR_FAMILIES)[number];

export const LIGHTNESS_BANDS = ["dark", "mid", "light"] as const;
export type LightnessBand = (typeof LIGHTNESS_BANDS)[number];

/** ΔE thresholds (inclusive). Beyond `loose` is not a match. */
export const MATCH_BANDS = { close: 0.03, near: 0.06, loose: 0.1 } as const;
export type MatchBand = keyof typeof MATCH_BANDS;
export const MATCH_BAND_NAMES = ["close", "near", "loose"] as const satisfies readonly MatchBand[];

const NEUTRAL_CHROMA = 0.04;
const BROWN_MAX_L = 0.55;

/** Hue family (fixed bounds, lower bound inclusive); neutrals below C 0.04; dark red/orange is brown. */
export function colourFamily(c: Oklch): ColourFamily {
  if (c.C < NEUTRAL_CHROMA) return c.L < 0.3 ? "black" : c.L >= 0.85 ? "white" : "grey";
  const h = c.h;
  let family: ColourFamily =
    h >= 335 || h < 15 ? "pink"
    : h < 45 ? "red"
    : h < 75 ? "orange"
    : h < 115 ? "yellow"
    : h < 165 ? "green"
    : h < 215 ? "teal"
    : h < 280 ? "blue"
    : "purple";
  if ((family === "red" || family === "orange") && c.L < BROWN_MAX_L) family = "brown";
  return family;
}

export function lightnessBand(L: number): LightnessBand {
  return L < 0.45 ? "dark" : L < 0.7 ? "mid" : "light";
}

export function matchBand(dE: number): MatchBand | null {
  if (dE <= MATCH_BANDS.close) return "close";
  if (dE <= MATCH_BANDS.near) return "near";
  if (dE <= MATCH_BANDS.loose) return "loose";
  return null;
}

export interface ColourCell {
  family: ColourFamily;
  band: LightnessBand;
}

const ALL_BANDS = (family: ColourFamily): ColourCell[] => LIGHTNESS_BANDS.map((band) => ({ family, band }));

/** Every reachable cell (29): red/orange have no dark, brown no light, black only dark, white only light. */
export const COLOUR_CELLS: readonly ColourCell[] = [
  { family: "red", band: "mid" }, { family: "red", band: "light" },
  { family: "orange", band: "mid" }, { family: "orange", band: "light" },
  { family: "brown", band: "dark" }, { family: "brown", band: "mid" },
  ...ALL_BANDS("yellow"), ...ALL_BANDS("green"), ...ALL_BANDS("teal"),
  ...ALL_BANDS("blue"), ...ALL_BANDS("purple"), ...ALL_BANDS("pink"),
  { family: "black", band: "dark" },
  ...ALL_BANDS("grey"),
  { family: "white", band: "light" },
];

export function cellKey(c: ColourCell): string {
  return `${c.family}:${c.band}`;
}

const CENTRE_HUE: Partial<Record<ColourFamily, number>> = {
  pink: 355, red: 30, orange: 60, brown: 45, yellow: 95, green: 140, teal: 190, blue: 247.5, purple: 307.5,
};
const BAND_L: Record<LightnessBand, number> = { dark: 0.325, mid: 0.575, light: 0.825 };
/** Cells whose lightness range is narrower than their band. */
const CELL_L: Record<string, number> = {
  "black:dark": 0.15, "grey:dark": 0.375, "grey:mid": 0.575, "grey:light": 0.775, "white:light": 0.925,
  "red:mid": 0.625, "orange:mid": 0.625, "brown:mid": 0.5,
};
const CENTRE_CHROMA = 0.1;

/** A representative colour in the middle of the cell (gap suggestions rank by distance to it). */
export function cellCentre(c: ColourCell): Oklab {
  const L = CELL_L[cellKey(c)] ?? BAND_L[c.band];
  const hue = CENTRE_HUE[c.family];
  if (hue === undefined) return { L, a: 0, b: 0 };
  return oklchToOklab({ L, C: CENTRE_CHROMA, h: hue });
}

export function cellLabel(c: ColourCell): string {
  if (c.family === "black" || c.family === "white") return c.family;
  return `${c.band} ${c.family}`;
}
```

Run: `npx vitest run src/lib/colour`. Expected: `oklab.test.ts` and `classify.test.ts` PASS.

- [ ] **Step 5: Write the failing specialty and matching tests**

Create `src/lib/colour/specialty.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { catalogueSpecialtyClass, finishSpecialtyClass, paintSpecialtyClass } from "./specialty";

describe("catalogueSpecialtyClass", () => {
  it.each([
    [{ paintType: "opaque", metallic: true }, "METALLIC"],
    [{ paintType: "contrast", metallic: false }, "TRANSLUCENT"],
    [{ paintType: "wash", metallic: false }, "TRANSLUCENT"],
    [{ paintType: "glaze", metallic: false }, "TRANSLUCENT"],
    [{ paintType: "ink", metallic: false }, "TRANSLUCENT"],
    [{ paintType: "technical", metallic: false }, "TECHNICAL"],
    [{ paintType: "varnish", metallic: false }, "NONE"],
    [{ paintType: "medium", metallic: false }, "NONE"],
    [{ paintType: "opaque", metallic: false }, "OPAQUE"],
    [{ paintType: "primer", metallic: false }, "OPAQUE"],
    [{ paintType: null, metallic: false }, "OPAQUE"],
    [{ paintType: "something-new", metallic: false }, "OPAQUE"],
  ] as const)("%o → %s", (product, cls) => expect(catalogueSpecialtyClass(product)).toBe(cls));
});

describe("finishSpecialtyClass", () => {
  it.each([
    ["Metallic", "METALLIC"], ["Wash", "TRANSLUCENT"], ["Contrast", "TRANSLUCENT"], ["Ink", "TRANSLUCENT"],
    ["Varnish", "NONE"], ["Matte", "OPAQUE"], ["Satin", "OPAQUE"], ["Gloss", "OPAQUE"], ["Primer", "OPAQUE"], ["Other", "OPAQUE"],
  ] as const)("%s → %s", (finish, cls) => expect(finishSpecialtyClass(finish)).toBe(cls));
});

describe("paintSpecialtyClass", () => {
  it("uses the linked catalogue product's class when linked", () => {
    expect(paintSpecialtyClass({ finish: "Matte", catalogueVariant: { product: { paintType: "wash", metallic: false } } })).toBe("TRANSLUCENT");
    expect(paintSpecialtyClass({ finish: "Wash", catalogueVariant: { product: { paintType: "technical", metallic: false } } })).toBe("TECHNICAL");
  });

  it("falls back to the finish when not linked", () => {
    expect(paintSpecialtyClass({ finish: "Metallic", catalogueVariant: null })).toBe("METALLIC");
    expect(paintSpecialtyClass({ finish: "Satin" })).toBe("OPAQUE");
  });
});
```

Create `src/lib/colour/match.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { canMatch, rankColourMatches, nearestColour } from "./match";
import { hexToOklab } from "./oklab";

const red = hexToOklab("#FF0000")!;
const cand = (id: string, hex: string | null, cls: "OPAQUE" | "METALLIC" | "TRANSLUCENT" | "TECHNICAL" | "NONE" = "OPAQUE") => ({
  item: id, lab: hexToOklab(hex), specialtyClass: cls,
});

describe("canMatch", () => {
  it("matches only within the same class and never NONE", () => {
    expect(canMatch("OPAQUE", "OPAQUE")).toBe(true);
    expect(canMatch("METALLIC", "METALLIC")).toBe(true);
    expect(canMatch("OPAQUE", "METALLIC")).toBe(false);
    expect(canMatch("TRANSLUCENT", "OPAQUE")).toBe(false);
    expect(canMatch("NONE", "NONE")).toBe(false);
  });
});

describe("rankColourMatches", () => {
  it("never matches across classes, NONE, or unknown colour", () => {
    const candidates = [
      cand("same", "#FE0000"),
      cand("metallic", "#FF0000", "METALLIC"),
      cand("wash", "#FF0000", "TRANSLUCENT"),
      cand("varnish", "#FF0000", "NONE"),
      cand("nohex", null),
      cand("badhex", "#F00"),
    ];
    expect(rankColourMatches({ lab: red, specialtyClass: "OPAQUE" }, candidates).map((m) => m.item)).toEqual(["same"]);
    expect(rankColourMatches({ lab: red, specialtyClass: "NONE" }, candidates)).toEqual([]);
    expect(rankColourMatches({ lab: null, specialtyClass: "OPAQUE" }, candidates)).toEqual([]);
    expect(nearestColour({ lab: red, specialtyClass: "NONE" }, candidates)).toBeNull();
    expect(nearestColour({ lab: null, specialtyClass: "OPAQUE" }, candidates)).toBeNull();
  });

  it("ranks nearest first, labels the band and drops anything beyond 0.10", () => {
    const res = rankColourMatches({ lab: red, specialtyClass: "OPAQUE" }, [
      cand("loose", "#E00000"), cand("none", "#C00000"), cand("close", "#FE0000"), cand("near", "#F00000"),
    ]);
    expect(res.map((m) => [m.item, m.band])).toEqual([["close", "close"], ["near", "near"], ["loose", "loose"]]);
    expect(res[0].deltaE).toBeLessThan(res[1].deltaE);
  });

  it("honours a tighter tolerance and a limit", () => {
    const list = [cand("a", "#FE0000"), cand("b", "#F00000"), cand("c", "#E00000")];
    expect(rankColourMatches({ lab: red, specialtyClass: "OPAQUE" }, list, { maxDeltaE: 0.06 }).map((m) => m.item)).toEqual(["a", "b"]);
    expect(rankColourMatches({ lab: red, specialtyClass: "OPAQUE" }, list, { limit: 1 }).map((m) => m.item)).toEqual(["a"]);
  });
});

describe("nearestColour", () => {
  it("returns the nearest same-class candidate at any distance", () => {
    const res = nearestColour({ lab: red, specialtyClass: "OPAQUE" }, [cand("farther", "#0000FF"), cand("far", "#C00000"), cand("m", "#FF0000", "METALLIC")]);
    expect(res?.item).toBe("far");
    expect(res!.deltaE).toBeGreaterThan(0.1);
    expect(nearestColour({ lab: red, specialtyClass: "OPAQUE" }, [])).toBeNull();
  });
});
```

Run: `npx vitest run src/lib/colour`. Expected: the specialty and match tests FAIL (the modules do not exist).

- [ ] **Step 6: Implement the specialty classes and matching**

Create `src/lib/colour/specialty.ts`:

```ts
export const SPECIALTY_CLASSES = ["OPAQUE", "METALLIC", "TRANSLUCENT", "TECHNICAL", "NONE"] as const;
export type SpecialtyClass = (typeof SPECIALTY_CLASSES)[number];

/** Catalogue paint types (Paintdex, lower case) that are see-through. */
export const TRANSLUCENT_TYPES = ["contrast", "wash", "glaze", "ink"] as const;
/** Catalogue paint types that are not colours at all and never match. */
export const NONE_TYPES = ["varnish", "medium"] as const;
export const TECHNICAL_TYPE = "technical";

/** Catalogue product → class. Metallic wins; unknown and null types count as OPAQUE. */
export function catalogueSpecialtyClass(p: { paintType: string | null; metallic: boolean }): SpecialtyClass {
  if (p.metallic) return "METALLIC";
  const t = p.paintType;
  if (t && (TRANSLUCENT_TYPES as readonly string[]).includes(t)) return "TRANSLUCENT";
  if (t === TECHNICAL_TYPE) return "TECHNICAL";
  if (t && (NONE_TYPES as readonly string[]).includes(t)) return "NONE";
  return "OPAQUE";
}

/** Owned paint without a catalogue link → class from its finish. */
export function finishSpecialtyClass(finish: string): SpecialtyClass {
  switch (finish) {
    case "Metallic":
      return "METALLIC";
    case "Wash":
    case "Contrast":
    case "Ink":
      return "TRANSLUCENT";
    case "Varnish":
      return "NONE";
    default:
      return "OPAQUE";
  }
}

/** Owned paint: the linked product's class when linked, otherwise from the finish. */
export function paintSpecialtyClass(paint: {
  finish: string;
  catalogueVariant?: { product: { paintType: string | null; metallic: boolean } } | null;
}): SpecialtyClass {
  return paint.catalogueVariant ? catalogueSpecialtyClass(paint.catalogueVariant.product) : finishSpecialtyClass(paint.finish);
}
```

Create `src/lib/colour/match.ts`:

```ts
import { deltaE, type Oklab } from "./oklab";
import { MATCH_BANDS, matchBand, type MatchBand } from "./classify";
import type { SpecialtyClass } from "./specialty";

export interface ColourSource {
  lab: Oklab | null;
  specialtyClass: SpecialtyClass;
}

export interface ColourCandidate<T> extends ColourSource {
  item: T;
}

export interface ColourMatch<T> {
  item: T;
  deltaE: number;
  band: MatchBand;
}

/** Same class only, and NONE (varnish, medium) never matches anything. */
export function canMatch(source: SpecialtyClass, candidate: SpecialtyClass): boolean {
  return source !== "NONE" && source === candidate;
}

function eligible<T>(source: ColourSource, c: ColourCandidate<T>): c is ColourCandidate<T> & { lab: Oklab } {
  return c.lab !== null && canMatch(source.specialtyClass, c.specialtyClass);
}

/** Matches within `maxDeltaE` (default: loose, 0.10), nearest first, each labelled close/near/loose. */
export function rankColourMatches<T>(
  source: ColourSource,
  candidates: readonly ColourCandidate<T>[],
  opts: { maxDeltaE?: number; limit?: number } = {},
): ColourMatch<T>[] {
  const lab = source.lab;
  if (!lab || source.specialtyClass === "NONE") return [];
  const max = Math.min(opts.maxDeltaE ?? MATCH_BANDS.loose, MATCH_BANDS.loose);
  const out: ColourMatch<T>[] = [];
  for (const c of candidates) {
    if (!eligible(source, c)) continue;
    const d = deltaE(lab, c.lab);
    const band = matchBand(d);
    if (d > max || band === null) continue;
    out.push({ item: c.item, deltaE: d, band });
  }
  out.sort((a, b) => a.deltaE - b.deltaE);
  return opts.limit === undefined ? out : out.slice(0, opts.limit);
}

/** Nearest same-class candidate at any distance ("Nearest owned: Ultramarine, ΔE 0.14"). */
export function nearestColour<T>(source: ColourSource, candidates: readonly ColourCandidate<T>[]): { item: T; deltaE: number } | null {
  const lab = source.lab;
  if (!lab || source.specialtyClass === "NONE") return null;
  let best: { item: T; deltaE: number } | null = null;
  for (const c of candidates) {
    if (!eligible(source, c)) continue;
    const d = deltaE(lab, c.lab);
    if (!best || d < best.deltaE) best = { item: c.item, deltaE: d };
  }
  return best;
}
```

Run: `npx vitest run src/lib/colour`. Expected: PASS (4 files).

- [ ] **Step 7: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected: all tests pass, `tsc` is clean, and lint shows 9 errors (none in `src/lib/colour`).

- [ ] **Step 8: Commit**

```bash
git add src/lib/colour
git commit -m "$(cat <<'EOF'
feat(colour): OKLab colour library with golden vectors

hexToOklab/OKLCh/ΔE (Ottosson, sRGB D65), fixed hue-family bounds with
brown and neutrals, lightness bands, close/near/loose match bands, 29
family × band cells with centres, specialty classes, and same-class-only
ranking that never matches NONE or a missing hex.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: Worker colour mirror — `product_variants` colour columns, compute in apply, post-sync fill [sonnet]

**Model:** sonnet (opus reviews). This task touches the sync transaction and lock ordering, and its maths must agree exactly with Task 5.

Spec §1.2.
- `product_variants` gains eight nullable columns: OKLab and OKLCh values, colour family, lightness band, and `colourComputedFrom` (the hex the values were computed from).
- Both apply functions (Paintdex and OFD) compute these columns in the same write that sets `colorHex`, on create and on update. `unchanged` records are not rewritten.
- After every successful non-dry sync, still inside the shared apply lock, `fillVariantColours` updates every variant whose `colorHex IS DISTINCT FROM colourComputedFrom`. This covers the first deploy and anything a crash left half-done, so no separate backfill script is needed. A fill failure is logged and does not fail the run; the next sync retries it.
- `cli.ts --fill-colours` runs the fill alone, without network access, for the sandbox and for the deploy runbook.
- The worker still writes catalogue tables only.

**Files:**
- Create: `prisma/migrations/20261211130000_variant_colour/migration.sql`
- Create: `worker/src/catalogue/colour.ts`, `worker/src/catalogue/colour.test.ts`
- Create: `worker/src/catalogue/colour-fill.ts`, `worker/src/catalogue/colour-fill.test.ts`
- Create: `worker/src/catalogue/apply.test.ts` (Paintdex apply has no test yet)
- Modify: `prisma/schema.prisma` (model `ProductVariant`)
- Modify: `worker/src/catalogue/apply.ts`, `worker/src/catalogue/ofd/apply.ts`, `worker/src/catalogue/ofd/apply.test.ts`
- Modify: `worker/src/catalogue/run.ts`, `worker/src/catalogue/run.test.ts`, `worker/src/catalogue/cli.ts`

**Interfaces:**
- Consumes: the Task 5 rules. These are not imported: the worker cannot import `src/`, so the rules are copied, and the golden-vector table is identical in both copies.
- Produces:
  - `ProductVariant.{oklabL, oklabA, oklabB, oklchC, oklchH}: Float?`, `colourFamily: String? VarChar(16)`, `lightnessBand: String? VarChar(8)`, `colourComputedFrom: String? VarChar(7)`, and `@@index([colourFamily, lightnessBand])`;
  - `computeVariantColour(hex: string | null): VariantColour`;
  - `fillVariantColours(client?, opts?): Promise<number>`;
  - an exported `withApplyLock(fn)`;
  - `cli.ts --fill-colours`.

- [ ] **Step 1: Schema and migration**

In `prisma/schema.prisma`, model `ProductVariant`, replace

```prisma
  emptySpoolWeightG Float?
  status            CatalogueStatus @default(ACTIVE)
  createdAt         DateTime        @default(now())
  updatedAt         DateTime        @updatedAt

  product       CatalogueProduct @relation(fields: [productId], references: [id], onDelete: Restrict)
```

with

```prisma
  emptySpoolWeightG Float?
  status            CatalogueStatus @default(ACTIVE)
  /// OKLab / OKLCh of colorHex, written only by the worker. Null when the hex is missing or invalid.
  oklabL             Float?
  oklabA             Float?
  oklabB             Float?
  oklchC             Float?
  oklchH             Float?
  colourFamily       String?        @db.VarChar(16)
  lightnessBand      String?        @db.VarChar(8)
  /// The colorHex the values above came from. Differs from colorHex → the worker recomputes.
  colourComputedFrom String?        @db.VarChar(7)
  createdAt         DateTime        @default(now())
  updatedAt         DateTime        @updatedAt

  product       CatalogueProduct @relation(fields: [productId], references: [id], onDelete: Restrict)
```

and in the same file replace

```prisma
  @@index([productId])
  @@index([gtin])
  @@map("product_variants")
```

with

```prisma
  @@index([productId])
  @@index([gtin])
  @@index([colourFamily, lightnessBand])
  @@map("product_variants")
```

Create `prisma/migrations/20261211130000_variant_colour/migration.sql`:

```sql
-- Round 3: colour intelligence. Additive: nullable columns filled by the worker after its next sync
-- (or `npx tsx src/catalogue/cli.ts --fill-colours`), plus one index.

-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "colourComputedFrom" VARCHAR(7),
ADD COLUMN     "colourFamily" VARCHAR(16),
ADD COLUMN     "lightnessBand" VARCHAR(8),
ADD COLUMN     "oklabA" DOUBLE PRECISION,
ADD COLUMN     "oklabB" DOUBLE PRECISION,
ADD COLUMN     "oklabL" DOUBLE PRECISION,
ADD COLUMN     "oklchC" DOUBLE PRECISION,
ADD COLUMN     "oklchH" DOUBLE PRECISION;

-- CreateIndex
CREATE INDEX "product_variants_colourFamily_lightnessBand_idx" ON "product_variants"("colourFamily", "lightnessBand");
```

Run the migration procedure. Expected: `migrate diff` prints only the `packages` lines. Both clients must be regenerated, because the worker client must know the new columns.

- [ ] **Step 2: Write the failing worker colour test (the same golden table)**

Create `worker/src/catalogue/colour.test.ts`. The `GOLDEN` table must be **character-for-character the same** as in `src/lib/colour/oklab.test.ts`.

```ts
import { describe, it, expect } from "vitest";
import { hexToOklab, oklabToOklch, colourFamily, lightnessBand, computeVariantColour } from "./colour.js";

/**
 * Golden vectors: hex → OKLab L, a, b, OKLCh C, h, family, band. Tolerance 1e-4.
 * The SAME table is in src/lib/colour/oklab.test.ts; keep the two identical.
 */
const GOLDEN: [string, number, number, number, number, number, string, string][] = [
  ["#000000", 0, 0, 0, 0, 0, "black", "dark"],
  ["#FFFFFF", 1, 0, 0, 0, 0, "white", "light"],
  ["#808080", 0.599871, 0, 0, 0, 0, "grey", "mid"],
  ["#FF0000", 0.627955, 0.224863, 0.125846, 0.257683, 29.233885, "red", "mid"],
  ["#00FF00", 0.86644, -0.233888, 0.179498, 0.294827, 142.495339, "green", "light"],
  ["#0000FF", 0.452014, -0.032457, -0.311528, 0.313214, 264.052021, "blue", "mid"],
  ["#FFFF00", 0.967983, -0.071369, 0.19857, 0.211006, 109.769232, "yellow", "light"],
  ["#00FFFF", 0.905399, -0.149444, -0.039398, 0.15455, 194.768948, "teal", "light"],
  ["#FF00FF", 0.701674, 0.274566, -0.169156, 0.322491, 328.363418, "purple", "light"],
  ["#FFA500", 0.792688, 0.056611, 0.161385, 0.171026, 70.66992, "orange", "light"],
  ["#8B4513", 0.470784, 0.070809, 0.08696, 0.112142, 50.845224, "brown", "mid"],
  ["#231F20", 0.24419, 0.00638, 0.000066, 0.00638, 0.593624, "black", "dark"],
  ["#0D407F", 0.378022, -0.027512, -0.115424, 0.118658, 256.593558, "blue", "dark"],
  ["#E8B5CE", 0.826229, 0.065552, -0.014309, 0.067095, 347.686132, "pink", "light"],
  ["#FFC0CB", 0.867738, 0.07298, 0.009071, 0.073542, 7.085514, "pink", "light"],
  ["#800080", 0.420914, 0.164704, -0.101472, 0.193453, 328.363418, "purple", "dark"],
  ["#008080", 0.543123, -0.089647, -0.023634, 0.09271, 194.768948, "teal", "mid"],
  ["#9A1115", 0.438881, 0.150416, 0.076518, 0.16876, 26.962663, "brown", "dark"],
  ["#DC143C", 0.571189, 0.208438, 0.076225, 0.221938, 20.087367, "red", "mid"],
  ["#2F4F4F", 0.402963, -0.036306, -0.010245, 0.037724, 195.757696, "grey", "dark"],
  ["#A32F26", 0.481604, 0.134885, 0.073519, 0.153619, 28.59261, "brown", "mid"],
  ["#3D3E3D", 0.362532, -0.001782, 0.001223, 0.002161, 145.530794, "grey", "dark"],
];

const TOL = 1e-4;

describe("worker colour mirror", () => {
  it("matches the golden vectors", () => {
    for (const [hex, L, a, b, C, h, family, band] of GOLDEN) {
      const lab = hexToOklab(hex)!;
      const lch = oklabToOklch(lab);
      expect(Math.abs(lab.L - L), `${hex} L`).toBeLessThan(TOL);
      expect(Math.abs(lab.a - a), `${hex} a`).toBeLessThan(TOL);
      expect(Math.abs(lab.b - b), `${hex} b`).toBeLessThan(TOL);
      expect(Math.abs(lch.C - C), `${hex} C`).toBeLessThan(TOL);
      expect(Math.abs(lch.h - h), `${hex} h`).toBeLessThan(TOL);
      expect(colourFamily(lch), `${hex} family`).toBe(family);
      expect(lightnessBand(lab.L), `${hex} band`).toBe(band);
    }
  });

  it("computes every stored column from a hex", () => {
    const c = computeVariantColour("#FF0000");
    expect(c.colourComputedFrom).toBe("#FF0000");
    expect(c.colourFamily).toBe("red");
    expect(c.lightnessBand).toBe("mid");
    expect(c.oklabL).toBeCloseTo(0.627955, 4);
    expect(c.oklabA).toBeCloseTo(0.224863, 4);
    expect(c.oklabB).toBeCloseTo(0.125846, 4);
    expect(c.oklchC).toBeCloseTo(0.257683, 4);
    expect(c.oklchH).toBeCloseTo(29.233885, 4);
  });

  it("stores nulls but remembers the source for a missing or invalid hex", () => {
    const empty = { oklabL: null, oklabA: null, oklabB: null, oklchC: null, oklchH: null, colourFamily: null, lightnessBand: null };
    expect(computeVariantColour(null)).toEqual({ ...empty, colourComputedFrom: null });
    // Remembering the bad value stops the post-sync fill from retrying it forever.
    expect(computeVariantColour("#F00")).toEqual({ ...empty, colourComputedFrom: "#F00" });
  });
});
```

Run: `cd worker && npx vitest run src/catalogue/colour.test.ts`. Expected: FAIL (the module does not exist).

- [ ] **Step 3: Implement the worker mirror**

Create `worker/src/catalogue/colour.ts`:

```ts
/**
 * Worker copy of the app's colour rules (src/lib/colour/oklab.ts + classify.ts). The worker cannot
 * import the app, so this is a deliberate copy: both are pinned to the same golden vectors. Change
 * one, change both.
 */
export interface Oklab {
  L: number;
  a: number;
  b: number;
}

export interface Oklch {
  L: number;
  C: number;
  h: number;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

function linear(hex: string, index: number): number {
  const c = parseInt(hex.slice(index, index + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function hexToOklab(hex: string | null | undefined): Oklab | null {
  if (typeof hex !== "string" || !HEX.test(hex)) return null;
  const r = linear(hex, 1);
  const g = linear(hex, 3);
  const b = linear(hex, 5);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function oklabToOklch(c: Oklab): Oklch {
  const C = Math.hypot(c.a, c.b);
  if (C < 1e-4) return { L: c.L, C, h: 0 };
  const h = (Math.atan2(c.b, c.a) * 180) / Math.PI;
  return { L: c.L, C, h: h < 0 ? h + 360 : h };
}

export function colourFamily(c: Oklch): string {
  if (c.C < 0.04) return c.L < 0.3 ? "black" : c.L >= 0.85 ? "white" : "grey";
  const h = c.h;
  let family =
    h >= 335 || h < 15 ? "pink"
    : h < 45 ? "red"
    : h < 75 ? "orange"
    : h < 115 ? "yellow"
    : h < 165 ? "green"
    : h < 215 ? "teal"
    : h < 280 ? "blue"
    : "purple";
  if ((family === "red" || family === "orange") && c.L < 0.55) family = "brown";
  return family;
}

export function lightnessBand(L: number): string {
  return L < 0.45 ? "dark" : L < 0.7 ? "mid" : "light";
}

export interface VariantColour {
  oklabL: number | null;
  oklabA: number | null;
  oklabB: number | null;
  oklchC: number | null;
  oklchH: number | null;
  colourFamily: string | null;
  lightnessBand: string | null;
  colourComputedFrom: string | null;
}

/** The product_variants colour columns for a hex. `colourComputedFrom` is always the input. */
export function computeVariantColour(hex: string | null): VariantColour {
  const lab = hexToOklab(hex);
  if (!lab) {
    return {
      oklabL: null, oklabA: null, oklabB: null, oklchC: null, oklchH: null,
      colourFamily: null, lightnessBand: null, colourComputedFrom: hex,
    };
  }
  const lch = oklabToOklch(lab);
  return {
    oklabL: lab.L, oklabA: lab.a, oklabB: lab.b, oklchC: lch.C, oklchH: lch.h,
    colourFamily: colourFamily(lch), lightnessBand: lightnessBand(lab.L), colourComputedFrom: hex,
  };
}
```

Run: `cd worker && npx vitest run src/catalogue/colour.test.ts`. Expected: PASS (3 tests). Then compare the two tables:

```bash
diff <(sed -n '/^const GOLDEN/,/^];/p' src/lib/colour/oklab.test.ts) <(sed -n '/^const GOLDEN/,/^];/p' worker/src/catalogue/colour.test.ts) && echo "golden tables identical"
```

Expected: `golden tables identical`.

- [ ] **Step 4: Write the failing apply tests**

In `worker/src/catalogue/ofd/apply.test.ts`, replace

```ts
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
```

with

```ts
    expect(data.variants.create).toEqual({
      label: "1 kg · 1.75 mm",
      code: "PRM-PLA-GB-1000",
      gtin: "8594173675193",
      colorHex: "#3D3E3D",
      netWeightG: 1000,
      emptySpoolWeightG: 186,
      diameterMm: 1.75,
      status: "ACTIVE",
      colourComputedFrom: "#3D3E3D",
      colourFamily: "grey",
      lightnessBand: "dark",
      oklabL: expect.closeTo(0.362532, 4),
      oklabA: expect.closeTo(-0.001782, 4),
      oklabB: expect.closeTo(0.001223, 4),
      oklchC: expect.closeTo(0.002161, 4),
      oklchH: expect.closeTo(145.530794, 4),
    });
```

and in the same file replace

```ts
    expect(tx.productVariant.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "var-1" }, data: expect.objectContaining({ netWeightG: 1000, status: "ACTIVE" }) }),
    );
```

with

```ts
    expect(tx.productVariant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "var-1" },
        data: expect.objectContaining({ netWeightG: 1000, status: "ACTIVE", colourComputedFrom: "#3D3E3D", colourFamily: "grey" }),
      }),
    );
```

Create `worker/src/catalogue/apply.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { applyPaintImport } from "./apply.js";
import { normalisePaintdexPaint, type NormalisedPaint } from "./normalise.js";
import type { ImportPlan } from "./plan.js";

const paint = normalisePaintdexPaint(
  { id: "army-painter-abomination-gore", name: "Abomination Gore", brand: "Army Painter", range: "Warpaints", type: "opaque", hex: "#A32F26", code: "WP1401", discontinued: false, metallic: false },
  new Map([["Army Painter|Warpaints", "warpaints"]]),
);
const now = new Date("2026-12-10T12:00:00Z");
const emptyPlan: ImportPlan<NormalisedPaint> = { create: [], update: [], unchanged: [], missing: [] };

/** Only the methods the importer may call; there is deliberately no delete and no inventory model. */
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

const colourOfA32F26 = {
  colourComputedFrom: "#A32F26",
  colourFamily: "brown",
  lightnessBand: "mid",
  oklabL: expect.closeTo(0.481604, 4),
  oklabA: expect.closeTo(0.134885, 4),
  oklabB: expect.closeTo(0.073519, 4),
  oklchC: expect.closeTo(0.153619, 4),
  oklchH: expect.closeTo(28.59261, 4),
};

describe("applyPaintImport colour columns", () => {
  it("computes the colour columns when a variant is created", async () => {
    const tx = txMock();
    await applyPaintImport(asTx(tx), { sourceId: "src-pd", plan: { ...emptyPlan, create: [paint] }, ranges: [], now });
    const data = (tx.catalogueProduct.create.mock.calls[0][0] as { data: { variants: { create: Record<string, unknown> } } }).data;
    expect(data.variants.create).toEqual({ code: "WP1401", colorHex: "#A32F26", status: "ACTIVE", ...colourOfA32F26 });
  });

  it("recomputes them in the same write that changes the hex", async () => {
    const tx = txMock();
    await applyPaintImport(asTx(tx), { sourceId: "src-pd", plan: { ...emptyPlan, update: [paint] }, ranges: [], now });
    expect(tx.productVariant.update).toHaveBeenCalledWith({
      where: { id: "var-1" },
      data: { code: "WP1401", colorHex: "#A32F26", status: "ACTIVE", ...colourOfA32F26 },
    });
  });

  it("does not rewrite unchanged variants", async () => {
    const tx = txMock();
    await applyPaintImport(asTx(tx), { sourceId: "src-pd", plan: { ...emptyPlan, unchanged: ["army-painter-abomination-gore"] }, ranges: [], now });
    expect(tx.productVariant.update).not.toHaveBeenCalled();
  });
});
```

Run: `cd worker && npx vitest run src/catalogue/apply.test.ts src/catalogue/ofd/apply.test.ts`. Expected: FAIL, because the colour columns are not written yet.

- [ ] **Step 5: Compute in both apply functions**

In `worker/src/catalogue/apply.ts`, replace

```ts
import { slugify } from "./normalise.js";
```

with

```ts
import { slugify } from "./normalise.js";
import { computeVariantColour } from "./colour.js";
```

and in the same file replace

```ts
        variants: { create: { code: p.code, colorHex: p.colorHex, status: statusOf(p) } },
```

with

```ts
        variants: { create: { code: p.code, colorHex: p.colorHex, status: statusOf(p), ...computeVariantColour(p.colorHex) } },
```

and in the same file replace

```ts
      data: { code: p.code, colorHex: p.colorHex, status: statusOf(p) },
```

with

```ts
      data: { code: p.code, colorHex: p.colorHex, status: statusOf(p), ...computeVariantColour(p.colorHex) },
```

In `worker/src/catalogue/ofd/apply.ts`, replace

```ts
import type { NormalisedSpool, Rename } from "./normalise.js";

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
```

with

```ts
import type { NormalisedSpool, Rename } from "./normalise.js";
import { computeVariantColour } from "../colour.js";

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
    ...computeVariantColour(s.colorHex),
  };
}
```

Run: `cd worker && npx vitest run src/catalogue`. Expected: PASS.

- [ ] **Step 6: Write the failing fill test**

Create `worker/src/catalogue/colour-fill.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {}, pool: {} }));

import { fillVariantColours } from "./colour-fill.js";

function clientMock(batches: Array<Array<{ id: string; colorHex: string | null }>>) {
  const queryRaw = vi.fn();
  for (const b of batches) queryRaw.mockResolvedValueOnce(b);
  queryRaw.mockResolvedValue([]);
  return {
    $queryRaw: queryRaw,
    productVariant: { updateMany: vi.fn(async (_args: unknown) => ({ count: 1 })) },
  };
}
type Client = Parameters<typeof fillVariantColours>[0];

describe("fillVariantColours", () => {
  it("only selects variants whose hex differs from the hex their colour came from", async () => {
    const client = clientMock([]);
    expect(await fillVariantColours(client as unknown as Client)).toBe(0);
    const sql = (client.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join("?");
    expect(sql).toContain('"colorHex" IS DISTINCT FROM "colourComputedFrom"');
    expect(sql).toContain('FROM "product_variants"');
    expect(sql).toMatch(/ORDER BY "id"/);
    expect(client.productVariant.updateMany).not.toHaveBeenCalled();
  });

  it("writes the computed columns guarded on the hex it read, batch after batch", async () => {
    const client = clientMock([
      [{ id: "a", colorHex: "#FF0000" }, { id: "b", colorHex: null }],
      [{ id: "c", colorHex: "#0D407F" }],
    ]);
    expect(await fillVariantColours(client as unknown as Client, { batchSize: 2 })).toBe(3);
    expect(client.productVariant.updateMany).toHaveBeenCalledTimes(3);
    expect(client.productVariant.updateMany.mock.calls[0][0]).toEqual({
      where: { id: "a", colorHex: "#FF0000" },
      data: expect.objectContaining({ colourComputedFrom: "#FF0000", colourFamily: "red", lightnessBand: "mid" }),
    });
    expect(client.productVariant.updateMany.mock.calls[1][0]).toEqual({
      where: { id: "b", colorHex: null },
      data: expect.objectContaining({ colourComputedFrom: null, colourFamily: null, oklabL: null }),
    });
    // Second query continues after the last id of the first batch (keyset cursor).
    expect(client.$queryRaw.mock.calls[1]).toContain("b");
    // A short batch ends the loop.
    expect(client.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it("counts only rows that were actually updated (a hex changed under it is left for next time)", async () => {
    const client = clientMock([[{ id: "a", colorHex: "#FF0000" }]]);
    client.productVariant.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await fillVariantColours(client as unknown as Client)).toBe(0);
  });
});
```

Run: `cd worker && npx vitest run src/catalogue/colour-fill.test.ts`. Expected: FAIL (the module does not exist).

- [ ] **Step 7: Implement the fill**

Create `worker/src/catalogue/colour-fill.ts`:

```ts
import { db } from "../db/client.js";
import { computeVariantColour } from "./colour.js";

type FillClient = Pick<typeof db, "$queryRaw" | "productVariant">;

/**
 * Brings every variant's stored colour in line with its colorHex: selects rows where
 * colorHex IS DISTINCT FROM colourComputedFrom in id order (keyset cursor, so a row that
 * cannot be updated never loops), and writes each one guarded on the hex it read.
 * Catalogue table only. Returns the number of rows updated.
 */
export async function fillVariantColours(client: FillClient = db, opts: { batchSize?: number } = {}): Promise<number> {
  const batchSize = opts.batchSize ?? 500;
  let cursor = "";
  let filled = 0;
  for (;;) {
    const rows = await client.$queryRaw<Array<{ id: string; colorHex: string | null }>>`
      SELECT "id", "colorHex" FROM "product_variants"
      WHERE "colorHex" IS DISTINCT FROM "colourComputedFrom" AND "id" > ${cursor}
      ORDER BY "id" LIMIT ${batchSize}`;
    for (const row of rows) {
      const res = await client.productVariant.updateMany({
        where: { id: row.id, colorHex: row.colorHex },
        data: computeVariantColour(row.colorHex),
      });
      filled += res.count;
    }
    if (rows.length < batchSize) return filled;
    cursor = rows[rows.length - 1].id;
  }
}
```

Run: `cd worker && npx vitest run src/catalogue/colour-fill.test.ts`. Expected: PASS (3 tests).

- [ ] **Step 8: Run the fill after each real sync, inside the apply lock, and stamp `now` after the lock**

In `worker/src/catalogue/run.ts`, replace

```ts
import type { CatalogueSourceKey } from "./payload.js";
```

with

```ts
import type { CatalogueSourceKey } from "./payload.js";
import { fillVariantColours } from "./colour-fill.js";
```

and in the same file replace

```ts
/** Waits for the shared apply lock, runs `fn`, then always releases it. */
async function withApplyLock<T>(fn: () => Promise<T>): Promise<T> {
```

with

```ts
/** Waits for the shared apply lock, runs `fn`, then always releases it. */
export async function withApplyLock<T>(fn: () => Promise<T>): Promise<T> {
```

and in the same file replace

```ts
    const prepared = await def.prepare(source.id);
    let counts = prepared.counts;
    if (!opts.dryRun) {
      const now = new Date();
      counts = await withApplyLock(() =>
        db.$transaction((tx) => prepared.apply(tx, now), { timeout: def.timeoutMs, maxWait: 30_000 }),
      );
    }
```

with

```ts
    const prepared = await def.prepare(source.id);
    let counts = prepared.counts;
    if (!opts.dryRun) {
      counts = await withApplyLock(async () => {
        // Stamped after the lock is acquired: a run that waited still records when it really applied.
        const now = new Date();
        const applied = await db.$transaction((tx) => prepared.apply(tx, now), { timeout: def.timeoutMs, maxWait: 30_000 });
        await fillColours(def.label);
        return applied;
      });
    }
```

and in the same file replace

```ts
export const PAINTDEX_SOURCE = {
```

with

```ts
/** Post-sync colour fill. A failure is logged, never fails the run: the next sync retries it. */
async function fillColours(label: string): Promise<void> {
  try {
    const filled = await fillVariantColours();
    if (filled > 0) log.info({ filled }, `${label}: filled variant colours`);
  } catch (err) {
    log.error({ err }, `${label}: variant colour fill failed; it will retry after the next sync`);
  }
}

export const PAINTDEX_SOURCE = {
```

- [ ] **Step 9: Cover the fill in the run tests**

In `worker/src/catalogue/run.test.ts`, replace

```ts
const { db, tryAcquireLock, releaseLock } = vi.hoisted(() => ({
```

with

```ts
const { db, tryAcquireLock, releaseLock, fillVariantColours } = vi.hoisted(() => ({
  fillVariantColours: vi.fn(),
```

and in the same file replace

```ts
vi.mock("../db/locks.js", () => ({ tryAcquireLock, releaseLock }));
```

with

```ts
vi.mock("../db/locks.js", () => ({ tryAcquireLock, releaseLock }));
vi.mock("./colour-fill.js", () => ({ fillVariantColours }));
```

and in the same file replace

```ts
beforeEach(() => {
  vi.clearAllMocks();
```

with

```ts
beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks keeps implementations; the fill-order test below gives releaseLock one.
  releaseLock.mockReset();
  fillVariantColours.mockReset();
  fillVariantColours.mockResolvedValue(0);
```

and in the same file replace

```ts
    const applyRelease = releaseLock.mock.calls.findIndex((c) => c[0] === "catalogue:apply");
    const sourceRelease = releaseLock.mock.calls.findIndex((c) => c[0] === "catalogue:paintdex");
    expect(applyRelease).toBeLessThan(sourceRelease);
  });
```

with

```ts
    const applyRelease = releaseLock.mock.calls.findIndex((c) => c[0] === "catalogue:apply");
    const sourceRelease = releaseLock.mock.calls.findIndex((c) => c[0] === "catalogue:paintdex");
    expect(applyRelease).toBeLessThan(sourceRelease);
  });

  it("fills variant colours after the apply transaction, before the apply lock is released", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const order: string[] = [];
    db.$transaction.mockImplementation(async () => {
      order.push("transaction");
      return { created: 1, updated: 0, unchanged: 0, unlisted: 0 };
    });
    fillVariantColours.mockImplementation(async () => {
      order.push("fill");
      return 3;
    });
    releaseLock.mockImplementation(async (key: string) => {
      order.push(`release ${key}`);
    });
    const res = await runPaintdexSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SUCCEEDED");
    expect(order).toEqual(["transaction", "fill", "release catalogue:apply", "release catalogue:paintdex"]);
  });

  it("does not fill on a dry run, and a failed fill does not fail the run", async () => {
    tryAcquireLock.mockResolvedValue(true);
    await runPaintdexSync({ trigger: "manual", dryRun: true }, { fetchSnapshot: async () => snapshot });
    expect(fillVariantColours).not.toHaveBeenCalled();

    db.$transaction.mockResolvedValue({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
    fillVariantColours.mockRejectedValueOnce(new Error("deadlock"));
    const res = await runPaintdexSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SUCCEEDED");
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SUCCEEDED" }) }));
  });
```

The existing tests set their own `releaseLock` behaviour with `mockRejectedValueOnce`, and resolving to `undefined` is the default for the rest.

Run: `cd worker && npx vitest run src/catalogue/run.test.ts`. Expected: PASS.

- [ ] **Step 10: `--fill-colours` on the CLI**

Replace the whole of `worker/src/catalogue/cli.ts` with:

```ts
/**
 * Manual run: `DATABASE_URL=… npx tsx src/catalogue/cli.ts [--source=paintdex|ofd] [--dry-run]`
 * Colour fill only (no network): `DATABASE_URL=… npx tsx src/catalogue/cli.ts --fill-colours`
 */
import { runCatalogueSync, withApplyLock } from "./run.js";
import { fillVariantColours } from "./colour-fill.js";
import { CATALOGUE_SOURCE_KEYS, isCatalogueSourceKey } from "./payload.js";
import { db, pool } from "../db/client.js";

async function shutdown(code: number): Promise<never> {
  await db.$disconnect();
  await pool.end();
  process.exit(code);
}

if (process.argv.includes("--fill-colours")) {
  const filled = await withApplyLock(() => fillVariantColours());
  console.log(JSON.stringify({ filled }));
  await shutdown(0);
}

const dryRun = process.argv.includes("--dry-run");
const sourceArg = process.argv.find((a) => a.startsWith("--source="))?.slice("--source=".length) ?? "paintdex";
if (!isCatalogueSourceKey(sourceArg)) {
  console.error(`Unknown source ${JSON.stringify(sourceArg.slice(0, 32))}; expected one of ${CATALOGUE_SOURCE_KEYS.join(", ")}`);
  process.exit(2);
}
const result = await runCatalogueSync(sourceArg, { trigger: "manual", dryRun });
console.log(JSON.stringify(result));
await shutdown(result.status === "FAILED" ? 1 : 0);
```

- [ ] **Step 11: Fill the sandbox and check the stored values**

```bash
(cd worker && DATABASE_URL=$SANDBOX_DB npx tsx src/catalogue/cli.ts --fill-colours)
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc 'SELECT count(*) FROM product_variants WHERE "colorHex" IS DISTINCT FROM "colourComputedFrom"'
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc 'SELECT "colourFamily", count(*) FROM product_variants GROUP BY 1 ORDER BY 2 DESC'
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc 'SELECT "colorHex", round("oklabL"::numeric,6), "colourFamily", "lightnessBand" FROM product_variants WHERE "colorHex" IN ($$#A32F26$$,$$#3D3E3D$$) LIMIT 4'
(cd worker && DATABASE_URL=$SANDBOX_DB npx tsx src/catalogue/cli.ts --fill-colours)
```

Expected:
- The first run prints `{"filled":30938}` (5,403 + 25,535 variants), or whatever the variant total is.
- The distinct count is `0`.
- Every family appears, and no row has an empty family unless its hex is null.
- `#A32F26` → `0.481604|brown|mid` and `#3D3E3D` → `0.362532|grey|dark`.
- The second fill prints `{"filled":0}`.

Also confirm that no inventory row was touched:

```bash
docker exec ds-sandbox-pg psql -U sandbox -d dragonsstash -Atc 'SELECT max("updatedAt") FROM "Paint"; SELECT max("updatedAt") FROM "Filament"'
```

Expected: the same timestamps as before this step. Note them before running the fill.

- [ ] **Step 12: Run the checks**

```bash
(cd worker && npm test && npx tsc --noEmit)
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- Worker: all tests pass. The count is 263 plus the new colour, fill, apply and run tests.
- App: all tests pass and `tsc` is clean.
- Lint: 9 errors.

Run the protected-path check. It must print nothing, because only `worker/src/catalogue/**` changed in the worker.

- [ ] **Step 13: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261211130000_variant_colour worker/src/catalogue/colour.ts worker/src/catalogue/colour.test.ts \
  worker/src/catalogue/colour-fill.ts worker/src/catalogue/colour-fill.test.ts worker/src/catalogue/apply.ts worker/src/catalogue/apply.test.ts \
  worker/src/catalogue/ofd/apply.ts worker/src/catalogue/ofd/apply.test.ts worker/src/catalogue/run.ts worker/src/catalogue/run.test.ts worker/src/catalogue/cli.ts
git commit -m "$(cat <<'EOF'
feat(worker): store OKLab colour on catalogue variants

product_variants gains OKLab/OKLCh, colour family, lightness band and
colourComputedFrom. Both applies compute them in the same write as the
hex; after each real sync (inside the apply lock) a keyset fill updates
any variant whose hex differs from its computed source. The worker
mirror shares the app's golden vectors. cli.ts --fill-colours runs the
fill alone.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: Similar paints — colour queries, `/paints/similar`, entry points [sonnet]

**Model:** sonnet (opus reviews). This task sets the query shape that Tasks 8–10 reuse: class filter, OKLab box and exact ranking. Review Focus item 4 is pinned here.

Spec §1.3 and §1.7.
- The source is either one of the user's paints (`?paint=<id>`) or a catalogue paint (`?variant=<id>`).
- The page returns up to 8 owned paints and up to 8 catalogue paints, all of the same specialty class and within ΔE ≤ 0.10. They are listed nearest first and each is labelled close, near or loose.
- Catalogue candidates are pre-filtered in SQL by an OKLab box of ±0.10 on each axis, using the worker-stored columns from Task 6, and then ranked exactly in the app. A ΔE of 0.10 or less implies that every axis is within 0.10, so the box never loses a real match.
- UNLISTED variants and products are excluded. DISCONTINUED ones are shown with a badge.
- Owned paints are computed in the app from `Paint.colorHex` (spec §1.2). Archived paints are excluded.
- A source of class `NONE`, or one without a valid hex, returns empty lists and runs no candidate queries.
- There are three entry points:
  - a "Similar" item in each paints-table row menu;
  - a "Similar" link on each catalogue row (the shared `CataloguePaintRow`, used by the explorer, gaps and goals);
  - a "Similar" link in the paint picker (`CatalogBrowser`). This link opens in a new tab so that the half-filled paint form is not lost.

**Files:**
- Create: `src/lib/colour/labels.ts`, `src/lib/colour/labels.test.ts`
- Create: `src/types/colour.types.ts`
- Create: `src/data/colour.queries.ts`, `src/data/colour.queries.test.ts`
- Create: `src/components/shared/colour-note.tsx`
- Create: `src/app/(app)/paints/_components/catalogue-paint-row.tsx`
- Create: `src/app/(app)/paints/similar/page.tsx`
- Modify: `src/app/(app)/paints/_components/paint-columns.tsx`
- Modify: `src/components/shared/catalog-browser.tsx`

**Interfaces:**
- Consumes:
  - Task 5: `hexToOklab`, `isHexColour`, `MATCH_BANDS`, `MatchBand`, `SpecialtyClass`, `TRANSLUCENT_TYPES`, `NONE_TYPES`, `TECHNICAL_TYPE`, `catalogueSpecialtyClass`, `paintSpecialtyClass`, `rankColourMatches`;
  - Task 6: the `ProductVariant.oklab*` columns;
  - existing: `AddToWishlistButton`.
- Produces, in `src/data/colour.queries.ts`:
  - `specialtyWhere(cls) → Prisma.CatalogueProductWhereInput`;
  - `oklabBoxWhere(lab, radius?) → Prisma.ProductVariantWhereInput`;
  - `storedLab(v) → Oklab | null`;
  - `getOwnedPaintColours(userId) → OwnedPaintColour[]`;
  - `CATALOGUE_PAINT_SELECT`, `CataloguePaintRowData`, `toCataloguePaintSummary(v, ownedCounts)`;
  - `getSimilarPaints(userId, {paintId} | {variantId}) → SimilarPaintsResult | null`.
- Also produces:
  - in `src/types/colour.types.ts`: `OwnedPaintColour`, `ColourMatchInfo`, `CataloguePaintSummary`, `SimilarOwnedPaint`, `SimilarCataloguePaint`, `SimilarPaintsResult`;
  - in `src/lib/colour/labels.ts`: `SPECIALTY_LABELS`, `formatDeltaE`, `matchLabel`;
  - the components `ColourNote` and `CataloguePaintRow`.
- Tasks 8–10 consume all of the above.

- [ ] **Step 1: Write the failing label test**

Create `src/lib/colour/labels.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { SPECIALTY_LABELS, formatDeltaE, matchLabel } from "./labels";
import { SPECIALTY_CLASSES } from "./specialty";

describe("colour labels", () => {
  it("formats ΔE to two decimals", () => {
    expect(formatDeltaE(0.137)).toBe("ΔE 0.14");
    expect(formatDeltaE(0)).toBe("ΔE 0.00");
  });

  it("labels a match with its band and distance", () => {
    expect(matchLabel({ band: "near", deltaE: 0.05 })).toBe("near · ΔE 0.05");
  });

  it("has a label for every specialty class", () => {
    for (const cls of SPECIALTY_CLASSES) expect(SPECIALTY_LABELS[cls]).toBeTruthy();
  });
});
```

Run: `npx vitest run src/lib/colour/labels.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 2: Implement the labels**

Create `src/lib/colour/labels.ts`:

```ts
import type { MatchBand } from "./classify";
import type { SpecialtyClass } from "./specialty";

export const SPECIALTY_LABELS: Record<SpecialtyClass, string> = {
  OPAQUE: "Opaque",
  METALLIC: "Metallic",
  TRANSLUCENT: "Contrast / wash / glaze / ink",
  TECHNICAL: "Technical",
  NONE: "Varnish / medium",
};

export function formatDeltaE(d: number): string {
  return `ΔE ${d.toFixed(2)}`;
}

export function matchLabel(m: { band: MatchBand; deltaE: number }): string {
  return `${m.band} · ${formatDeltaE(m.deltaE)}`;
}
```

Run: `npx vitest run src/lib/colour/labels.test.ts`. Expected: PASS (3 tests).

- [ ] **Step 3: Add the shared colour types**

Create `src/types/colour.types.ts`:

```ts
import type { MatchBand } from "@/lib/colour/classify";
import type { Oklab } from "@/lib/colour/oklab";
import type { SpecialtyClass } from "@/lib/colour/specialty";

/** One of the session user's non-archived paints with its app-computed colour. */
export interface OwnedPaintColour {
  id: string;
  name: string;
  brand: string;
  colorHex: string;
  catalogueVariantId: string | null;
  /** Null when the paint's hex is missing or invalid ("colour unknown"). */
  lab: Oklab | null;
  specialtyClass: SpecialtyClass;
}

export interface ColourMatchInfo {
  deltaE: number;
  band: MatchBand;
}

/** A catalogue paint as every colour page shows it. Never carries a price. */
export interface CataloguePaintSummary {
  variantId: string;
  name: string;
  brandName: string;
  rangeName: string | null;
  colorHex: string | null;
  discontinued: boolean;
  /** Non-archived paints of the session user linked to this variant. */
  owned: number;
}

export interface SimilarOwnedPaint extends ColourMatchInfo {
  id: string;
  name: string;
  brand: string;
  colorHex: string;
}

export interface SimilarCataloguePaint extends CataloguePaintSummary, ColourMatchInfo {}

export interface SimilarPaintsResult {
  source: { name: string; brandName: string | null; colorHex: string | null; specialtyClass: SpecialtyClass };
  owned: SimilarOwnedPaint[];
  catalogue: SimilarCataloguePaint[];
}
```

- [ ] **Step 4: Write the failing query tests**

Create `src/data/colour.queries.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";
import { hexToOklab } from "@/lib/colour/oklab";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getSimilarPaints, specialtyWhere } from "./colour.queries";

beforeEach(() => vi.clearAllMocks());

function paint(id: string, hex: string, finish = "Matte", extra: Record<string, unknown> = {}) {
  return { id, name: `Paint ${id}`, brand: "Citadel", colorHex: hex, finish, catalogueVariantId: null, catalogueVariant: null, ...extra };
}

function variant(id: string, hex: string, product: Record<string, unknown> = {}, status = "ACTIVE") {
  const lab = hexToOklab(hex)!;
  return {
    id, colorHex: hex, status, oklabL: lab.L, oklabA: lab.a, oklabB: lab.b,
    product: {
      name: `Cat ${id}`, status: "ACTIVE", paintType: "opaque", metallic: false,
      brand: { name: "Vallejo" }, range: { name: "Model Color" }, ...product,
    },
  };
}

describe("specialtyWhere", () => {
  it("maps each class onto product columns and keeps a null paint type opaque", () => {
    expect(specialtyWhere("METALLIC")).toEqual({ metallic: true });
    expect(specialtyWhere("TRANSLUCENT")).toEqual({ metallic: false, paintType: { in: ["contrast", "wash", "glaze", "ink"] } });
    expect(specialtyWhere("TECHNICAL")).toEqual({ metallic: false, paintType: "technical" });
    expect(specialtyWhere("NONE")).toEqual({ metallic: false, paintType: { in: ["varnish", "medium"] } });
    expect(specialtyWhere("OPAQUE")).toEqual({
      metallic: false,
      OR: [{ paintType: null }, { paintType: { notIn: ["contrast", "wash", "glaze", "ink", "technical", "varnish", "medium"] } }],
    });
  });
});

describe("getSimilarPaints", () => {
  it("restricts catalogue candidates to the source's class and an OKLab box", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(paint("p1", "#B0B0C0", "Metallic"));
    prismaMock.paint.findMany.mockResolvedValue([]);
    prismaMock.productVariant.findMany.mockResolvedValue([
      variant("v-metal", "#B4B4C4", { metallic: true }),
      // Same colour, wrong class: dropped by the exact check even if the database returned it.
      variant("v-flat", "#B0B0C0"),
    ]);

    const res = await getSimilarPaints("user-1", { paintId: "p1" });

    const where = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    const lab = hexToOklab("#B0B0C0")!;
    expect(where.oklabL.gte).toBeCloseTo(lab.L - 0.1, 10);
    expect(where.oklabL.lte).toBeCloseTo(lab.L + 0.1, 10);
    expect(where.oklabA.gte).toBeCloseTo(lab.a - 0.1, 10);
    expect(where.oklabA.lte).toBeCloseTo(lab.a + 0.1, 10);
    expect(where.oklabB.gte).toBeCloseTo(lab.b - 0.1, 10);
    expect(where.oklabB.lte).toBeCloseTo(lab.b + 0.1, 10);
    expect(where).toMatchObject({
      status: { not: "UNLISTED" },
      product: { kind: "PAINT", status: { not: "UNLISTED" }, AND: [{ metallic: true }] },
    });
    expect(res!.source.specialtyClass).toBe("METALLIC");
    expect(res!.catalogue.map((c) => c.variantId)).toEqual(["v-metal"]);
    expect(res!.catalogue[0].band).toBe("close");
  });

  it("returns nothing for a NONE or hex-less source", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(paint("p1", "#DDDDDD", "Varnish"));
    expect(await getSimilarPaints("user-1", { paintId: "p1" })).toEqual({
      source: { name: "Paint p1", brandName: "Citadel", colorHex: "#DDDDDD", specialtyClass: "NONE" },
      owned: [],
      catalogue: [],
    });

    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v1", colorHex: null, product: { name: "Mystery", paintType: "opaque", metallic: false, brand: { name: "X" } },
    });
    expect(await getSimilarPaints("user-1", { variantId: "v1" })).toMatchObject({ owned: [], catalogue: [] });

    expect(prismaMock.paint.findMany).not.toHaveBeenCalled();
    expect(prismaMock.productVariant.findMany).not.toHaveBeenCalled();
  });

  it("only reads the session user's paint", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(null);
    expect(await getSimilarPaints("user-1", { paintId: "p-other" })).toBeNull();
    expect(prismaMock.paint.findFirst.mock.calls[0][0].where).toEqual({ id: "p-other", userId: "user-1" });
  });

  it("refuses an UNLISTED or non-paint variant and an oversized id", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await getSimilarPaints("user-1", { variantId: "v9" })).toBeNull();
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({
      id: "v9", status: { not: "UNLISTED" }, product: { kind: "PAINT", status: { not: "UNLISTED" } },
    });
    expect(await getSimilarPaints("user-1", { variantId: "x".repeat(65) })).toBeNull();
    expect(prismaMock.productVariant.findFirst).toHaveBeenCalledTimes(1);
  });

  it("ranks the user's other non-archived paints of the same class, nearest first, capped at 8", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(paint("src", "#C00000"));
    prismaMock.paint.findMany.mockResolvedValue([
      paint("src", "#C00000"),
      paint("metal", "#C00000", "Metallic"),
      paint("far", "#00C000"),
      ...Array.from({ length: 10 }, (_, i) => paint(`n${i}`, `#C${i}0000`)),
    ]);
    prismaMock.productVariant.findMany.mockResolvedValue([]);

    const res = await getSimilarPaints("user-1", { paintId: "src" });

    expect(prismaMock.paint.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1", archived: false });
    expect(res!.owned.map((o) => o.id)).toEqual(["n0", "n1", "n2", "n3", "n4", "n5", "n6", "n7"]);
    expect(res!.owned[0]).toMatchObject({ deltaE: 0, band: "close" });
  });

  it("marks owned and discontinued catalogue matches and skips the source's own variant", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v-src", colorHex: "#2050A0", product: { name: "Blue", paintType: null, metallic: false, brand: { name: "Vallejo" } },
    });
    prismaMock.paint.findMany.mockResolvedValue([
      paint("p1", "#2050A0", "Matte", { catalogueVariantId: "v-own" }),
      paint("p2", "#2050A0", "Matte", { catalogueVariantId: "v-own" }),
    ]);
    prismaMock.productVariant.findMany.mockResolvedValue([
      variant("v-own", "#2252A2"),
      variant("v-old", "#2454A4", { status: "DISCONTINUED" }),
    ]);

    const res = await getSimilarPaints("user-1", { variantId: "v-src" });

    const where = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    expect(where.id).toEqual({ not: "v-src" });
    expect(where.product.AND).toEqual([specialtyWhere("OPAQUE")]);
    expect(res!.catalogue.map((c) => [c.variantId, c.owned, c.discontinued])).toEqual([["v-own", 2, false], ["v-old", 0, true]]);
    expect(res!.owned.map((o) => o.id)).toEqual(["p1", "p2"]);
  });
});
```

Run: `npx vitest run src/data/colour.queries.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 5: Implement the colour queries**

Create `src/data/colour.queries.ts`:

```ts
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { hexToOklab, type Oklab } from "@/lib/colour/oklab";
import { MATCH_BANDS } from "@/lib/colour/classify";
import {
  NONE_TYPES,
  TECHNICAL_TYPE,
  TRANSLUCENT_TYPES,
  catalogueSpecialtyClass,
  paintSpecialtyClass,
  type SpecialtyClass,
} from "@/lib/colour/specialty";
import { rankColourMatches } from "@/lib/colour/match";
import type {
  CataloguePaintSummary,
  OwnedPaintColour,
  SimilarCataloguePaint,
  SimilarOwnedPaint,
  SimilarPaintsResult,
} from "@/types/colour.types";

export const LISTED = { not: "UNLISTED" as const };
export const SIMILAR_LIMIT = 8;
const ID_MAX = 64;
/** Cap on catalogue rows read from one OKLab box (the whole paint catalogue is ~5,400 rows). */
const BOX_TAKE = 2000;
/** Cap on owned paints loaded for colour work. */
const OWNED_TAKE = 5000;

export function isValidId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= ID_MAX;
}

/** Product-level filter for one specialty class. Mirrors catalogueSpecialtyClass exactly. */
export function specialtyWhere(cls: SpecialtyClass): Prisma.CatalogueProductWhereInput {
  const translucent: string[] = [...TRANSLUCENT_TYPES];
  const none: string[] = [...NONE_TYPES];
  switch (cls) {
    case "METALLIC":
      return { metallic: true };
    case "TRANSLUCENT":
      return { metallic: false, paintType: { in: translucent } };
    case "TECHNICAL":
      return { metallic: false, paintType: TECHNICAL_TYPE };
    case "NONE":
      return { metallic: false, paintType: { in: none } };
    case "OPAQUE":
      // SQL NOT IN never matches NULL, so a missing paint type is allowed explicitly.
      return { metallic: false, OR: [{ paintType: null }, { paintType: { notIn: [...translucent, TECHNICAL_TYPE, ...none] } }] };
  }
}

/** ±radius on each OKLab axis. ΔE ≤ radius implies every axis is within radius, so no match is lost. */
export function oklabBoxWhere(lab: Oklab, radius: number = MATCH_BANDS.loose): Prisma.ProductVariantWhereInput {
  return {
    oklabL: { gte: lab.L - radius, lte: lab.L + radius },
    oklabA: { gte: lab.a - radius, lte: lab.a + radius },
    oklabB: { gte: lab.b - radius, lte: lab.b + radius },
  };
}

export function storedLab(v: { oklabL: number | null; oklabA: number | null; oklabB: number | null }): Oklab | null {
  return v.oklabL === null || v.oklabA === null || v.oklabB === null ? null : { L: v.oklabL, a: v.oklabA, b: v.oklabB };
}

const OWNED_PAINT_SELECT = {
  id: true,
  name: true,
  brand: true,
  colorHex: true,
  finish: true,
  catalogueVariantId: true,
  catalogueVariant: { select: { product: { select: { paintType: true, metallic: true } } } },
} satisfies Prisma.PaintSelect;

type OwnedPaintRow = Prisma.PaintGetPayload<{ select: typeof OWNED_PAINT_SELECT }>;

function toOwnedColour(p: OwnedPaintRow): OwnedPaintColour {
  return {
    id: p.id,
    name: p.name,
    brand: p.brand,
    colorHex: p.colorHex,
    catalogueVariantId: p.catalogueVariantId,
    lab: hexToOklab(p.colorHex),
    specialtyClass: paintSpecialtyClass(p),
  };
}

/** The session user's non-archived paints with app-computed colour (Paint has no colour columns). */
export async function getOwnedPaintColours(userId: string): Promise<OwnedPaintColour[]> {
  const rows = await prisma.paint.findMany({
    where: { userId, archived: false },
    select: OWNED_PAINT_SELECT,
    orderBy: { id: "asc" },
    take: OWNED_TAKE,
  });
  return rows.map(toOwnedColour);
}

/** How many owned paints link to each variant. */
export function ownedCountsByVariant(owned: readonly OwnedPaintColour[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const o of owned) if (o.catalogueVariantId) out.set(o.catalogueVariantId, (out.get(o.catalogueVariantId) ?? 0) + 1);
  return out;
}

export const CATALOGUE_PAINT_SELECT = {
  id: true,
  colorHex: true,
  status: true,
  oklabL: true,
  oklabA: true,
  oklabB: true,
  product: {
    select: {
      name: true,
      status: true,
      paintType: true,
      metallic: true,
      brand: { select: { name: true } },
      range: { select: { name: true } },
    },
  },
} satisfies Prisma.ProductVariantSelect;

export type CataloguePaintRowData = Prisma.ProductVariantGetPayload<{ select: typeof CATALOGUE_PAINT_SELECT }>;

export function toCataloguePaintSummary(v: CataloguePaintRowData, owned: Map<string, number>): CataloguePaintSummary {
  return {
    variantId: v.id,
    name: v.product.name,
    brandName: v.product.brand.name,
    rangeName: v.product.range?.name ?? null,
    colorHex: v.colorHex,
    discontinued: v.status === "DISCONTINUED" || v.product.status === "DISCONTINUED",
    owned: owned.get(v.id) ?? 0,
  };
}

export type SimilarSource = { paintId: string } | { variantId: string };

export async function getSimilarPaints(userId: string, source: SimilarSource): Promise<SimilarPaintsResult | null> {
  let head: SimilarPaintsResult["source"];
  let lab: Oklab | null;
  let excludePaintId: string | null = null;
  let excludeVariantId: string | null = null;

  if ("paintId" in source) {
    if (!isValidId(source.paintId)) return null;
    const paint = await prisma.paint.findFirst({ where: { id: source.paintId, userId }, select: OWNED_PAINT_SELECT });
    if (!paint) return null;
    const c = toOwnedColour(paint);
    head = { name: paint.name, brandName: paint.brand, colorHex: paint.colorHex, specialtyClass: c.specialtyClass };
    lab = c.lab;
    excludePaintId = paint.id;
    excludeVariantId = paint.catalogueVariantId;
  } else {
    if (!isValidId(source.variantId)) return null;
    const v = await prisma.productVariant.findFirst({
      where: { id: source.variantId, status: LISTED, product: { kind: "PAINT", status: LISTED } },
      select: {
        id: true,
        colorHex: true,
        product: { select: { name: true, paintType: true, metallic: true, brand: { select: { name: true } } } },
      },
    });
    if (!v) return null;
    head = { name: v.product.name, brandName: v.product.brand.name, colorHex: v.colorHex, specialtyClass: catalogueSpecialtyClass(v.product) };
    lab = hexToOklab(v.colorHex);
    excludeVariantId = v.id;
  }

  if (!lab || head.specialtyClass === "NONE") return { source: head, owned: [], catalogue: [] };
  const src = { lab, specialtyClass: head.specialtyClass };

  const [owned, variants] = await Promise.all([
    getOwnedPaintColours(userId),
    prisma.productVariant.findMany({
      where: {
        ...oklabBoxWhere(lab),
        status: LISTED,
        ...(excludeVariantId ? { id: { not: excludeVariantId } } : {}),
        product: { kind: "PAINT", status: LISTED, AND: [specialtyWhere(head.specialtyClass)] },
      },
      select: CATALOGUE_PAINT_SELECT,
      take: BOX_TAKE,
    }),
  ]);

  const ownedMatches: SimilarOwnedPaint[] = rankColourMatches(
    src,
    owned.filter((o) => o.id !== excludePaintId).map((o) => ({ item: o, lab: o.lab, specialtyClass: o.specialtyClass })),
    { limit: SIMILAR_LIMIT },
  ).map((m) => ({ id: m.item.id, name: m.item.name, brand: m.item.brand, colorHex: m.item.colorHex, deltaE: m.deltaE, band: m.band }));

  const counts = ownedCountsByVariant(owned);
  const catalogueMatches: SimilarCataloguePaint[] = rankColourMatches(
    src,
    variants.map((v) => ({ item: v, lab: storedLab(v), specialtyClass: catalogueSpecialtyClass(v.product) })),
    { limit: SIMILAR_LIMIT },
  ).map((m) => ({ ...toCataloguePaintSummary(m.item, counts), deltaE: m.deltaE, band: m.band }));

  return { source: head, owned: ownedMatches, catalogue: catalogueMatches };
}
```

Run: `npx vitest run src/data/colour.queries.test.ts`. Expected: PASS (7 tests).

- [ ] **Step 6: Add the colour note and the shared catalogue row**

Create `src/components/shared/colour-note.tsx`:

```tsx
import { cn } from "@/lib/utils";

/** Spec §1.7: swatches are approximate screen colours. Shown on every colour page. */
export function ColourNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      Swatches are approximate screen colours. Check a real swatch or colour chart before you buy.
    </p>
  );
}
```

Create `src/app/(app)/paints/_components/catalogue-paint-row.tsx`. It has no `"use client"`: it is rendered by server pages and embeds the client `AddToWishlistButton`.

```tsx
import Link from "next/link";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { AddToWishlistButton } from "@/components/shared/add-to-wishlist-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { matchLabel } from "@/lib/colour/labels";
import type { CataloguePaintSummary, ColourMatchInfo } from "@/types/colour.types";

interface CataloguePaintRowProps {
  paint: CataloguePaintSummary;
  match?: ColourMatchInfo;
  wishlisted?: boolean;
  isNew?: boolean;
  /** Extra actions after "Add to wishlist" (for example a dismiss button). */
  children?: React.ReactNode;
}

/** One catalogue paint: swatch, name, brand/range, badges, "Similar" and "Add to wishlist". Never shows a price. */
export function CataloguePaintRow({ paint, match, wishlisted, isNew, children }: CataloguePaintRowProps) {
  return (
    <div className="flex items-center gap-3 py-1.5 text-sm">
      {paint.colorHex ? (
        <ColorSwatch hex={paint.colorHex} size="md" className="shrink-0" />
      ) : (
        <div className="h-6 w-6 shrink-0 rounded-sm border border-dashed border-border" title="No colour" />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{paint.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {paint.brandName}
          {paint.rangeName ? ` · ${paint.rangeName}` : ""}
        </p>
      </div>
      {match && <Badge variant="secondary" className="shrink-0 text-xs">{matchLabel(match)}</Badge>}
      {paint.owned > 0 && <Badge className="shrink-0 text-xs">Owned{paint.owned > 1 ? ` ×${paint.owned}` : ""}</Badge>}
      {wishlisted && <Badge variant="outline" className="shrink-0 text-xs">Wishlisted</Badge>}
      {isNew && <Badge className="shrink-0 text-xs">New</Badge>}
      {paint.discontinued && <Badge variant="outline" className="shrink-0 text-xs">Discontinued</Badge>}
      <Button variant="ghost" size="sm" asChild>
        <Link href={`/paints/similar?variant=${encodeURIComponent(paint.variantId)}`}>Similar</Link>
      </Button>
      <AddToWishlistButton variantId={paint.variantId} />
      {children}
    </div>
  );
}
```

- [ ] **Step 7: Add the `/paints/similar` page**

Create `src/app/(app)/paints/similar/page.tsx`:

```tsx
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { ColourNote } from "@/components/shared/colour-note";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getSimilarPaints, type SimilarSource } from "@/data/colour.queries";
import { isHexColour } from "@/lib/colour/oklab";
import { SPECIALTY_LABELS, matchLabel } from "@/lib/colour/labels";
import { CataloguePaintRow } from "../_components/catalogue-paint-row";

export const dynamic = "force-dynamic";

interface SimilarPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SimilarPaintsPage({ searchParams }: SimilarPageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const sp = await searchParams;
  const source: SimilarSource | null =
    typeof sp.paint === "string" ? { paintId: sp.paint } : typeof sp.variant === "string" ? { variantId: sp.variant } : null;
  if (!source) notFound();

  const result = await getSimilarPaints(session.user.id, source);
  if (!result) notFound();
  const head = result.source;

  const reason =
    head.specialtyClass === "NONE"
      ? "Varnishes and mediums are not colours, so they are never matched."
      : !isHexColour(head.colorHex)
        ? "This paint has no colour value, so it cannot be matched."
        : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Similar paints"
        description={`${head.name}${head.brandName ? ` · ${head.brandName}` : ""} · ${SPECIALTY_LABELS[head.specialtyClass]}`}
      />
      <div className="flex items-center gap-3">
        {isHexColour(head.colorHex) && <ColorSwatch hex={head.colorHex} size="lg" />}
        <ColourNote />
      </div>

      {reason ? (
        <p className="text-sm text-muted-foreground">{reason}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">In your collection ({result.owned.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {result.owned.length === 0 ? (
                <p className="text-sm text-muted-foreground">None of your paints of this type are within ΔE 0.10.</p>
              ) : (
                result.owned.map((p) => (
                  <div key={p.id} className="flex items-center gap-3 py-1.5 text-sm">
                    <ColorSwatch hex={p.colorHex} size="md" className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{p.name}</p>
                      <p className="truncate text-xs text-muted-foreground">{p.brand}</p>
                    </div>
                    <Badge variant="secondary" className="shrink-0 text-xs">{matchLabel(p)}</Badge>
                    <Button variant="ghost" size="sm" asChild>
                      <Link href={`/paints/similar?paint=${encodeURIComponent(p.id)}`}>Similar</Link>
                    </Button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">From the catalogue ({result.catalogue.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {result.catalogue.length === 0 ? (
                <p className="text-sm text-muted-foreground">No catalogue paint of this type is within ΔE 0.10.</p>
              ) : (
                result.catalogue.map((c) => <CataloguePaintRow key={c.variantId} paint={c} match={c} />)
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
```

`notFound()` and `redirect()` return `never`, so `source`, `result` and `session.user.id` narrow correctly after them.

- [ ] **Step 8: Add the "Similar" entry points**

In `src/app/(app)/paints/_components/paint-columns.tsx`, replace

```tsx
import { MoreHorizontal, Pencil, Archive, Trash2, Droplet } from "lucide-react";
```

with

```tsx
import Link from "next/link";
import { MoreHorizontal, Pencil, Archive, Trash2, Droplet, Palette } from "lucide-react";
```

and in the same file replace

```tsx
            <DropdownMenuItem onClick={() => onLogUsage(row.original)}>
              <Droplet className="mr-2 h-3.5 w-3.5" />
              Log Usage
            </DropdownMenuItem>
```

with

```tsx
            <DropdownMenuItem onClick={() => onLogUsage(row.original)}>
              <Droplet className="mr-2 h-3.5 w-3.5" />
              Log Usage
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`/paints/similar?paint=${encodeURIComponent(row.original.id)}`}>
                <Palette className="mr-2 h-3.5 w-3.5" />
                Similar
              </Link>
            </DropdownMenuItem>
```

In `src/components/shared/catalog-browser.tsx`, replace

```tsx
                  {item.status === "DISCONTINUED" && (
                    <Badge variant="outline" className="shrink-0 text-xs">Discontinued</Badge>
                  )}
```

with

```tsx
                  {item.status === "DISCONTINUED" && (
                    <Badge variant="outline" className="shrink-0 text-xs">Discontinued</Badge>
                  )}

                  {/* Opens in a new tab so the half-filled form survives; stopPropagation keeps cmdk from selecting the row. */}
                  {item.type === "paint" && item.variantId && (
                    <a
                      href={`/paints/similar?variant=${encodeURIComponent(item.variantId)}`}
                      target="_blank"
                      rel="noopener"
                      onClick={(e) => e.stopPropagation()}
                      className="shrink-0 text-xs text-muted-foreground underline"
                    >
                      Similar
                    </a>
                  )}
```

- [ ] **Step 9: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- all tests pass, with 10 more than after Task 6 (3 label tests and 7 query tests);
- `tsc` is clean;
- lint still shows the 9 baseline errors, none in the new files.

Then run the protected-paths command from Global Constraints. Expected: no output.

- [ ] **Step 10: Commit**

```bash
git add src/lib/colour/labels.ts src/lib/colour/labels.test.ts src/types/colour.types.ts \
  src/data/colour.queries.ts src/data/colour.queries.test.ts src/components/shared/colour-note.tsx \
  'src/app/(app)/paints/_components/catalogue-paint-row.tsx' 'src/app/(app)/paints/similar' \
  'src/app/(app)/paints/_components/paint-columns.tsx' src/components/shared/catalog-browser.tsx
git commit -m "$(cat <<'EOF'
feat(colour): similar paints from a paint or a catalogue variant

Same specialty class only, ΔE ≤ 0.10, nearest first with close/near/loose
labels. Catalogue candidates come from an OKLab box on the worker-stored
columns and are ranked exactly in the app; owned paints are computed on
load. UNLISTED excluded, DISCONTINUED badged, NONE or hex-less sources
return nothing. Entry points: paints row menu, catalogue rows, picker.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: Paint explorer — `/paints/explore` with server-side filters and pagination [sonnet]

**Model:** sonnet. This is a query plus a page, built on the Task 7 helpers.

Spec §1.4.
- The explorer is a server-paginated browse of catalogue paints, 48 per page.
- UNLISTED variants and products are hidden unless the "Include unlisted" box is ticked. It is off by default.
- Filters:
  - brand and range (catalogue ids; the range list appears once a brand is chosen);
  - paint type (the raw Paintdex type);
  - specialty class;
  - colour family and lightness band (the worker-stored columns);
  - ownership: owned, missing or wishlisted;
  - "New in followed ranges".
- Sort is by name, or by hue then lightness (`oklchH` with nulls last, then `oklabL`).
- Rows use `CataloguePaintRow`: swatch, name, brand/range, badges (Owned ×n, Wishlisted, Discontinued, New, Unlisted), "Similar" and "Add to wishlist".
- Owned means a non-archived paint of the session user linked to the variant. Wishlisted means an open (unpurchased) wishlist item of the session user linked to the variant.
- The filter form is a plain GET form, so the page needs no client JavaScript beyond the wishlist button.
- "New in followed ranges" uses the same per-source baseline rule as `/ranges`. `sourceBaselines` is therefore exported from `range-progress.queries.ts`.

**Files:**
- Create: `src/schemas/paint-explorer.schema.ts`, `src/schemas/paint-explorer.schema.test.ts`
- Create: `src/app/(app)/paints/explore/page.tsx`
- Modify: `src/data/colour.queries.ts`, `src/data/colour.queries.test.ts`
- Modify: `src/types/colour.types.ts`
- Modify: `src/data/range-progress.queries.ts` (export `sourceBaselines`)
- Modify: `src/app/(app)/paints/_components/paint-table.tsx` (header link)

**Interfaces:**
- Consumes:
  - Task 7: `specialtyWhere`, `CATALOGUE_PAINT_SELECT`, `toCataloguePaintSummary`, `LISTED`, `CataloguePaintRow`, `ColourNote`, `SPECIALTY_LABELS`;
  - Task 5: `COLOUR_FAMILIES`, `LIGHTNESS_BANDS`, `SPECIALTY_CLASSES`;
  - existing: `isNewRelease`, `NEW_RELEASE_WINDOW_DAYS`.
- Produces:
  - `PAINT_TYPES`, `EXPLORER_PER_PAGE = 48`, `ExplorerFilters`, `parseExplorerFilters(searchParams)`, `explorerQuery(filters) → string`;
  - `getPaintExplorer(userId, filters, now?) → ExplorerResult`;
  - `getExplorerOptions(brandId?) → ExplorerOptions`;
  - `getWishlistedVariantIds(userId) → Set<string>` (Tasks 9 and 10 reuse it) and `getUserVariantLinks(userId) → { owned: Map<string, number>; wishlisted: Set<string> }`;
  - the exported `sourceBaselines()`;
  - the types `ExplorerRow`, `ExplorerResult`, `ExplorerOptions`.

- [ ] **Step 1: Write the failing filter-parser test**

Create `src/schemas/paint-explorer.schema.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { explorerQuery, parseExplorerFilters } from "./paint-explorer.schema";

describe("parseExplorerFilters", () => {
  it("keeps valid values and drops invalid ones", () => {
    expect(
      parseExplorerFilters({
        brand: "b1", range: "", type: "wash", specialty: "METALLIC", family: "blue", band: "light",
        own: "owned", fresh: "1", unlisted: "1", sort: "hue", page: "3",
      }),
    ).toEqual({
      brandId: "b1", rangeId: undefined, paintType: "wash", specialty: "METALLIC", family: "blue", band: "light",
      ownership: "owned", fresh: true, includeUnlisted: true, sort: "hue", page: 3,
    });

    expect(
      parseExplorerFilters({
        brand: "x".repeat(65), type: "paste", specialty: "SHINY", family: "beige", band: "neon",
        own: "all", sort: "price", page: "0", fresh: "yes",
      }),
    ).toEqual({
      brandId: undefined, rangeId: undefined, paintType: undefined, specialty: undefined, family: undefined, band: undefined,
      ownership: undefined, fresh: false, includeUnlisted: false, sort: "name", page: 1,
    });
  });

  it("ignores repeated parameters", () => {
    expect(parseExplorerFilters({ brand: ["a", "b"] }).brandId).toBeUndefined();
  });

  it("serialises only the set filters, so links round-trip", () => {
    const f = parseExplorerFilters({ family: "blue", fresh: "1", sort: "hue", page: "2" });
    expect(explorerQuery(f)).toBe("family=blue&fresh=1&sort=hue&page=2");
    expect(explorerQuery({ ...f, page: 1, sort: "name" })).toBe("family=blue&fresh=1");
    expect(parseExplorerFilters(Object.fromEntries(new URLSearchParams(explorerQuery(f))))).toEqual(f);
  });
});
```

Run: `npx vitest run src/schemas/paint-explorer.schema.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 2: Implement the filter parser**

Create `src/schemas/paint-explorer.schema.ts`:

```ts
import { z } from "zod/v4";
import { COLOUR_FAMILIES, LIGHTNESS_BANDS, type ColourFamily, type LightnessBand } from "@/lib/colour/classify";
import { SPECIALTY_CLASSES, type SpecialtyClass } from "@/lib/colour/specialty";

/** Paintdex paint types (CatalogueProduct.paintType). */
export const PAINT_TYPES = ["opaque", "contrast", "wash", "glaze", "ink", "primer", "technical", "varnish", "medium"] as const;
export type PaintType = (typeof PAINT_TYPES)[number];

export const EXPLORER_OWNERSHIP = ["owned", "missing", "wishlisted"] as const;
export type ExplorerOwnership = (typeof EXPLORER_OWNERSHIP)[number];

export const EXPLORER_PER_PAGE = 48;

export interface ExplorerFilters {
  brandId?: string;
  rangeId?: string;
  paintType?: PaintType;
  specialty?: SpecialtyClass;
  family?: ColourFamily;
  band?: LightnessBand;
  ownership?: ExplorerOwnership;
  fresh: boolean;
  includeUnlisted: boolean;
  sort: "name" | "hue";
  page: number;
}

const idSchema = z.string().min(1).max(64);
const pageSchema = z.coerce.number().int().min(1).max(10_000);

interface Parser<T> {
  safeParse(v: unknown): { success: boolean; data?: T };
}

/** One query-string value through a schema; repeated, empty or invalid values are ignored. */
function pick<T>(schema: Parser<T>, v: string | string[] | undefined): T | undefined {
  if (typeof v !== "string" || v === "") return undefined;
  const r = schema.safeParse(v);
  return r.success ? r.data : undefined;
}

export function parseExplorerFilters(sp: Record<string, string | string[] | undefined>): ExplorerFilters {
  return {
    brandId: pick(idSchema, sp.brand),
    rangeId: pick(idSchema, sp.range),
    paintType: pick(z.enum(PAINT_TYPES), sp.type),
    specialty: pick(z.enum(SPECIALTY_CLASSES), sp.specialty),
    family: pick(z.enum(COLOUR_FAMILIES), sp.family),
    band: pick(z.enum(LIGHTNESS_BANDS), sp.band),
    ownership: pick(z.enum(EXPLORER_OWNERSHIP), sp.own),
    fresh: sp.fresh === "1",
    includeUnlisted: sp.unlisted === "1",
    sort: pick(z.enum(["name", "hue"]), sp.sort) ?? "name",
    page: pick(pageSchema, sp.page) ?? 1,
  };
}

/** The query string for a filter set, with defaults left out. */
export function explorerQuery(f: ExplorerFilters): string {
  const q = new URLSearchParams();
  if (f.brandId) q.set("brand", f.brandId);
  if (f.rangeId) q.set("range", f.rangeId);
  if (f.paintType) q.set("type", f.paintType);
  if (f.specialty) q.set("specialty", f.specialty);
  if (f.family) q.set("family", f.family);
  if (f.band) q.set("band", f.band);
  if (f.ownership) q.set("own", f.ownership);
  if (f.fresh) q.set("fresh", "1");
  if (f.includeUnlisted) q.set("unlisted", "1");
  if (f.sort !== "name") q.set("sort", f.sort);
  if (f.page > 1) q.set("page", String(f.page));
  return q.toString();
}
```

Run: `npx vitest run src/schemas/paint-explorer.schema.test.ts`. Expected: PASS (3 tests).

- [ ] **Step 3: Export `sourceBaselines` and add the explorer types**

In `src/data/range-progress.queries.ts`, replace

```ts
async function sourceBaselines(): Promise<Map<string, Date>> {
```

with

```ts
export async function sourceBaselines(): Promise<Map<string, Date>> {
```

Append to `src/types/colour.types.ts`:

```ts

export interface ExplorerRow extends CataloguePaintSummary {
  wishlisted: boolean;
  isNew: boolean;
  /** Only possible when "include unlisted" is on. */
  unlisted: boolean;
}

export interface ExplorerResult {
  rows: ExplorerRow[];
  total: number;
  page: number;
  pageCount: number;
}

export interface ExplorerOptions {
  brands: { id: string; name: string }[];
  /** Ranges of the selected brand; empty until a brand is chosen. */
  ranges: { id: string; name: string }[];
}
```

- [ ] **Step 4: Write the failing explorer query tests**

In `src/data/colour.queries.test.ts`, replace

```ts
import { getSimilarPaints, specialtyWhere } from "./colour.queries";
```

with

```ts
import { getPaintExplorer, getSimilarPaints, specialtyWhere } from "./colour.queries";
import type { ExplorerFilters } from "@/schemas/paint-explorer.schema";
```

Append to the end of `src/data/colour.queries.test.ts`:

```ts

describe("getPaintExplorer", () => {
  const base: ExplorerFilters = { fresh: false, includeUnlisted: false, sort: "name", page: 1 };

  function mockExplorer(opts: {
    paints?: unknown[]; wishes?: unknown[]; follows?: unknown[]; runs?: unknown[]; variants?: unknown[]; total?: number;
  } = {}) {
    prismaMock.paint.findMany.mockResolvedValue(opts.paints ?? []);
    prismaMock.wishlistItem.findMany.mockResolvedValue(opts.wishes ?? []);
    prismaMock.rangeFollow.findMany.mockResolvedValue(opts.follows ?? []);
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue(opts.runs ?? []);
    prismaMock.productVariant.findMany.mockResolvedValue(opts.variants ?? []);
    prismaMock.productVariant.count.mockResolvedValue(opts.total ?? 0);
  }

  it("hides UNLISTED unless asked and filters colour on the stored columns", async () => {
    mockExplorer();
    await getPaintExplorer("user-1", { ...base, family: "blue", band: "light", specialty: "METALLIC", brandId: "b1" });
    const where = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      status: { not: "UNLISTED" },
      colourFamily: "blue",
      lightnessBand: "light",
      product: { kind: "PAINT", status: { not: "UNLISTED" }, AND: [{ brandId: "b1" }, { metallic: true }] },
    });
    expect(prismaMock.productVariant.count.mock.calls[0][0]).toEqual({ where });

    vi.clearAllMocks();
    mockExplorer();
    await getPaintExplorer("user-1", { ...base, includeUnlisted: true });
    const all = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    expect(all.status).toBeUndefined();
    expect(all.product.status).toBeUndefined();
  });

  it("filters by ownership from the session user's linked paints and open wishlist items", async () => {
    mockExplorer({ paints: [{ catalogueVariantId: "v1" }], wishes: [{ catalogueVariantId: "v2" }] });
    await getPaintExplorer("user-1", { ...base, ownership: "owned" });
    await getPaintExplorer("user-1", { ...base, ownership: "missing" });
    await getPaintExplorer("user-1", { ...base, ownership: "wishlisted" });
    expect(prismaMock.productVariant.findMany.mock.calls.map((c) => c[0].where.AND)).toEqual([
      [{ id: { in: ["v1"] } }],
      [{ id: { notIn: ["v1"] } }],
      [{ id: { in: ["v2"] } }],
    ]);
    expect(prismaMock.paint.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1", archived: false, catalogueVariantId: { not: null } });
    expect(prismaMock.wishlistItem.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1", purchasedAt: null, catalogueVariantId: { not: null } });
  });

  it("returns an empty page without reading variants when 'new in followed ranges' has nothing to show", async () => {
    mockExplorer({ follows: [], runs: [{ sourceId: "s1", _min: { finishedAt: new Date("2026-12-01T00:00:00Z") } }] });
    expect(await getPaintExplorer("user-1", { ...base, fresh: true })).toEqual({ rows: [], total: 0, page: 1, pageCount: 0 });
    expect(prismaMock.productVariant.findMany).not.toHaveBeenCalled();
  });

  it("limits 'new in followed ranges' to followed ranges and post-baseline records", async () => {
    const now = new Date("2026-12-20T00:00:00Z");
    const baseline = new Date("2026-12-01T00:00:00Z");
    mockExplorer({ follows: [{ rangeId: "r1" }], runs: [{ sourceId: "s1", _min: { finishedAt: baseline } }] });
    await getPaintExplorer("user-1", { ...base, fresh: true }, now);
    const where = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    expect(where.product.AND).toContainEqual({ rangeId: { in: ["r1"] } });
    expect(where.AND).toContainEqual({
      sourceRecords: {
        some: {
          missingSince: null,
          OR: [{ sourceId: "s1", firstSeenAt: { gt: baseline, gte: new Date("2026-11-20T00:00:00Z"), lte: now } }],
        },
      },
    });
  });

  it("sorts by hue then lightness and pages 48 at a time", async () => {
    mockExplorer({ total: 100 });
    const res = await getPaintExplorer("user-1", { ...base, sort: "hue", page: 2 });
    const args = prismaMock.productVariant.findMany.mock.calls[0][0];
    expect(args.orderBy).toEqual([{ oklchH: { sort: "asc", nulls: "last" } }, { oklabL: "asc" }, { id: "asc" }]);
    expect(args.skip).toBe(48);
    expect(args.take).toBe(48);
    expect(res).toMatchObject({ total: 100, page: 2, pageCount: 3 });
  });

  it("maps rows with owned, wishlisted, new and unlisted flags", async () => {
    const now = new Date("2026-12-20T00:00:00Z");
    mockExplorer({
      paints: [{ catalogueVariantId: "v1" }, { catalogueVariantId: "v1" }],
      wishes: [{ catalogueVariantId: "v1" }],
      runs: [{ sourceId: "s1", _min: { finishedAt: new Date("2026-12-01T00:00:00Z") } }],
      variants: [{ ...variant("v1", "#2050A0", {}, "UNLISTED"), sourceRecords: [{ sourceId: "s1", firstSeenAt: new Date("2026-12-18T00:00:00Z") }] }],
      total: 1,
    });
    const res = await getPaintExplorer("user-1", { ...base, includeUnlisted: true }, now);
    expect(res.rows).toEqual([{
      variantId: "v1", name: "Cat v1", brandName: "Vallejo", rangeName: "Model Color", colorHex: "#2050A0",
      discontinued: false, owned: 2, wishlisted: true, isNew: true, unlisted: true,
    }]);
  });
});
```

Run: `npx vitest run src/data/colour.queries.test.ts`. Expected: FAIL (`getPaintExplorer` is not exported).

- [ ] **Step 5: Implement the explorer query**

In `src/data/colour.queries.ts`, replace

```ts
import { rankColourMatches } from "@/lib/colour/match";
```

with

```ts
import { rankColourMatches } from "@/lib/colour/match";
import { isNewRelease, NEW_RELEASE_WINDOW_DAYS } from "@/lib/catalogue/new-release";
import { sourceBaselines } from "@/data/range-progress.queries";
import { EXPLORER_PER_PAGE, type ExplorerFilters } from "@/schemas/paint-explorer.schema";
```

and in the same file replace

```ts
import type {
  CataloguePaintSummary,
  OwnedPaintColour,
```

with

```ts
import type {
  CataloguePaintSummary,
  ExplorerOptions,
  ExplorerResult,
  ExplorerRow,
  OwnedPaintColour,
```

Append to `src/data/colour.queries.ts`:

```ts

const DAY_MS = 24 * 60 * 60 * 1000;

/** Variants on the session user's open (unpurchased) wishlist items. */
export async function getWishlistedVariantIds(userId: string): Promise<Set<string>> {
  const wishes = await prisma.wishlistItem.findMany({
    where: { userId, purchasedAt: null, catalogueVariantId: { not: null } },
    select: { catalogueVariantId: true },
  });
  return new Set(wishes.map((w) => w.catalogueVariantId).filter((id): id is string => id !== null));
}

/** Variants the session user owns (non-archived, linked; with counts) and has on an open wishlist item. */
export async function getUserVariantLinks(userId: string): Promise<{ owned: Map<string, number>; wishlisted: Set<string> }> {
  const [paints, wishlisted] = await Promise.all([
    prisma.paint.findMany({ where: { userId, archived: false, catalogueVariantId: { not: null } }, select: { catalogueVariantId: true } }),
    getWishlistedVariantIds(userId),
  ]);
  const owned = new Map<string, number>();
  for (const p of paints) if (p.catalogueVariantId) owned.set(p.catalogueVariantId, (owned.get(p.catalogueVariantId) ?? 0) + 1);
  return { owned, wishlisted };
}

const EXPLORER_SELECT = {
  ...CATALOGUE_PAINT_SELECT,
  sourceRecords: { orderBy: { firstSeenAt: "asc" as const }, take: 1, select: { sourceId: true, firstSeenAt: true } },
} satisfies Prisma.ProductVariantSelect;

export async function getPaintExplorer(userId: string, f: ExplorerFilters, now = new Date()): Promise<ExplorerResult> {
  const empty: ExplorerResult = { rows: [], total: 0, page: f.page, pageCount: 0 };
  const [{ owned, wishlisted }, follows, baselines] = await Promise.all([
    getUserVariantLinks(userId),
    f.fresh ? prisma.rangeFollow.findMany({ where: { userId }, select: { rangeId: true } }) : Promise.resolve([]),
    sourceBaselines(),
  ]);

  const productAnd: Prisma.CatalogueProductWhereInput[] = [];
  if (f.brandId) productAnd.push({ brandId: f.brandId });
  if (f.rangeId) productAnd.push({ rangeId: f.rangeId });
  if (f.paintType) productAnd.push({ paintType: f.paintType });
  if (f.specialty) productAnd.push(specialtyWhere(f.specialty));

  const variantAnd: Prisma.ProductVariantWhereInput[] = [];
  if (f.ownership === "owned") variantAnd.push({ id: { in: [...owned.keys()] } });
  if (f.ownership === "missing") variantAnd.push({ id: { notIn: [...owned.keys()] } });
  if (f.ownership === "wishlisted") variantAnd.push({ id: { in: [...wishlisted] } });

  if (f.fresh) {
    // Same rule as getNewInFollowedRanges: after the source's first real import, within the window.
    const since = new Date(now.getTime() - NEW_RELEASE_WINDOW_DAYS * DAY_MS);
    const conditions = [...baselines.entries()].map(([sourceId, baseline]) => ({
      sourceId,
      firstSeenAt: { gt: baseline, gte: since, lte: now },
    }));
    if (follows.length === 0 || conditions.length === 0) return empty;
    productAnd.push({ rangeId: { in: follows.map((x) => x.rangeId) } });
    variantAnd.push({ sourceRecords: { some: { missingSince: null, OR: conditions } } });
  }

  const where: Prisma.ProductVariantWhereInput = {
    ...(f.includeUnlisted ? {} : { status: LISTED }),
    ...(f.family ? { colourFamily: f.family } : {}),
    ...(f.band ? { lightnessBand: f.band } : {}),
    product: { kind: "PAINT", ...(f.includeUnlisted ? {} : { status: LISTED }), AND: productAnd },
    AND: variantAnd,
  };
  const orderBy: Prisma.ProductVariantOrderByWithRelationInput[] =
    f.sort === "hue"
      ? [{ oklchH: { sort: "asc", nulls: "last" } }, { oklabL: "asc" }, { id: "asc" }]
      : [{ product: { name: "asc" } }, { id: "asc" }];

  const [variants, total] = await Promise.all([
    prisma.productVariant.findMany({
      where,
      orderBy,
      skip: (f.page - 1) * EXPLORER_PER_PAGE,
      take: EXPLORER_PER_PAGE,
      select: EXPLORER_SELECT,
    }),
    prisma.productVariant.count({ where }),
  ]);

  const rows: ExplorerRow[] = variants.map((v) => {
    const rec = v.sourceRecords[0];
    return {
      ...toCataloguePaintSummary(v, owned),
      wishlisted: wishlisted.has(v.id),
      isNew: rec ? isNewRelease(rec.firstSeenAt, baselines.get(rec.sourceId) ?? null, now) : false,
      unlisted: v.status === "UNLISTED" || v.product.status === "UNLISTED",
    };
  });
  return { rows, total, page: f.page, pageCount: Math.ceil(total / EXPLORER_PER_PAGE) };
}

/** Brand list for the filter form, plus the selected brand's paint ranges. */
export async function getExplorerOptions(brandId?: string): Promise<ExplorerOptions> {
  const [brands, ranges] = await Promise.all([
    prisma.catalogueBrand.findMany({
      where: { products: { some: { kind: "PAINT", status: LISTED } } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    brandId
      ? prisma.productRange.findMany({ where: { brandId, kind: "PAINT" }, orderBy: { name: "asc" }, select: { id: true, name: true } })
      : Promise.resolve([]),
  ]);
  return { brands, ranges };
}
```

Run: `npx vitest run src/data/colour.queries.test.ts src/data/range-progress.queries.test.ts`. Expected: PASS (`colour.queries.test.ts` has 13 tests).

- [ ] **Step 6: Add the explorer page**

Create `src/app/(app)/paints/explore/page.tsx`:

```tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColourNote } from "@/components/shared/colour-note";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getExplorerOptions, getPaintExplorer } from "@/data/colour.queries";
import { COLOUR_FAMILIES, LIGHTNESS_BANDS } from "@/lib/colour/classify";
import { SPECIALTY_CLASSES } from "@/lib/colour/specialty";
import { SPECIALTY_LABELS } from "@/lib/colour/labels";
import { EXPLORER_OWNERSHIP, PAINT_TYPES, explorerQuery, parseExplorerFilters } from "@/schemas/paint-explorer.schema";
import { CataloguePaintRow } from "../_components/catalogue-paint-row";

export const dynamic = "force-dynamic";

interface ExplorePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function FilterSelect({
  name, label, value, options, anyLabel = "Any",
}: {
  name: string; label: string; value?: string; options: readonly (readonly [string, string])[]; anyLabel?: string | null;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <select
        name={name}
        defaultValue={value ?? ""}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      >
        {anyLabel !== null && <option value="">{anyLabel}</option>}
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

export default async function ExplorePaintsPage({ searchParams }: ExplorePageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const f = parseExplorerFilters(await searchParams);
  const [result, options] = await Promise.all([getPaintExplorer(session.user.id, f), getExplorerOptions(f.brandId)]);
  const pageHref = (page: number) => {
    const q = explorerQuery({ ...f, page });
    return q ? `/paints/explore?${q}` : "/paints/explore";
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Explore paints" description="Browse the paint catalogue by brand, range, type and colour.">
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints">Back to paints</Link>
        </Button>
      </PageHeader>
      <ColourNote />

      <form method="get" className="flex flex-wrap items-end gap-3">
        <FilterSelect name="brand" label="Brand" value={f.brandId} options={options.brands.map((b) => [b.id, b.name] as const)} />
        {options.ranges.length > 0 && (
          <FilterSelect name="range" label="Range" value={f.rangeId} options={options.ranges.map((r) => [r.id, r.name] as const)} />
        )}
        <FilterSelect name="type" label="Paint type" value={f.paintType} options={PAINT_TYPES.map((t) => [t, capitalise(t)] as const)} />
        <FilterSelect name="specialty" label="Kind" value={f.specialty} options={SPECIALTY_CLASSES.map((c) => [c, SPECIALTY_LABELS[c]] as const)} />
        <FilterSelect name="family" label="Colour" value={f.family} options={COLOUR_FAMILIES.map((c) => [c, capitalise(c)] as const)} />
        <FilterSelect name="band" label="Lightness" value={f.band} options={LIGHTNESS_BANDS.map((b) => [b, capitalise(b)] as const)} />
        <FilterSelect name="own" label="Ownership" value={f.ownership} options={EXPLORER_OWNERSHIP.map((o) => [o, capitalise(o)] as const)} />
        <FilterSelect name="sort" label="Sort" value={f.sort} anyLabel={null} options={[["name", "Name"], ["hue", "Hue, then lightness"]] as const} />
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" name="fresh" value="1" defaultChecked={f.fresh} />
          New in followed ranges
        </label>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" name="unlisted" value="1" defaultChecked={f.includeUnlisted} />
          Include unlisted
        </label>
        <Button type="submit" size="sm">Apply</Button>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/paints/explore">Reset</Link>
        </Button>
      </form>

      <p className="text-sm text-muted-foreground">
        {result.total} {result.total === 1 ? "paint" : "paints"}
        {result.pageCount > 1 ? ` · page ${result.page} of ${result.pageCount}` : ""}
      </p>

      <Card>
        <CardContent className="pt-6">
          {result.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No catalogue paints match these filters.</p>
          ) : (
            result.rows.map((r) => (
              <CataloguePaintRow key={r.variantId} paint={r} wishlisted={r.wishlisted} isNew={r.isNew}>
                {r.unlisted && <Badge variant="outline" className="shrink-0 text-xs">Unlisted</Badge>}
              </CataloguePaintRow>
            ))
          )}
        </CardContent>
      </Card>

      {result.pageCount > 1 && (
        <div className="flex items-center justify-between">
          {result.page > 1 ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={pageHref(result.page - 1)}>Previous</Link>
            </Button>
          ) : <span />}
          {result.page < result.pageCount ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={pageHref(result.page + 1)}>Next</Link>
            </Button>
          ) : <span />}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 7: Link the explorer from the paints page**

In `src/app/(app)/paints/_components/paint-table.tsx`, replace

```tsx
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints/link">Match to catalogue</Link>
        </Button>
```

with

```tsx
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints/link">Match to catalogue</Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints/explore">Explore</Link>
        </Button>
```

- [ ] **Step 8: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- all tests pass, with 9 more than after Task 7 (3 parser tests and 6 explorer tests);
- `tsc` is clean;
- lint shows the 9 baseline errors only.

Then run the protected-paths command. Expected: no output.

- [ ] **Step 9: Commit**

```bash
git add src/schemas/paint-explorer.schema.ts src/schemas/paint-explorer.schema.test.ts \
  src/data/colour.queries.ts src/data/colour.queries.test.ts src/types/colour.types.ts \
  src/data/range-progress.queries.ts 'src/app/(app)/paints/explore' 'src/app/(app)/paints/_components/paint-table.tsx'
git commit -m "$(cat <<'EOF'
feat(colour): paint explorer with colour, type and ownership filters

Server-paginated (48) browse of catalogue paints. Filters on brand,
range, paint type, specialty class, the worker-stored colour family and
lightness band, owned/missing/wishlisted and new-in-followed-ranges;
sort by name or hue then lightness. UNLISTED stays hidden unless asked.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 9: Gaps in my collection — `/paints/gaps` and `colour_suggestion_dismissals` [sonnet]

**Model:** sonnet. This task adds one additive table, one query built on the Task 5 cells and the Task 7 helpers, and two small actions.

Spec §1.5, §1.7 and §1.8.
- The cells are the 29 reachable family × band cells (`COLOUR_CELLS`).
- A cell is a **gap** when both of these hold:
  - none of the user's non-archived paints of the selected specialty class (default `OPAQUE`) with a known colour falls in it;
  - the catalogue has at least one ACTIVE paint (variant and product ACTIVE) of that class in it, within the brand and paint-type filters.
- Owned colours are computed in the app. Catalogue cells come from the worker-stored `colourFamily` and `lightnessBand`, which use the same rules.
- Each gap shows two things:
  - an explanation, e.g. "No light blue. Nearest owned: Ultramarine, ΔE 0.14";
  - up to 5 ACTIVE catalogue paints nearest the cell centre (`cellCentre`). Paints the user already owns, and suggestions the user dismissed, are skipped.
- `NONE` is not offered as a class: varnish and medium never match.
- Dismissal keys are `gap:<family>:<band>:<class>` and `suggest:<contextKey>:<variantId>`. Gap suggestions use the context `gap-<family>-<band>-<class>`; Task 10 uses `target-<targetId>`.
- `dismissColourSuggestion(key)` upserts a dismissal for the session user and is shared with Task 10. `resetGapDismissals()` deletes only the session user's gap dismissals and gap-suggestion dismissals.
- The table is written only by the app. The worker never touches it.

**Files:**
- Create: `prisma/migrations/20261211140000_colour_dismissals/migration.sql`
- Create: `src/lib/colour/dismissal-keys.ts`, `src/lib/colour/dismissal-keys.test.ts`
- Create: `src/schemas/colour-gaps.schema.ts`, `src/schemas/colour-gaps.schema.test.ts`
- Create: `src/app/(app)/paints/gaps/page.tsx`, `src/app/(app)/paints/gaps/actions.ts`, `src/app/(app)/paints/gaps/actions.test.ts`, `src/app/(app)/paints/gaps/_components/dismiss-button.tsx`
- Modify: `prisma/schema.prisma` (new model `ColourSuggestionDismissal`, relation on `User`)
- Modify: `src/test/mocks.ts`
- Modify: `src/data/colour.queries.ts`, `src/data/colour.queries.test.ts`, `src/types/colour.types.ts`
- Modify: `src/app/(app)/paints/_components/paint-table.tsx` (header link)

**Interfaces:**
- Consumes:
  - Task 5: `COLOUR_CELLS`, `ColourCell`, `cellKey`, `cellCentre`, `cellLabel`, `colourFamily`, `lightnessBand`, `oklabToOklch`, `deltaE`, `nearestColour`;
  - Task 7: `specialtyWhere`, `getOwnedPaintColours`, `ownedCountsByVariant`, `CATALOGUE_PAINT_SELECT`, `toCataloguePaintSummary`, `storedLab`, `CataloguePaintRow`, `ColourNote`, `SPECIALTY_LABELS`, `formatDeltaE`;
  - Task 8: `getWishlistedVariantIds`, `getExplorerOptions`, `PAINT_TYPES`.
- Produces:
  - the model `ColourSuggestionDismissal` (`colour_suggestion_dismissals`);
  - `gapKey`, `gapContext`, `targetContext`, `suggestionKey`, `isDismissalKey`;
  - `GAP_CLASSES`, `GapFilters`, `parseGapFilters`;
  - `getColourGaps(userId, filters) → ColourGapsResult`;
  - `dismissColourSuggestion(key)`, `resetGapDismissals()`;
  - `DismissButton` (Task 10 reuses it);
  - the types `ColourSuggestion`, `ColourGap`, `ColourGapsResult`.

- [ ] **Step 1: Schema and migration**

In `prisma/schema.prisma`, model `User`, replace

```prisma
  giftReservations GiftReservation[]
}
```

with

```prisma
  giftReservations GiftReservation[]
  colourDismissals ColourSuggestionDismissal[]
}
```

and in the same file replace

```prisma
  @@unique([userId, rangeId])
  @@index([rangeId])
  @@map("range_follows")
}
```

with

```prisma
  @@unique([userId, rangeId])
  @@index([rangeId])
  @@map("range_follows")
}

/// A colour gap or a single suggestion the owner dismissed. Written only by the app.
model ColourSuggestionDismissal {
  id        String   @id @default(cuid())
  userId    String
  /// gap:<family>:<band>:<class> or suggest:<contextKey>:<variantId>
  key       String   @db.VarChar(160)
  createdAt DateTime @default(now())

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([userId, key])
  @@map("colour_suggestion_dismissals")
}
```

Create `prisma/migrations/20261211140000_colour_dismissals/migration.sql`:

```sql
-- Round 3: dismissed colour gaps and suggestions. Additive.

-- CreateTable
CREATE TABLE "colour_suggestion_dismissals" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" VARCHAR(160) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "colour_suggestion_dismissals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "colour_suggestion_dismissals_userId_key_key" ON "colour_suggestion_dismissals"("userId", "key");

-- AddForeignKey
ALTER TABLE "colour_suggestion_dismissals" ADD CONSTRAINT "colour_suggestion_dismissals_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

Then run the migration procedure from the header:
- `migrate deploy` on the sandbox;
- `migrate diff`, which should print only the two `packages` lines;
- `prisma generate` for the app and the worker.

In `src/test/mocks.ts`, replace

```ts
  giftReservation: delegate(),
  user: delegate(),
```

with

```ts
  giftReservation: delegate(),
  colourSuggestionDismissal: delegate(),
  user: delegate(),
```

- [ ] **Step 2: Write the failing key and filter tests**

Create `src/lib/colour/dismissal-keys.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { gapContext, gapKey, isDismissalKey, suggestionKey, targetContext } from "./dismissal-keys";
import { COLOUR_CELLS } from "./classify";
import { SPECIALTY_CLASSES } from "./specialty";

describe("dismissal keys", () => {
  it("builds gap and suggestion keys", () => {
    const cell = { family: "blue", band: "light" } as const;
    expect(gapKey(cell, "OPAQUE")).toBe("gap:blue:light:OPAQUE");
    expect(suggestionKey(gapContext(cell, "OPAQUE"), "cm123")).toBe("suggest:gap-blue-light-OPAQUE:cm123");
    expect(suggestionKey(targetContext("t1"), "v9")).toBe("suggest:target-t1:v9");
  });

  it("accepts every key it builds", () => {
    for (const cell of COLOUR_CELLS) {
      for (const cls of SPECIALTY_CLASSES) {
        expect(isDismissalKey(gapKey(cell, cls))).toBe(true);
        expect(isDismissalKey(suggestionKey(gapContext(cell, cls), "c".repeat(25)))).toBe(true);
      }
    }
    expect(isDismissalKey(suggestionKey(targetContext("c".repeat(30)), "v".repeat(64)))).toBe(true);
  });

  it("rejects malformed or oversized keys", () => {
    for (const bad of [
      "", "gap:blue", "gap:blue:light:opaque", "gap:Blue:light:OPAQUE", "suggest:ctx:id with space",
      "suggest:ctx", `suggest:${"a".repeat(81)}:v`, "x".repeat(161), 42, null,
    ]) {
      expect(isDismissalKey(bad)).toBe(false);
    }
  });
});
```

Create `src/schemas/colour-gaps.schema.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { parseGapFilters } from "./colour-gaps.schema";

describe("parseGapFilters", () => {
  it("defaults to opaque with no brand or type filter", () => {
    expect(parseGapFilters({})).toEqual({ specialty: "OPAQUE", brandIds: [], paintTypes: [] });
  });

  it("keeps valid repeated values, de-duplicated, and drops invalid ones", () => {
    expect(
      parseGapFilters({ specialty: "METALLIC", brand: ["b1", "b1", "", "x".repeat(65), "b2"], type: ["wash", "paste", "ink"] }),
    ).toEqual({ specialty: "METALLIC", brandIds: ["b1", "b2"], paintTypes: ["wash", "ink"] });
  });

  it("never offers NONE, which cannot match anything", () => {
    expect(parseGapFilters({ specialty: "NONE" }).specialty).toBe("OPAQUE");
  });
});
```

Run: `npx vitest run src/lib/colour/dismissal-keys.test.ts src/schemas/colour-gaps.schema.test.ts`. Expected: FAIL (modules not found).

- [ ] **Step 3: Implement the keys and the filter parser**

Create `src/lib/colour/dismissal-keys.ts`:

```ts
import type { ColourCell } from "./classify";
import type { SpecialtyClass } from "./specialty";

export const DISMISSAL_KEY_MAX = 160;
const KEY_RE = /^(?:gap:[a-z]{3,8}:[a-z]{3,5}:[A-Z]{4,11}|suggest:[A-Za-z0-9_-]{1,80}:[A-Za-z0-9_-]{1,64})$/;

/** A whole gap: gap:<family>:<band>:<class>. */
export function gapKey(cell: ColourCell, cls: SpecialtyClass): string {
  return `gap:${cell.family}:${cell.band}:${cls}`;
}

/** Context for suggestions shown under one gap. */
export function gapContext(cell: ColourCell, cls: SpecialtyClass): string {
  return `gap-${cell.family}-${cell.band}-${cls}`;
}

/** Context for suggestions shown under one colour-goal target. */
export function targetContext(targetId: string): string {
  return `target-${targetId}`;
}

/** One suggestion in one context: suggest:<contextKey>:<variantId>. */
export function suggestionKey(context: string, variantId: string): string {
  return `suggest:${context}:${variantId}`;
}

export function isDismissalKey(v: unknown): v is string {
  return typeof v === "string" && v.length <= DISMISSAL_KEY_MAX && KEY_RE.test(v);
}
```

Create `src/schemas/colour-gaps.schema.ts`:

```ts
import { z } from "zod/v4";
import type { SpecialtyClass } from "@/lib/colour/specialty";
import { PAINT_TYPES, type PaintType } from "./paint-explorer.schema";

/** NONE (varnish, medium) is not offered: it never matches. */
export const GAP_CLASSES = ["OPAQUE", "METALLIC", "TRANSLUCENT", "TECHNICAL"] as const satisfies readonly SpecialtyClass[];
export type GapClass = (typeof GAP_CLASSES)[number];

export interface GapFilters {
  specialty: GapClass;
  /** Preferred catalogue brands; empty = all. */
  brandIds: string[];
  /** Paintdex paint types; empty = all. */
  paintTypes: PaintType[];
}

const MAX_BRANDS = 20;

function many(v: string | string[] | undefined): string[] {
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

export function parseGapFilters(sp: Record<string, string | string[] | undefined>): GapFilters {
  const specialty = z.enum(GAP_CLASSES).safeParse(sp.specialty);
  const types: readonly string[] = PAINT_TYPES;
  return {
    specialty: specialty.success ? specialty.data : "OPAQUE",
    brandIds: [...new Set(many(sp.brand).filter((id) => id.length > 0 && id.length <= 64))].slice(0, MAX_BRANDS),
    paintTypes: [...new Set(many(sp.type).filter((t): t is PaintType => types.includes(t)))],
  };
}
```

Run: `npx vitest run src/lib/colour/dismissal-keys.test.ts src/schemas/colour-gaps.schema.test.ts`. Expected: PASS (6 tests).

- [ ] **Step 4: Add the gap types**

In `src/types/colour.types.ts`, replace

```ts
import type { MatchBand } from "@/lib/colour/classify";
```

with

```ts
import type { ColourFamily, LightnessBand, MatchBand } from "@/lib/colour/classify";
```

Append to `src/types/colour.types.ts`:

```ts

export interface ColourSuggestion extends CataloguePaintSummary {
  wishlisted: boolean;
  /** suggest:<gap context>:<variantId> */
  dismissKey: string;
}

export interface ColourGap {
  family: ColourFamily;
  band: LightnessBand;
  /** "light blue", "black" */
  label: string;
  /** gap:<family>:<band>:<class> */
  key: string;
  /** "No light blue. Nearest owned: Ultramarine, ΔE 0.14" */
  explanation: string;
  /** ACTIVE catalogue paints of the class in this cell, within the filters. */
  catalogueCount: number;
  suggestions: ColourSuggestion[];
}

export interface ColourGapsResult {
  specialty: SpecialtyClass;
  /** Owned paints of the class with a known colour. */
  ownedCount: number;
  /** Owned paints of any class without a usable hex: never counted. */
  unknownCount: number;
  /** Gaps hidden by a dismissal. */
  dismissedCount: number;
  gaps: ColourGap[];
}
```

- [ ] **Step 5: Write the failing gap query tests**

In `src/data/colour.queries.test.ts`, replace

```ts
import { getPaintExplorer, getSimilarPaints, specialtyWhere } from "./colour.queries";
```

with

```ts
import { getColourGaps, getPaintExplorer, getSimilarPaints, specialtyWhere } from "./colour.queries";
import { colourFamily, lightnessBand } from "@/lib/colour/classify";
import { oklabToOklch } from "@/lib/colour/oklab";
```

Append to the end of `src/data/colour.queries.test.ts`:

```ts

describe("getColourGaps", () => {
  const opaque = { specialty: "OPAQUE" as const, brandIds: [], paintTypes: [] };

  /** A catalogue variant with the family and band the worker would store. */
  function gapVariant(id: string, hex: string, product: Record<string, unknown> = {}) {
    const lab = hexToOklab(hex)!;
    return { ...variant(id, hex, product), colourFamily: colourFamily(oklabToOklch(lab)), lightnessBand: lightnessBand(lab.L) };
  }

  function mockGaps(opts: { paints?: unknown[]; wishes?: unknown[]; dismissed?: string[]; variants?: unknown[] }) {
    prismaMock.paint.findMany.mockResolvedValue(opts.paints ?? []);
    prismaMock.wishlistItem.findMany.mockResolvedValue(opts.wishes ?? []);
    prismaMock.colourSuggestionDismissal.findMany.mockResolvedValue((opts.dismissed ?? []).map((key) => ({ key })));
    prismaMock.productVariant.findMany.mockResolvedValue(opts.variants ?? []);
  }

  it("reports a gap only where nothing owned of the class sits and the catalogue has an ACTIVE paint", async () => {
    mockGaps({
      paints: [paint("p1", "#2050A0")],
      variants: [gapVariant("v-dark", "#1E4E9E"), gapVariant("v-light", "#9CC3F0"), gapVariant("v-white", "#F2F2F2")],
    });

    const res = await getColourGaps("user-1", opaque);

    expect(res.gaps.map((g) => g.key)).toEqual(["gap:blue:light:OPAQUE", "gap:white:light:OPAQUE"]);
    expect(res.gaps[0]).toMatchObject({
      label: "light blue",
      explanation: "No light blue. Nearest owned: Paint p1, ΔE 0.38",
      catalogueCount: 1,
    });
    expect(res).toMatchObject({ specialty: "OPAQUE", ownedCount: 1, unknownCount: 0, dismissedCount: 0 });
  });

  it("ignores owned paints of another class or with an unknown colour", async () => {
    mockGaps({
      paints: [paint("m", "#9CC3F0", "Metallic"), paint("u", "not-a-hex")],
      variants: [gapVariant("v-light", "#9CC3F0")],
    });

    const res = await getColourGaps("user-1", opaque);

    expect(res.gaps.map((g) => g.key)).toEqual(["gap:blue:light:OPAQUE"]);
    expect(res.gaps[0].explanation).toBe("No light blue. You own no opaque paints with a known colour yet.");
    expect(res).toMatchObject({ ownedCount: 0, unknownCount: 1 });
  });

  it("reads ACTIVE catalogue paints with the class, brand and type filters, and only the session user's dismissals", async () => {
    mockGaps({});
    await getColourGaps("user-1", { specialty: "OPAQUE", brandIds: ["b1"], paintTypes: ["opaque"] });
    expect(prismaMock.productVariant.findMany.mock.calls[0][0].where).toEqual({
      status: "ACTIVE",
      oklabL: { not: null },
      colourFamily: { not: null },
      lightnessBand: { not: null },
      product: {
        kind: "PAINT",
        status: "ACTIVE",
        AND: [specialtyWhere("OPAQUE"), { brandId: { in: ["b1"] } }, { paintType: { in: ["opaque"] } }],
      },
    });
    expect(prismaMock.colourSuggestionDismissal.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1" });
  });

  it("suggests the five paints nearest the cell centre, skipping owned and dismissed ones", async () => {
    mockGaps({
      paints: [paint("p1", "#2050A0", "Matte", { catalogueVariantId: "v-a" })],
      wishes: [{ catalogueVariantId: "v-d" }],
      dismissed: ["suggest:gap-blue-light-OPAQUE:v-c"],
      variants: [
        gapVariant("v-g", "#7FAEE0"),
        gapVariant("v-a", "#9CC3F0"),
        gapVariant("v-f", "#88B4E6"),
        gapVariant("v-b", "#A8CCF2"),
        gapVariant("v-c", "#94BEEC"),
        gapVariant("v-e", "#8FB8E8"),
        gapVariant("v-d", "#B0D0F4"),
      ],
    });

    const [gap] = (await getColourGaps("user-1", opaque)).gaps;

    expect(gap.key).toBe("gap:blue:light:OPAQUE");
    expect(gap.catalogueCount).toBe(7);
    expect(gap.suggestions.map((s) => s.variantId)).toEqual(["v-b", "v-d", "v-e", "v-f", "v-g"]);
    expect(gap.suggestions[1]).toMatchObject({ wishlisted: true, dismissKey: "suggest:gap-blue-light-OPAQUE:v-d" });
  });

  it("hides a dismissed gap and counts it", async () => {
    mockGaps({ dismissed: ["gap:blue:light:OPAQUE"], variants: [gapVariant("v-light", "#9CC3F0")] });
    const res = await getColourGaps("user-1", opaque);
    expect(res.gaps).toEqual([]);
    expect(res.dismissedCount).toBe(1);
  });
});
```

Run: `npx vitest run src/data/colour.queries.test.ts`. Expected: FAIL (`getColourGaps` is not exported).

- [ ] **Step 6: Implement the gap query**

In `src/data/colour.queries.ts`, replace

```ts
import { hexToOklab, type Oklab } from "@/lib/colour/oklab";
import { MATCH_BANDS } from "@/lib/colour/classify";
```

with

```ts
import { deltaE, hexToOklab, oklabToOklch, type Oklab } from "@/lib/colour/oklab";
import {
  COLOUR_CELLS,
  MATCH_BANDS,
  cellCentre,
  cellKey,
  cellLabel,
  colourFamily,
  lightnessBand,
  type ColourCell,
} from "@/lib/colour/classify";
import { SPECIALTY_LABELS, formatDeltaE } from "@/lib/colour/labels";
import { gapContext, gapKey, suggestionKey } from "@/lib/colour/dismissal-keys";
import type { GapFilters } from "@/schemas/colour-gaps.schema";
```

and in the same file replace

```ts
import { rankColourMatches } from "@/lib/colour/match";
```

with

```ts
import { nearestColour, rankColourMatches } from "@/lib/colour/match";
```

and in the same file replace

```ts
import type {
  CataloguePaintSummary,
  ExplorerOptions,
```

with

```ts
import type {
  CataloguePaintSummary,
  ColourGap,
  ColourGapsResult,
  ExplorerOptions,
```

Append to the end of `src/data/colour.queries.ts`:

```ts

const GAP_SUGGESTIONS = 5;
/** Cap on catalogue rows read for the gap grid (the whole paint catalogue is ~5,400 rows). */
const GAP_TAKE = 10_000;
const DISMISSAL_TAKE = 5_000;

const GAP_VARIANT_SELECT = {
  ...CATALOGUE_PAINT_SELECT,
  colourFamily: true,
  lightnessBand: true,
} satisfies Prisma.ProductVariantSelect;

function cellOfLab(lab: Oklab): ColourCell {
  return { family: colourFamily(oklabToOklch(lab)), band: lightnessBand(lab.L) };
}

function gapExplanation(
  cell: ColourCell,
  cls: SpecialtyClass,
  nearest: { item: OwnedPaintColour; deltaE: number } | null,
): string {
  const head = `No ${cellLabel(cell)}.`;
  return nearest
    ? `${head} Nearest owned: ${nearest.item.name}, ${formatDeltaE(nearest.deltaE)}`
    : `${head} You own no ${SPECIALTY_LABELS[cls].toLowerCase()} paints with a known colour yet.`;
}

export async function getColourGaps(userId: string, f: GapFilters): Promise<ColourGapsResult> {
  const productAnd: Prisma.CatalogueProductWhereInput[] = [specialtyWhere(f.specialty)];
  if (f.brandIds.length) productAnd.push({ brandId: { in: f.brandIds } });
  if (f.paintTypes.length) productAnd.push({ paintType: { in: f.paintTypes } });

  const [owned, wishlisted, dismissals, variants] = await Promise.all([
    getOwnedPaintColours(userId),
    getWishlistedVariantIds(userId),
    prisma.colourSuggestionDismissal.findMany({ where: { userId }, select: { key: true }, take: DISMISSAL_TAKE }),
    prisma.productVariant.findMany({
      where: {
        status: "ACTIVE",
        oklabL: { not: null },
        colourFamily: { not: null },
        lightnessBand: { not: null },
        product: { kind: "PAINT", status: "ACTIVE", AND: productAnd },
      },
      select: GAP_VARIANT_SELECT,
      take: GAP_TAKE,
    }),
  ]);

  const dismissed = new Set(dismissals.map((d) => d.key));
  const counts = ownedCountsByVariant(owned);
  const ofClass = owned.filter(
    (o): o is OwnedPaintColour & { lab: Oklab } => o.lab !== null && o.specialtyClass === f.specialty,
  );
  const covered = new Set(ofClass.map((o) => cellKey(cellOfLab(o.lab))));
  const ownedCandidates = ofClass.map((o) => ({ item: o, lab: o.lab, specialtyClass: o.specialtyClass }));

  const byCell = new Map<string, { v: (typeof variants)[number]; lab: Oklab }[]>();
  for (const v of variants) {
    const lab = storedLab(v);
    if (!lab || !v.colourFamily || !v.lightnessBand) continue;
    const k = `${v.colourFamily}:${v.lightnessBand}`;
    const list = byCell.get(k);
    if (list) list.push({ v, lab });
    else byCell.set(k, [{ v, lab }]);
  }

  const gaps: ColourGap[] = [];
  let dismissedCount = 0;
  for (const cell of COLOUR_CELLS) {
    const ck = cellKey(cell);
    const inCell = byCell.get(ck) ?? [];
    if (covered.has(ck) || inCell.length === 0) continue;
    const key = gapKey(cell, f.specialty);
    if (dismissed.has(key)) {
      dismissedCount++;
      continue;
    }
    const centre = cellCentre(cell);
    const context = gapContext(cell, f.specialty);
    const suggestions = inCell
      .filter(({ v }) => !counts.has(v.id) && !dismissed.has(suggestionKey(context, v.id)))
      .map((c) => ({ ...c, d: deltaE(centre, c.lab) }))
      .sort((a, b) => a.d - b.d || a.v.id.localeCompare(b.v.id))
      .slice(0, GAP_SUGGESTIONS)
      .map(({ v }) => ({
        ...toCataloguePaintSummary(v, counts),
        wishlisted: wishlisted.has(v.id),
        dismissKey: suggestionKey(context, v.id),
      }));
    gaps.push({
      family: cell.family,
      band: cell.band,
      label: cellLabel(cell),
      key,
      explanation: gapExplanation(cell, f.specialty, nearestColour({ lab: centre, specialtyClass: f.specialty }, ownedCandidates)),
      catalogueCount: inCell.length,
      suggestions,
    });
  }

  return {
    specialty: f.specialty,
    ownedCount: ofClass.length,
    unknownCount: owned.filter((o) => o.lab === null).length,
    dismissedCount,
    gaps,
  };
}
```

Run: `npx vitest run src/data/colour.queries.test.ts`. Expected: PASS (18 tests).

- [ ] **Step 7: Write the failing action tests**

Create `src/app/(app)/paints/gaps/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { dismissColourSuggestion, resetGapDismissals } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("dismissColourSuggestion", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await dismissColourSuggestion("gap:blue:light:OPAQUE")).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.colourSuggestionDismissal.upsert).not.toHaveBeenCalled();
  });

  it("rejects a malformed key without touching the database", async () => {
    signedIn("user-1");
    expect(await dismissColourSuggestion("gap:blue; DROP TABLE")).toEqual({ success: false, error: "Invalid key" });
    expect(prismaMock.colourSuggestionDismissal.upsert).not.toHaveBeenCalled();
  });

  it("stores the dismissal for the session user", async () => {
    signedIn("user-1");
    prismaMock.colourSuggestionDismissal.upsert.mockResolvedValue({});
    const key = "suggest:gap-blue-light-OPAQUE:v1";
    expect(await dismissColourSuggestion(key)).toEqual({ success: true, data: undefined });
    expect(prismaMock.colourSuggestionDismissal.upsert).toHaveBeenCalledWith({
      where: { userId_key: { userId: "user-1", key } },
      create: { userId: "user-1", key },
      update: {},
    });
  });
});

describe("resetGapDismissals", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await resetGapDismissals()).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).not.toHaveBeenCalled();
  });

  it("only deletes the session user's dismissals", async () => {
    signedIn("user-1");
    prismaMock.colourSuggestionDismissal.deleteMany.mockResolvedValue({ count: 3 });
    expect(await resetGapDismissals()).toEqual({ success: true, data: undefined });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", OR: [{ key: { startsWith: "gap:" } }, { key: { startsWith: "suggest:gap-" } }] },
    });
  });
});
```

Run: `npx vitest run 'src/app/(app)/paints/gaps/actions.test.ts'`. Expected: FAIL (module not found).

- [ ] **Step 8: Implement the actions**

Create `src/app/(app)/paints/gaps/actions.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isDismissalKey } from "@/lib/colour/dismissal-keys";
import type { ActionResult } from "@/types/api.types";

/** Hide one gap or one suggestion for the session user. Shared by /paints/gaps and /paints/goals. */
export async function dismissColourSuggestion(key: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isDismissalKey(key)) return { success: false, error: "Invalid key" };
  const userId = session.user.id;

  try {
    await prisma.colourSuggestionDismissal.upsert({
      where: { userId_key: { userId, key } },
      create: { userId, key },
      update: {},
    });
  } catch {
    return { success: false, error: "Could not dismiss" };
  }
  revalidatePath("/paints/gaps");
  revalidatePath("/paints/goals");
  return { success: true, data: undefined };
}

/** Bring back every dismissed gap and gap suggestion of the session user. */
export async function resetGapDismissals(): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };

  try {
    await prisma.colourSuggestionDismissal.deleteMany({
      where: { userId: session.user.id, OR: [{ key: { startsWith: "gap:" } }, { key: { startsWith: "suggest:gap-" } }] },
    });
  } catch {
    return { success: false, error: "Could not reset" };
  }
  revalidatePath("/paints/gaps");
  return { success: true, data: undefined };
}
```

Run: `npx vitest run 'src/app/(app)/paints/gaps/actions.test.ts'`. Expected: PASS (5 tests).

- [ ] **Step 9: Add the dismiss buttons and the page**

Create `src/app/(app)/paints/gaps/_components/dismiss-button.tsx`:

```tsx
"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dismissColourSuggestion, resetGapDismissals } from "../actions";

export function DismissButton({ dismissKey, label }: { dismissKey: string; label: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function dismiss() {
    startTransition(async () => {
      const res = await dismissColourSuggestion(dismissKey);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={dismiss} disabled={isPending} title={label}>
      <X className="h-4 w-4" />
      <span className="sr-only">{label}</span>
    </Button>
  );
}

export function ResetGapDismissalsButton() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function reset() {
    startTransition(async () => {
      const res = await resetGapDismissals();
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Dismissed gaps and suggestions are back");
      router.refresh();
    });
  }

  return (
    <Button type="button" variant="outline" size="sm" onClick={reset} disabled={isPending}>
      <RotateCcw className="mr-2 h-4 w-4" />
      Reset dismissals
    </Button>
  );
}
```

Create `src/app/(app)/paints/gaps/page.tsx`:

```tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColourNote } from "@/components/shared/colour-note";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getColourGaps, getExplorerOptions } from "@/data/colour.queries";
import { SPECIALTY_LABELS } from "@/lib/colour/labels";
import { GAP_CLASSES, parseGapFilters } from "@/schemas/colour-gaps.schema";
import { PAINT_TYPES } from "@/schemas/paint-explorer.schema";
import { CataloguePaintRow } from "../_components/catalogue-paint-row";
import { DismissButton, ResetGapDismissalsButton } from "./_components/dismiss-button";

export const dynamic = "force-dynamic";

interface GapsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const selectClass = "rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground";

export default async function GapsPage({ searchParams }: GapsPageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const f = parseGapFilters(await searchParams);
  const [result, options] = await Promise.all([getColourGaps(session.user.id, f), getExplorerOptions()]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Gaps in my collection"
        description="Colour areas where you own no paint of the chosen kind, with catalogue suggestions. Nothing is added unless you choose it."
      >
        <ResetGapDismissalsButton />
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints">Back to paints</Link>
        </Button>
      </PageHeader>
      <ColourNote />

      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Kind
          <select name="specialty" defaultValue={f.specialty} className={`h-9 ${selectClass}`}>
            {GAP_CLASSES.map((c) => (
              <option key={c} value={c}>{SPECIALTY_LABELS[c]}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Preferred brands (none = all)
          <select name="brand" multiple size={5} defaultValue={f.brandIds} className={selectClass}>
            {options.brands.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Paint types (none = all)
          <select name="type" multiple size={5} defaultValue={f.paintTypes} className={selectClass}>
            {PAINT_TYPES.map((t) => (
              <option key={t} value={t}>{capitalise(t)}</option>
            ))}
          </select>
        </label>
        <Button type="submit" size="sm">Apply</Button>
      </form>

      <p className="text-sm text-muted-foreground">
        {result.ownedCount} {SPECIALTY_LABELS[result.specialty].toLowerCase()} {result.ownedCount === 1 ? "paint" : "paints"} with a known colour.
        {result.unknownCount > 0 ? ` ${result.unknownCount} without a colour are not counted.` : ""}
        {result.dismissedCount > 0 ? ` ${result.dismissedCount} dismissed ${result.dismissedCount === 1 ? "gap is" : "gaps are"} hidden.` : ""}
      </p>

      {result.gaps.length === 0 ? (
        <p className="text-sm text-muted-foreground">No gaps: every colour area the catalogue covers has one of your paints in it.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {result.gaps.map((g) => (
            <Card key={g.key}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
                <div>
                  <CardTitle className="text-base">{capitalise(g.label)}</CardTitle>
                  <p className="text-xs text-muted-foreground">{g.explanation}</p>
                </div>
                <DismissButton dismissKey={g.key} label={`Dismiss the ${g.label} gap`} />
              </CardHeader>
              <CardContent>
                {g.suggestions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Every suggestion here was dismissed.</p>
                ) : (
                  g.suggestions.map((s) => (
                    <CataloguePaintRow key={s.variantId} paint={s} wishlisted={s.wishlisted}>
                      <DismissButton dismissKey={s.dismissKey} label={`Dismiss ${s.name}`} />
                    </CataloguePaintRow>
                  ))
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
```

In `src/app/(app)/paints/_components/paint-table.tsx`, replace

```tsx
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints/explore">Explore</Link>
        </Button>
```

with

```tsx
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints/explore">Explore</Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints/gaps">Gaps</Link>
        </Button>
```

- [ ] **Step 10: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- all tests pass, with 16 more than after Task 8 (3 key, 3 filter, 5 gap query and 5 action tests);
- `tsc` is clean;
- lint shows the 9 baseline errors only.

Then run the protected-paths command. Expected: no output.

- [ ] **Step 11: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261211140000_colour_dismissals src/test/mocks.ts \
  src/lib/colour/dismissal-keys.ts src/lib/colour/dismissal-keys.test.ts \
  src/schemas/colour-gaps.schema.ts src/schemas/colour-gaps.schema.test.ts \
  src/data/colour.queries.ts src/data/colour.queries.test.ts src/types/colour.types.ts \
  'src/app/(app)/paints/gaps' 'src/app/(app)/paints/_components/paint-table.tsx'
git commit -m "$(cat <<'EOF'
feat(colour): gaps in my collection with persistent dismissals

A family × band cell is a gap when no owned paint of the chosen class
sits in it and the catalogue has an ACTIVE paint there within the brand
and type filters. Each gap explains the nearest owned paint and suggests
up to five catalogue paints nearest the cell centre. Gaps and single
suggestions can be dismissed (colour_suggestion_dismissals) and reset;
every read and delete is scoped to the session user.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 10: Colour goals — `/paints/goals`, `colour_goals` and `colour_goal_targets` [sonnet]

**Model:** sonnet (opus reviews). This task adds two tables, owner-scoped CRUD with nested targets inside one transaction, dismissal cleanup, and a form with a dynamic target list.

Spec §1.6–§1.8.
- A goal has:
  - a name (≤ 80);
  - an optional note (≤ 500);
  - optional preferred catalogue brands (at most 20; ids that are not paint brands are dropped);
  - 1–5 targets.
- A target has:
  - a label (≤ 40);
  - a `#RRGGBB` hex (stored upper-case);
  - a tolerance: `close`, `near` (the default) or `loose`;
  - a specialty class: `OPAQUE` (the default), `METALLIC`, `TRANSLUCENT` or `TECHNICAL`;
  - a position.

  Tolerance and class are `VarChar` columns validated by Zod. A stored value that is unknown reads back as `near` / `OPAQUE`.
- A target is **covered** when the nearest owned paint of its class is within its tolerance. The page then shows that paint and its ΔE.
- An uncovered target shows up to 5 catalogue suggestions. Each one is:
  - ACTIVE (variant and product);
  - of the same class;
  - within the tolerance;
  - from the preferred brands when any are set;
  - not owned (linked to an owned paint) and not dismissed.

  Suggestions are read in one query: an OR of one OKLab box per uncovered target.
- Dismissal keys are `suggest:target-<targetId>:<variantId>`. Editing a goal replaces its targets, so the old targets' dismissals are deleted in the same transaction. Deleting a goal removes them too. `resetGoalDismissals(goalId)` clears one goal's dismissals.
- Limits: 50 goals per user. Goals are private and are never read by the showcase.
- Every mutation is keyed on the session user. A foreign goal id writes nothing and returns `"Not found"`.

**Files:**
- Create: `prisma/migrations/20261211150000_colour_goals/migration.sql`
- Create: `src/schemas/colour-goal.schema.ts`, `src/schemas/colour-goal.schema.test.ts`
- Create: `src/app/(app)/paints/goals/page.tsx`, `src/app/(app)/paints/goals/actions.ts`, `src/app/(app)/paints/goals/actions.test.ts`
- Create: `src/app/(app)/paints/goals/_components/goal-form.tsx`, `src/app/(app)/paints/goals/_components/goal-card-actions.tsx`
- Modify: `prisma/schema.prisma` (models `ColourGoal`, `ColourGoalTarget`, relation on `User`)
- Modify: `src/test/mocks.ts`
- Modify: `src/data/colour.queries.ts`, `src/data/colour.queries.test.ts`, `src/types/colour.types.ts`
- Modify: `src/app/(app)/paints/_components/paint-table.tsx` (header link)

**Interfaces:**
- Consumes:
  - Task 5: `MATCH_BANDS`, `MATCH_BAND_NAMES`, `rankColourMatches`, `hexToOklab`, `catalogueSpecialtyClass`;
  - Task 7: `getOwnedPaintColours`, `ownedCountsByVariant`, `CATALOGUE_PAINT_SELECT`, `toCataloguePaintSummary`, `storedLab`, `oklabBoxWhere`, `CataloguePaintRow`, `ColourNote`, `SPECIALTY_LABELS`, `matchLabel`;
  - Task 8: `getWishlistedVariantIds`, `getExplorerOptions`;
  - Task 9: `GAP_CLASSES`, `targetContext`, `suggestionKey`, `ColourSuggestion`, `DismissButton`, `dismissColourSuggestion`.
- Produces:
  - the models `ColourGoal` (`colour_goals`) and `ColourGoalTarget` (`colour_goal_targets`);
  - `colourGoalSchema`, `ColourGoalInput`, `MAX_GOALS`, `MAX_TARGETS`, `parseTolerance`, `parseGoalClass`;
  - `getColourGoals(userId) → ColourGoalView[]`;
  - `createColourGoal`, `updateColourGoal`, `deleteColourGoal`, `resetGoalDismissals`;
  - the types `GoalSuggestion`, `GoalTargetView`, `ColourGoalView`.

- [ ] **Step 1: Schema and migration**

In `prisma/schema.prisma`, model `User`, replace

```prisma
  colourDismissals ColourSuggestionDismissal[]
}
```

with

```prisma
  colourDismissals ColourSuggestionDismissal[]
  colourGoals      ColourGoal[]
}
```

and in the same file replace

```prisma
  @@unique([userId, key])
  @@map("colour_suggestion_dismissals")
}
```

with

```prisma
  @@unique([userId, key])
  @@map("colour_suggestion_dismissals")
}

/// A private colour goal (e.g. a triad). Written only by the app; never shown in the showcase.
model ColourGoal {
  id                String   @id @default(cuid())
  userId            String
  name              String   @db.VarChar(80)
  note              String?  @db.VarChar(500)
  /// Catalogue brand ids; empty = any brand.
  preferredBrandIds String[] @default([])
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt

  user    User               @relation(fields: [userId], references: [id], onDelete: Cascade)
  targets ColourGoalTarget[]

  @@index([userId])
  @@map("colour_goals")
}

model ColourGoalTarget {
  id             String @id @default(cuid())
  goalId         String
  label          String @db.VarChar(40)
  /// #RRGGBB
  hex            String @db.VarChar(7)
  /// close | near | loose (validated by Zod)
  tolerance      String @default("near") @db.VarChar(8)
  /// OPAQUE | METALLIC | TRANSLUCENT | TECHNICAL (validated by Zod)
  specialtyClass String @default("OPAQUE") @db.VarChar(16)
  position       Int

  goal ColourGoal @relation(fields: [goalId], references: [id], onDelete: Cascade)

  @@index([goalId])
  @@map("colour_goal_targets")
}
```

Create `prisma/migrations/20261211150000_colour_goals/migration.sql`:

```sql
-- Round 3: private colour goals and their targets. Additive.

-- CreateTable
CREATE TABLE "colour_goals" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "note" VARCHAR(500),
    "preferredBrandIds" TEXT[] NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "colour_goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "colour_goal_targets" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "hex" VARCHAR(7) NOT NULL,
    "tolerance" VARCHAR(8) NOT NULL DEFAULT 'near',
    "specialtyClass" VARCHAR(16) NOT NULL DEFAULT 'OPAQUE',
    "position" INTEGER NOT NULL,

    CONSTRAINT "colour_goal_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "colour_goals_userId_idx" ON "colour_goals"("userId");

-- CreateIndex
CREATE INDEX "colour_goal_targets_goalId_idx" ON "colour_goal_targets"("goalId");

-- AddForeignKey
ALTER TABLE "colour_goals" ADD CONSTRAINT "colour_goals_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "colour_goal_targets" ADD CONSTRAINT "colour_goal_targets_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "colour_goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

`TEXT[] NOT NULL DEFAULT '{}'` is the form `packages.tags` already uses. It produces no `migrate diff` output for `String[] @default([])`.

Then run the migration procedure from the header:
- `migrate deploy` on the sandbox;
- `migrate diff`, which should print only the two `packages` lines;
- `prisma generate` for the app and the worker.

In `src/test/mocks.ts`, replace

```ts
  colourSuggestionDismissal: delegate(),
```

with

```ts
  colourSuggestionDismissal: delegate(),
  colourGoal: delegate(),
  colourGoalTarget: delegate(),
```

- [ ] **Step 2: Write the failing schema test**

Create `src/schemas/colour-goal.schema.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { colourGoalSchema, parseGoalClass, parseTolerance } from "./colour-goal.schema";

const target = { label: "shadow", hex: "#1e4e9e", tolerance: "near", specialtyClass: "OPAQUE" };
const goal = { name: "Ultramarine triad", note: "", preferredBrandIds: [], targets: [target] };

describe("colourGoalSchema", () => {
  it("accepts a goal with one to five targets", () => {
    expect(colourGoalSchema.safeParse(goal).success).toBe(true);
    expect(colourGoalSchema.safeParse({ ...goal, targets: Array(5).fill(target) }).success).toBe(true);
    expect(colourGoalSchema.safeParse({ ...goal, targets: [] }).success).toBe(false);
    expect(colourGoalSchema.safeParse({ ...goal, targets: Array(6).fill(target) }).success).toBe(false);
  });

  it("enforces the field limits and the allowed values", () => {
    for (const bad of [
      { ...goal, name: " " },
      { ...goal, name: "x".repeat(81) },
      { ...goal, note: "x".repeat(501) },
      { ...goal, preferredBrandIds: Array(21).fill("b") },
      { ...goal, targets: [{ ...target, label: "x".repeat(41) }] },
      { ...goal, targets: [{ ...target, hex: "#12345" }] },
      { ...goal, targets: [{ ...target, hex: "blue" }] },
      { ...goal, targets: [{ ...target, tolerance: "exact" }] },
      { ...goal, targets: [{ ...target, specialtyClass: "NONE" }] },
    ]) {
      expect(colourGoalSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("reads unknown stored values back as near and opaque", () => {
    expect(parseTolerance("loose")).toBe("loose");
    expect(parseTolerance("bogus")).toBe("near");
    expect(parseGoalClass("METALLIC")).toBe("METALLIC");
    expect(parseGoalClass("NONE")).toBe("OPAQUE");
  });
});
```

Run: `npx vitest run src/schemas/colour-goal.schema.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement the schema**

Create `src/schemas/colour-goal.schema.ts`:

```ts
import { z } from "zod/v4";
import { MATCH_BAND_NAMES, type MatchBand } from "@/lib/colour/classify";
import { GAP_CLASSES, type GapClass } from "./colour-gaps.schema";

export const MAX_GOALS = 50;
export const MAX_TARGETS = 5;
export const MAX_PREFERRED_BRANDS = 20;
export const GOAL_TOLERANCES = MATCH_BAND_NAMES;
/** NONE (varnish, medium) never matches, so it is not offered. */
export const GOAL_CLASSES = GAP_CLASSES;
export type GoalClass = GapClass;

export const colourGoalTargetSchema = z.object({
  label: z.string().trim().min(1, "Label is required").max(40),
  hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Use a colour like #3A5FCD"),
  tolerance: z.enum(GOAL_TOLERANCES),
  specialtyClass: z.enum(GOAL_CLASSES),
});

export const colourGoalSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  note: z.string().trim().max(500),
  preferredBrandIds: z.array(z.string().min(1).max(64)).max(MAX_PREFERRED_BRANDS),
  targets: z
    .array(colourGoalTargetSchema)
    .min(1, "Add at least one target")
    .max(MAX_TARGETS, `At most ${MAX_TARGETS} targets`),
});

export type ColourGoalInput = z.infer<typeof colourGoalSchema>;
export type ColourGoalTargetInput = z.infer<typeof colourGoalTargetSchema>;

export function parseTolerance(v: string): MatchBand {
  const r = z.enum(GOAL_TOLERANCES).safeParse(v);
  return r.success ? r.data : "near";
}

export function parseGoalClass(v: string): GoalClass {
  const r = z.enum(GOAL_CLASSES).safeParse(v);
  return r.success ? r.data : "OPAQUE";
}
```

Run: `npx vitest run src/schemas/colour-goal.schema.test.ts`. Expected: PASS (3 tests).

- [ ] **Step 4: Add the goal types**

In `src/types/colour.types.ts`, replace

```ts
import type { SpecialtyClass } from "@/lib/colour/specialty";
```

with

```ts
import type { SpecialtyClass } from "@/lib/colour/specialty";
import type { GoalClass } from "@/schemas/colour-goal.schema";
```

Append to `src/types/colour.types.ts`:

```ts

export interface GoalSuggestion extends ColourSuggestion {
  match: ColourMatchInfo;
}

export interface GoalTargetView {
  id: string;
  label: string;
  hex: string;
  tolerance: MatchBand;
  specialtyClass: GoalClass;
  position: number;
  /** Nearest owned paint of the class within the tolerance. */
  covered: { paintId: string; name: string; brand: string; colorHex: string; match: ColourMatchInfo } | null;
  /** Only for uncovered targets: up to 5, nearest first. */
  suggestions: GoalSuggestion[];
  /** Suggestions within tolerance hidden by a dismissal. */
  dismissedCount: number;
}

export interface ColourGoalView {
  id: string;
  name: string;
  note: string | null;
  preferredBrandIds: string[];
  targets: GoalTargetView[];
}
```

- [ ] **Step 5: Write the failing goal query tests**

In `src/data/colour.queries.test.ts`, replace

```ts
import { getColourGaps, getPaintExplorer, getSimilarPaints, specialtyWhere } from "./colour.queries";
```

with

```ts
import { getColourGaps, getColourGoals, getPaintExplorer, getSimilarPaints, oklabBoxWhere, specialtyWhere } from "./colour.queries";
```

Append to the end of `src/data/colour.queries.test.ts`:

```ts

describe("getColourGoals", () => {
  function goal(targets: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
    return { id: "g1", name: "Blues", note: null, preferredBrandIds: [], targets, ...extra };
  }
  function target(id: string, hex: string, extra: Record<string, unknown> = {}) {
    return { id, label: `T ${id}`, hex, tolerance: "near", specialtyClass: "OPAQUE", position: 0, ...extra };
  }
  function mockGoals(opts: { goals: unknown[]; paints?: unknown[]; dismissed?: string[]; variants?: unknown[] }) {
    prismaMock.colourGoal.findMany.mockResolvedValue(opts.goals);
    prismaMock.paint.findMany.mockResolvedValue(opts.paints ?? []);
    prismaMock.wishlistItem.findMany.mockResolvedValue([]);
    prismaMock.colourSuggestionDismissal.findMany.mockResolvedValue((opts.dismissed ?? []).map((key) => ({ key })));
    prismaMock.productVariant.findMany.mockResolvedValue(opts.variants ?? []);
  }

  it("reads only the session user's goals and stops when there are none", async () => {
    mockGoals({ goals: [] });
    expect(await getColourGoals("user-1")).toEqual([]);
    expect(prismaMock.colourGoal.findMany.mock.calls[0][0]).toMatchObject({ where: { userId: "user-1" }, take: 50 });
    expect(prismaMock.paint.findMany).not.toHaveBeenCalled();
  });

  it("marks a target covered by the nearest owned paint within its tolerance and reads no catalogue", async () => {
    mockGoals({
      goals: [goal([target("t1", "#1E4E9E", { tolerance: "close" }), target("t2", "#1E4E9E", { tolerance: "bogus", specialtyClass: "NONE" })])],
      paints: [paint("p1", "#2050A0"), paint("p2", "#2050A0", "Metallic")],
    });

    const [g] = await getColourGoals("user-1");

    expect(g.targets[0]).toMatchObject({ tolerance: "close", specialtyClass: "OPAQUE", suggestions: [] });
    expect(g.targets[0].covered).toMatchObject({ paintId: "p1", name: "Paint p1", match: { band: "close" } });
    expect(g.targets[0].covered!.match.deltaE).toBeCloseTo(0.0066, 3);
    // Unknown stored values read back as near / OPAQUE.
    expect(g.targets[1]).toMatchObject({ tolerance: "near", specialtyClass: "OPAQUE", covered: { paintId: "p1" } });
    expect(prismaMock.productVariant.findMany).not.toHaveBeenCalled();
  });

  it("suggests ACTIVE same-class paints within tolerance from preferred brands, skipping owned and dismissed ones", async () => {
    const b1 = (extra: Record<string, unknown> = {}) => ({ brandId: "b1", ...extra });
    mockGoals({
      goals: [goal([target("t1", "#9CC3F0")], { preferredBrandIds: ["b1"] })],
      paints: [paint("p1", "#C00000", "Matte", { catalogueVariantId: "v-f" })],
      dismissed: ["suggest:target-t1:v-g"],
      variants: [
        variant("v-a", "#94BEEC", b1()),
        variant("v-b", "#A8CCF2", b1()),
        variant("v-c", "#B0D0F4", { brandId: "b2" }),
        variant("v-d", "#8FB8E8", b1({ metallic: true })),
        variant("v-e", "#7FAEE0", b1()),
        variant("v-f", "#9DC4F1", b1()),
        variant("v-g", "#98C0EE", b1()),
        variant("v-h", "#88B4E6", b1()),
        variant("v-i", "#A0C6F0", b1()),
      ],
    });

    const [g] = await getColourGoals("user-1");

    expect(prismaMock.productVariant.findMany.mock.calls[0][0].where).toEqual({
      status: "ACTIVE",
      product: { kind: "PAINT", status: "ACTIVE" },
      OR: [oklabBoxWhere(hexToOklab("#9CC3F0")!, 0.06)],
    });
    const t = g.targets[0];
    expect(t.covered).toBeNull();
    expect(t.suggestions.map((s) => s.variantId)).toEqual(["v-i", "v-a", "v-b", "v-h"]);
    expect(t.suggestions[0]).toMatchObject({ match: { band: "close" }, dismissKey: "suggest:target-t1:v-i", wishlisted: false });
    expect(t.suggestions[3].match.band).toBe("near");
    expect(t.dismissedCount).toBe(1);
  });
});
```

Run: `npx vitest run src/data/colour.queries.test.ts`. Expected: FAIL (`getColourGoals` is not exported).

- [ ] **Step 6: Implement the goal query**

In `src/data/colour.queries.ts`, replace

```ts
import { gapContext, gapKey, suggestionKey } from "@/lib/colour/dismissal-keys";
import type { GapFilters } from "@/schemas/colour-gaps.schema";
```

with

```ts
import { gapContext, gapKey, suggestionKey, targetContext } from "@/lib/colour/dismissal-keys";
import type { GapFilters } from "@/schemas/colour-gaps.schema";
import { MAX_GOALS, parseGoalClass, parseTolerance } from "@/schemas/colour-goal.schema";
```

and in the same file replace

```ts
import type {
  CataloguePaintSummary,
  ColourGap,
  ColourGapsResult,
```

with

```ts
import type {
  CataloguePaintSummary,
  ColourGap,
  ColourGapsResult,
  ColourGoalView,
  GoalSuggestion,
  GoalTargetView,
```

Append to the end of `src/data/colour.queries.ts`:

```ts

const GOAL_SUGGESTIONS = 5;
/** Cap on catalogue rows read for all uncovered targets together. */
const GOAL_TAKE = 10_000;

const GOAL_SELECT = {
  id: true,
  name: true,
  note: true,
  preferredBrandIds: true,
  targets: {
    select: { id: true, label: true, hex: true, tolerance: true, specialtyClass: true, position: true },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.ColourGoalSelect;

const GOAL_VARIANT_SELECT = {
  ...CATALOGUE_PAINT_SELECT,
  product: { select: { ...CATALOGUE_PAINT_SELECT.product.select, brandId: true } },
} satisfies Prisma.ProductVariantSelect;

/** The session user's goals, each target either covered by an owned paint or with catalogue suggestions. */
export async function getColourGoals(userId: string): Promise<ColourGoalView[]> {
  const goals = await prisma.colourGoal.findMany({
    where: { userId },
    select: GOAL_SELECT,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MAX_GOALS,
  });
  if (goals.length === 0) return [];

  const [owned, wishlisted, dismissals] = await Promise.all([
    getOwnedPaintColours(userId),
    getWishlistedVariantIds(userId),
    prisma.colourSuggestionDismissal.findMany({ where: { userId }, select: { key: true }, take: DISMISSAL_TAKE }),
  ]);
  const dismissed = new Set(dismissals.map((d) => d.key));
  const counts = ownedCountsByVariant(owned);
  const ownedCandidates = owned.map((o) => ({ item: o, lab: o.lab, specialtyClass: o.specialtyClass }));

  const prepared = goals.map((g) => ({
    g,
    targets: g.targets.map((t) => {
      const tolerance = parseTolerance(t.tolerance);
      const specialtyClass = parseGoalClass(t.specialtyClass);
      const lab = hexToOklab(t.hex);
      const [best] = rankColourMatches({ lab, specialtyClass }, ownedCandidates, {
        maxDeltaE: MATCH_BANDS[tolerance],
        limit: 1,
      });
      return { t, tolerance, specialtyClass, lab, best: best ?? null };
    }),
  }));

  const open = prepared.flatMap((p) => p.targets).filter((x) => x.best === null && x.lab !== null);
  const variants = open.length
    ? await prisma.productVariant.findMany({
        where: {
          status: "ACTIVE",
          product: { kind: "PAINT", status: "ACTIVE" },
          OR: open.map((x) => oklabBoxWhere(x.lab!, MATCH_BANDS[x.tolerance])),
        },
        select: GOAL_VARIANT_SELECT,
        take: GOAL_TAKE,
      })
    : [];
  const candidates = variants.map((v) => ({ item: v, lab: storedLab(v), specialtyClass: catalogueSpecialtyClass(v.product) }));

  return prepared.map(({ g, targets }) => {
    const brands = new Set(g.preferredBrandIds);
    const pool = brands.size ? candidates.filter((c) => brands.has(c.item.product.brandId)) : candidates;

    const views: GoalTargetView[] = targets.map(({ t, tolerance, specialtyClass, lab, best }) => {
      const base = { id: t.id, label: t.label, hex: t.hex, tolerance, specialtyClass, position: t.position };
      if (best) {
        const p = best.item;
        return {
          ...base,
          covered: { paintId: p.id, name: p.name, brand: p.brand, colorHex: p.colorHex, match: { deltaE: best.deltaE, band: best.band } },
          suggestions: [],
          dismissedCount: 0,
        };
      }
      const context = targetContext(t.id);
      const suggestions: GoalSuggestion[] = [];
      let dismissedCount = 0;
      for (const m of rankColourMatches({ lab, specialtyClass }, pool, { maxDeltaE: MATCH_BANDS[tolerance] })) {
        if (counts.has(m.item.id)) continue;
        const dismissKey = suggestionKey(context, m.item.id);
        if (dismissed.has(dismissKey)) {
          dismissedCount++;
          continue;
        }
        if (suggestions.length < GOAL_SUGGESTIONS) {
          suggestions.push({
            ...toCataloguePaintSummary(m.item, counts),
            wishlisted: wishlisted.has(m.item.id),
            dismissKey,
            match: { deltaE: m.deltaE, band: m.band },
          });
        }
      }
      return { ...base, covered: null, suggestions, dismissedCount };
    });

    return { id: g.id, name: g.name, note: g.note, preferredBrandIds: g.preferredBrandIds, targets: views };
  });
}
```

Run: `npx vitest run src/data/colour.queries.test.ts`. Expected: PASS (21 tests).

- [ ] **Step 7: Write the failing action tests**

Create `src/app/(app)/paints/goals/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createColourGoal, deleteColourGoal, resetGoalDismissals, updateColourGoal } from "./actions";

beforeEach(() => vi.clearAllMocks());

const input = {
  name: " Blues ",
  note: "",
  preferredBrandIds: ["b1", "bogus"],
  targets: [
    { label: "shadow", hex: "#1e4e9e", tolerance: "near", specialtyClass: "OPAQUE" },
    { label: "highlight", hex: "#9CC3F0", tolerance: "close", specialtyClass: "OPAQUE" },
  ],
};
const targetRows = [
  { label: "shadow", hex: "#1E4E9E", tolerance: "near", specialtyClass: "OPAQUE", position: 0 },
  { label: "highlight", hex: "#9CC3F0", tolerance: "close", specialtyClass: "OPAQUE", position: 1 },
];

describe("createColourGoal", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createColourGoal(input)).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.colourGoal.create).not.toHaveBeenCalled();
  });

  it("rejects invalid input", async () => {
    signedIn("user-1");
    expect(await createColourGoal({ ...input, targets: [] })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.colourGoal.create).not.toHaveBeenCalled();
  });

  it("refuses a 51st goal", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.count.mockResolvedValue(50);
    expect(await createColourGoal(input)).toEqual({ success: false, error: "You can have at most 50 goals" });
    expect(prismaMock.colourGoal.count).toHaveBeenCalledWith({ where: { userId: "user-1" } });
    expect(prismaMock.colourGoal.create).not.toHaveBeenCalled();
  });

  it("creates the goal for the session user with ordered targets and only real paint brands", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.count.mockResolvedValue(0);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1" }]);
    prismaMock.colourGoal.create.mockResolvedValue({ id: "g1" });

    expect(await createColourGoal(input)).toEqual({ success: true, data: { id: "g1" } });
    expect(prismaMock.catalogueBrand.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["b1", "bogus"] }, products: { some: { kind: "PAINT" } } },
      select: { id: true },
    });
    expect(prismaMock.colourGoal.create).toHaveBeenCalledWith({
      data: { userId: "user-1", name: "Blues", note: null, preferredBrandIds: ["b1"], targets: { create: targetRows } },
      select: { id: true },
    });
  });
});

describe("updateColourGoal", () => {
  it("never touches another user's goal", async () => {
    signedIn("user-1");
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);
    prismaMock.colourGoal.findFirst.mockResolvedValue(null);

    expect(await updateColourGoal("g-other", input)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.colourGoal.findFirst).toHaveBeenCalledWith({
      where: { id: "g-other", userId: "user-1" },
      select: { targets: { select: { id: true } } },
    });
    expect(prismaMock.colourGoal.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.colourGoalTarget.deleteMany).not.toHaveBeenCalled();
    expect(prismaMock.colourGoalTarget.createMany).not.toHaveBeenCalled();
    expect(prismaMock.colourSuggestionDismissal.deleteMany).not.toHaveBeenCalled();
  });

  it("replaces the targets and clears the old targets' dismissals in one transaction", async () => {
    signedIn("user-1");
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1" }]);
    prismaMock.colourGoal.findFirst.mockResolvedValue({ targets: [{ id: "t-old" }] });
    prismaMock.colourGoal.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.colourGoalTarget.deleteMany.mockResolvedValue({ count: 1 });
    prismaMock.colourGoalTarget.createMany.mockResolvedValue({ count: 2 });
    prismaMock.colourSuggestionDismissal.deleteMany.mockResolvedValue({ count: 0 });

    expect(await updateColourGoal("g1", input)).toEqual({ success: true, data: undefined });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.colourGoal.updateMany).toHaveBeenCalledWith({
      where: { id: "g1", userId: "user-1" },
      data: { name: "Blues", note: null, preferredBrandIds: ["b1"] },
    });
    expect(prismaMock.colourGoalTarget.deleteMany).toHaveBeenCalledWith({ where: { goalId: "g1", goal: { userId: "user-1" } } });
    expect(prismaMock.colourGoalTarget.createMany).toHaveBeenCalledWith({
      data: targetRows.map((t) => ({ ...t, goalId: "g1" })),
    });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", OR: [{ key: { startsWith: "suggest:target-t-old:" } }] },
    });
  });
});

describe("deleteColourGoal", () => {
  it("returns Not found for another user's goal", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.findFirst.mockResolvedValue(null);
    expect(await deleteColourGoal("g-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.colourGoal.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes the goal and its dismissals, keyed on the session user", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.findFirst.mockResolvedValue({ targets: [{ id: "t1" }, { id: "t2" }] });
    prismaMock.colourGoal.deleteMany.mockResolvedValue({ count: 1 });
    prismaMock.colourSuggestionDismissal.deleteMany.mockResolvedValue({ count: 0 });

    expect(await deleteColourGoal("g1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.colourGoal.deleteMany).toHaveBeenCalledWith({ where: { id: "g1", userId: "user-1" } });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        OR: [{ key: { startsWith: "suggest:target-t1:" } }, { key: { startsWith: "suggest:target-t2:" } }],
      },
    });
  });
});

describe("resetGoalDismissals", () => {
  it("requires sign-in and an owned goal", async () => {
    signedOut();
    expect(await resetGoalDismissals("g1")).toEqual({ success: false, error: "Unauthorized" });
    signedIn("user-1");
    prismaMock.colourGoal.findFirst.mockResolvedValue(null);
    expect(await resetGoalDismissals("g-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes only that goal's dismissals for the session user", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.findFirst.mockResolvedValue({ targets: [{ id: "t1" }] });
    prismaMock.colourSuggestionDismissal.deleteMany.mockResolvedValue({ count: 2 });
    expect(await resetGoalDismissals("g1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", OR: [{ key: { startsWith: "suggest:target-t1:" } }] },
    });
  });
});
```

Run: `npx vitest run 'src/app/(app)/paints/goals/actions.test.ts'`. Expected: FAIL (module not found).

- [ ] **Step 8: Implement the actions**

Create `src/app/(app)/paints/goals/actions.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { suggestionKey, targetContext } from "@/lib/colour/dismissal-keys";
import { MAX_GOALS, colourGoalSchema, type ColourGoalInput } from "@/schemas/colour-goal.schema";
import type { ActionResult } from "@/types/api.types";

function isValidId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 64;
}

function targetRows(targets: ColourGoalInput["targets"]) {
  return targets.map((t, position) => ({
    label: t.label,
    hex: t.hex.toUpperCase(),
    tolerance: t.tolerance,
    specialtyClass: t.specialtyClass,
    position,
  }));
}

/** Keeps only ids of catalogue brands that have paints, in the submitted order. */
async function paintBrandIds(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const found = await prisma.catalogueBrand.findMany({
    where: { id: { in: ids }, products: { some: { kind: "PAINT" } } },
    select: { id: true },
  });
  const ok = new Set(found.map((b) => b.id));
  return [...new Set(ids)].filter((id) => ok.has(id));
}

/** The session user's dismissals of suggestions shown under these targets. */
function targetDismissalsWhere(userId: string, targetIds: string[]): Prisma.ColourSuggestionDismissalWhereInput {
  // suggestionKey(context, "") is the shared prefix "suggest:target-<id>:".
  return { userId, OR: targetIds.map((id) => ({ key: { startsWith: suggestionKey(targetContext(id), "") } })) };
}

const OWNED_GOAL_SELECT = { targets: { select: { id: true } } } satisfies Prisma.ColourGoalSelect;

function revalidateGoals() {
  revalidatePath("/paints/goals");
}

export async function createColourGoal(input: unknown): Promise<ActionResult<{ id: string }>> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  const userId = session.user.id;

  const parsed = colourGoalSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Validation failed" };
  const d = parsed.data;

  if ((await prisma.colourGoal.count({ where: { userId } })) >= MAX_GOALS) {
    return { success: false, error: `You can have at most ${MAX_GOALS} goals` };
  }

  try {
    const goal = await prisma.colourGoal.create({
      data: {
        userId,
        name: d.name,
        note: d.note || null,
        preferredBrandIds: await paintBrandIds(d.preferredBrandIds),
        targets: { create: targetRows(d.targets) },
      },
      select: { id: true },
    });
    revalidateGoals();
    return { success: true, data: { id: goal.id } };
  } catch {
    return { success: false, error: "Failed to create goal" };
  }
}

/** Replaces name, note, brands and all targets. The old targets' dismissals go with them. */
export async function updateColourGoal(id: string, input: unknown): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id)) return { success: false, error: "Not found" };
  const userId = session.user.id;

  const parsed = colourGoalSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Validation failed" };
  const d = parsed.data;
  const preferredBrandIds = await paintBrandIds(d.preferredBrandIds);

  try {
    const found = await prisma.$transaction(async (tx) => {
      const goal = await tx.colourGoal.findFirst({ where: { id, userId }, select: OWNED_GOAL_SELECT });
      if (!goal) return false;
      const res = await tx.colourGoal.updateMany({
        where: { id, userId },
        data: { name: d.name, note: d.note || null, preferredBrandIds },
      });
      if (res.count === 0) return false;
      await tx.colourGoalTarget.deleteMany({ where: { goalId: id, goal: { userId } } });
      await tx.colourGoalTarget.createMany({ data: targetRows(d.targets).map((t) => ({ ...t, goalId: id })) });
      if (goal.targets.length) {
        await tx.colourSuggestionDismissal.deleteMany({
          where: targetDismissalsWhere(userId, goal.targets.map((t) => t.id)),
        });
      }
      return true;
    });
    if (!found) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to update goal" };
  }
  revalidateGoals();
  return { success: true, data: undefined };
}

export async function deleteColourGoal(id: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(id)) return { success: false, error: "Not found" };
  const userId = session.user.id;

  try {
    const found = await prisma.$transaction(async (tx) => {
      const goal = await tx.colourGoal.findFirst({ where: { id, userId }, select: OWNED_GOAL_SELECT });
      if (!goal) return false;
      const res = await tx.colourGoal.deleteMany({ where: { id, userId } });
      if (res.count === 0) return false;
      if (goal.targets.length) {
        await tx.colourSuggestionDismissal.deleteMany({
          where: targetDismissalsWhere(userId, goal.targets.map((t) => t.id)),
        });
      }
      return true;
    });
    if (!found) return { success: false, error: "Not found" };
  } catch {
    return { success: false, error: "Failed to delete goal" };
  }
  revalidateGoals();
  return { success: true, data: undefined };
}

/** Bring back every dismissed suggestion of one of the session user's goals. */
export async function resetGoalDismissals(goalId: string): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (!isValidId(goalId)) return { success: false, error: "Not found" };
  const userId = session.user.id;

  const goal = await prisma.colourGoal.findFirst({ where: { id: goalId, userId }, select: OWNED_GOAL_SELECT });
  if (!goal) return { success: false, error: "Not found" };

  if (goal.targets.length) {
    try {
      await prisma.colourSuggestionDismissal.deleteMany({
        where: targetDismissalsWhere(userId, goal.targets.map((t) => t.id)),
      });
    } catch {
      return { success: false, error: "Could not reset" };
    }
  }
  revalidateGoals();
  return { success: true, data: undefined };
}
```

Run: `npx vitest run 'src/app/(app)/paints/goals/actions.test.ts'`. Expected: PASS (10 tests).

- [ ] **Step 9: Add the form, the card actions and the page**

Create `src/app/(app)/paints/goals/_components/goal-form.tsx`:

```tsx
"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { SPECIALTY_LABELS } from "@/lib/colour/labels";
import {
  GOAL_CLASSES,
  GOAL_TOLERANCES,
  MAX_TARGETS,
  colourGoalSchema,
  type ColourGoalInput,
} from "@/schemas/colour-goal.schema";
import { createColourGoal, updateColourGoal } from "../actions";

export interface GoalFormGoal extends ColourGoalInput {
  id: string;
}

interface GoalFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brands: { id: string; name: string }[];
  goal?: GoalFormGoal;
}

const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground";
const NEW_TARGET = { label: "", hex: "#808080", tolerance: "near", specialtyClass: "OPAQUE" } as const;

export function GoalFormDialog({ open, onOpenChange, brands, goal }: GoalFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{goal ? "Edit goal" : "New colour goal"}</DialogTitle>
          <DialogDescription>
            Up to {MAX_TARGETS} target colours. Suggestions only appear for targets none of your paints cover.
          </DialogDescription>
        </DialogHeader>
        <GoalForm brands={brands} goal={goal} onSuccess={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function GoalForm({ brands, goal, onSuccess }: { brands: { id: string; name: string }[]; goal?: GoalFormGoal; onSuccess: () => void }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const form = useForm<ColourGoalInput>({
    resolver: zodResolver(colourGoalSchema),
    defaultValues: {
      name: goal?.name ?? "",
      note: goal?.note ?? "",
      preferredBrandIds: goal?.preferredBrandIds ?? [],
      targets: goal?.targets ?? [{ ...NEW_TARGET }],
    },
  });
  const targets = useFieldArray({ control: form.control, name: "targets" });

  function onSubmit(values: ColourGoalInput) {
    startTransition(async () => {
      const res = goal ? await updateColourGoal(goal.id, values) : await createColourGoal(values);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(goal ? "Goal updated" : "Goal created");
      onSuccess();
      router.refresh();
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Name</FormLabel>
              <FormControl>
                <Input placeholder="e.g. Ultramarine armour" maxLength={80} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="note"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Note</FormLabel>
              <FormControl>
                <Textarea rows={2} maxLength={500} placeholder="Optional" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="preferredBrandIds"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Preferred brands (none = any)</FormLabel>
              <FormControl>
                <select
                  multiple
                  size={5}
                  className="w-full rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground"
                  value={field.value}
                  onChange={(e) => field.onChange(Array.from(e.target.selectedOptions, (o) => o.value))}
                >
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="space-y-3">
          <p className="text-sm font-medium">Targets</p>
          {targets.fields.map((t, i) => (
            <div key={t.id} className="grid grid-cols-[auto_1fr_auto] items-start gap-2 rounded-md border p-2 sm:grid-cols-[auto_1fr_auto_auto_auto]">
              <FormField
                control={form.control}
                name={`targets.${i}.hex`}
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <input type="color" aria-label="Target colour" className="h-9 w-12 cursor-pointer rounded border" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`targets.${i}.label`}
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <Input placeholder="e.g. shadow" maxLength={40} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="sm:order-last"
                onClick={() => targets.remove(i)}
                disabled={targets.fields.length <= 1}
                title="Remove target"
              >
                <Trash2 className="h-4 w-4" />
                <span className="sr-only">Remove target</span>
              </Button>
              <FormField
                control={form.control}
                name={`targets.${i}.tolerance`}
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <select aria-label="Tolerance" className={selectClass} {...field}>
                        {GOAL_TOLERANCES.map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`targets.${i}.specialtyClass`}
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <select aria-label="Kind" className={selectClass} {...field}>
                        {GOAL_CLASSES.map((c) => (
                          <option key={c} value={c}>{SPECIALTY_LABELS[c]}</option>
                        ))}
                      </select>
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => targets.append({ ...NEW_TARGET })}
            disabled={targets.fields.length >= MAX_TARGETS}
          >
            <Plus className="mr-2 h-4 w-4" />
            Add target
          </Button>
          {(form.formState.errors.targets?.root?.message ?? form.formState.errors.targets?.message) && (
            <p className="text-sm text-destructive">
              {form.formState.errors.targets?.root?.message ?? form.formState.errors.targets?.message}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button type="submit" disabled={isPending}>
            {isPending ? "Saving..." : goal ? "Update" : "Create"}
          </Button>
        </div>
      </form>
    </Form>
  );
}
```

Create `src/app/(app)/paints/goals/_components/goal-card-actions.tsx`:

```tsx
"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DeleteDialog } from "@/components/shared/delete-dialog";
import { deleteColourGoal, resetGoalDismissals } from "../actions";
import { GoalFormDialog, type GoalFormGoal } from "./goal-form";

type Brands = { id: string; name: string }[];

export function NewGoalButton({ brands, disabled }: { brands: Brands; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} disabled={disabled} title={disabled ? "You have 50 goals" : undefined}>
        <Plus className="mr-2 h-4 w-4" />
        New goal
      </Button>
      <GoalFormDialog open={open} onOpenChange={setOpen} brands={brands} />
    </>
  );
}

export function GoalCardActions({ goal, brands, hasDismissed }: { goal: GoalFormGoal; brands: Brands; hasDismissed: boolean }) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  function remove() {
    startTransition(async () => {
      const res = await deleteColourGoal(goal.id);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Goal deleted");
      setDeleteOpen(false);
      router.refresh();
    });
  }

  function reset() {
    startTransition(async () => {
      const res = await resetGoalDismissals(goal.id);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex shrink-0 gap-1">
      {hasDismissed && (
        <Button variant="ghost" size="sm" onClick={reset} disabled={isPending} title="Show dismissed suggestions again">
          <RotateCcw className="h-4 w-4" />
          <span className="sr-only">Reset dismissals</span>
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={() => setEditOpen(true)} title="Edit goal">
        <Pencil className="h-4 w-4" />
        <span className="sr-only">Edit goal</span>
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setDeleteOpen(true)} title="Delete goal">
        <Trash2 className="h-4 w-4" />
        <span className="sr-only">Delete goal</span>
      </Button>
      <GoalFormDialog open={editOpen} onOpenChange={setEditOpen} brands={brands} goal={goal} />
      <DeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete "${goal.name}"?`}
        description="The goal and its dismissed suggestions are removed. Your paints and wishlist are not touched."
        onConfirm={remove}
        isLoading={isPending}
      />
    </div>
  );
}
```

Create `src/app/(app)/paints/goals/page.tsx`:

```tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColourNote } from "@/components/shared/colour-note";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getColourGoals, getExplorerOptions } from "@/data/colour.queries";
import { SPECIALTY_LABELS, matchLabel } from "@/lib/colour/labels";
import { MAX_GOALS } from "@/schemas/colour-goal.schema";
import type { ColourGoalView } from "@/types/colour.types";
import { CataloguePaintRow } from "../_components/catalogue-paint-row";
import { DismissButton } from "../gaps/_components/dismiss-button";
import { GoalCardActions, NewGoalButton } from "./_components/goal-card-actions";
import type { GoalFormGoal } from "./_components/goal-form";

export const dynamic = "force-dynamic";

function toFormGoal(g: ColourGoalView): GoalFormGoal {
  return {
    id: g.id,
    name: g.name,
    note: g.note ?? "",
    preferredBrandIds: g.preferredBrandIds,
    targets: g.targets.map((t) => ({ label: t.label, hex: t.hex, tolerance: t.tolerance, specialtyClass: t.specialtyClass })),
  };
}

export default async function GoalsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const [goals, options] = await Promise.all([getColourGoals(session.user.id), getExplorerOptions()]);
  const brandName = new Map(options.brands.map((b) => [b.id, b.name]));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Colour goals"
        description="Target colours for a scheme or triad. Each target is checked against your paints; uncovered ones get catalogue suggestions."
      >
        <NewGoalButton brands={options.brands} disabled={goals.length >= MAX_GOALS} />
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints">Back to paints</Link>
        </Button>
      </PageHeader>
      <ColourNote />

      {goals.length === 0 ? (
        <p className="text-sm text-muted-foreground">No goals yet. A goal holds up to five target colours, for example a shade, a base and a highlight.</p>
      ) : (
        <div className="space-y-4">
          {goals.map((g) => (
            <Card key={g.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
                <div className="min-w-0">
                  <CardTitle className="text-base">{g.name}</CardTitle>
                  {g.note && <p className="text-xs text-muted-foreground">{g.note}</p>}
                  {g.preferredBrandIds.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      Brands: {g.preferredBrandIds.map((id) => brandName.get(id) ?? "unknown brand").join(", ")}
                    </p>
                  )}
                </div>
                <GoalCardActions goal={toFormGoal(g)} brands={options.brands} hasDismissed={g.targets.some((t) => t.dismissedCount > 0)} />
              </CardHeader>
              <CardContent className="space-y-3">
                {g.targets.map((t) => (
                  <div key={t.id} className="rounded-md border p-2">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <ColorSwatch hex={t.hex} size="md" />
                      <span className="font-medium">{t.label}</span>
                      <Badge variant="outline" className="text-xs">{t.tolerance}</Badge>
                      <Badge variant="outline" className="text-xs">{SPECIALTY_LABELS[t.specialtyClass]}</Badge>
                      {t.covered ? (
                        <span className="text-muted-foreground">
                          Covered by {t.covered.name} ({t.covered.brand}), {matchLabel(t.covered.match)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Not covered</span>
                      )}
                    </div>
                    {!t.covered && (
                      <div className="mt-1 pl-1">
                        {t.suggestions.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            No catalogue paint within this tolerance{g.preferredBrandIds.length ? " from the preferred brands" : ""}.
                            {t.dismissedCount > 0 ? ` ${t.dismissedCount} dismissed.` : ""}
                          </p>
                        ) : (
                          t.suggestions.map((s) => (
                            <CataloguePaintRow key={s.variantId} paint={s} match={s.match} wishlisted={s.wishlisted}>
                              <DismissButton dismissKey={s.dismissKey} label={`Dismiss ${s.name}`} />
                            </CataloguePaintRow>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
```

In `src/app/(app)/paints/_components/paint-table.tsx`, replace

```tsx
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints/gaps">Gaps</Link>
        </Button>
```

with

```tsx
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints/gaps">Gaps</Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints/goals">Goals</Link>
        </Button>
```

- [ ] **Step 10: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- all tests pass, with 16 more than after Task 9 (3 schema, 3 goal query and 10 action tests);
- `tsc` is clean;
- lint shows the 9 baseline errors only.

Then run the protected-paths command. Expected: no output.

Also check that the showcase never reads goals: `grep -rn "colourGoal" src/data/showcase.queries.ts "src/app/(app)/showcase"`. Expected: no output.

- [ ] **Step 11: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261211150000_colour_goals src/test/mocks.ts \
  src/schemas/colour-goal.schema.ts src/schemas/colour-goal.schema.test.ts \
  src/data/colour.queries.ts src/data/colour.queries.test.ts src/types/colour.types.ts \
  'src/app/(app)/paints/goals' 'src/app/(app)/paints/_components/paint-table.tsx'
git commit -m "$(cat <<'EOF'
feat(colour): private colour goals with targets and suggestions

A goal holds 1–5 target colours, each with a tolerance and a specialty
class. A target is covered by the nearest owned paint within tolerance;
otherwise up to five ACTIVE catalogue paints of the class within
tolerance (and from preferred brands) are suggested. CRUD is keyed on
the session user, targets are replaced in one transaction, and the old
targets' dismissals are removed with them. Limit: 50 goals per user.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 11: Filament lines on `/ranges` — progress, follow and detail [sonnet]

**Model:** sonnet. This task follows the paint-range pattern. The one subtlety is how a colour is counted.

Spec §5.2.
- OFD product lines are `ProductRange kind = FILAMENT` (2,133 in the sandbox). They get progress, follow and a detail page, like paint ranges.
- **A colour is the group (rangeId, product name).** OFD stores one `CatalogueProduct` per spool size: 25,535 filament products, but only 16,263 distinct (rangeId, name) pairs, each with exactly one variant. Progress therefore counts distinct names, never spools or sizes:
  - owned colours = distinct names among LISTED products in the line that a non-archived owned `Filament` links to;
  - total = distinct names among LISTED products in the line.
- The detail page groups sizes under their colour:
  - a colour is owned when any size is owned;
  - it is discontinued when every size is;
  - it is new when its earliest source record is a new release.

  Each missing size has its own "Add to wishlist" button, because a wishlist entry names a size.
- `/ranges` gains a `?kind=filament` tab. Paint stays the default.
- "New in ranges you follow" stays paint-only. This is a deviation, listed in the self-review: OFD adds one product per spool size, so a new size of a colour the user already tracks would be listed as a new release.
- `followRange` accepts `PAINT` and `FILAMENT` ranges. Filament queries live in a new file, so the paint queries stay unchanged.

**Files:**
- Create: `src/data/filament-range.queries.ts`, `src/data/filament-range.queries.test.ts`
- Modify: `src/app/(app)/ranges/page.tsx` (replaced whole), `src/app/(app)/ranges/[rangeId]/page.tsx`, `src/app/(app)/ranges/actions.ts`, `src/app/(app)/ranges/actions.test.ts`

**Interfaces:**
- Consumes:
  - from `range-progress.queries`: `sourceBaselines` (exported in Task 8), `RangeProgress`, `BrowsableRange`, `getRangeProgress`, `getAllPaintRanges`, `getNewInFollowedRanges`, `getRangeDetail`;
  - `isNewRelease`;
  - `FollowButton`, `AddToWishlistButton`.
- Produces:
  - `getFilamentRangeProgress(userId) → RangeProgress[]`;
  - `getAllFilamentRanges(userId) → BrowsableRange[]`;
  - `getFilamentRangeDetail(userId, rangeId, now?) → FilamentRangeDetail | null`;
  - the types `FilamentRangeSize`, `FilamentRangeColour`, `FilamentRangeDetail`.

- [ ] **Step 1: Write the failing query tests**

Create `src/data/filament-range.queries.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getAllFilamentRanges, getFilamentRangeDetail, getFilamentRangeProgress } from "./filament-range.queries";

beforeEach(() => vi.clearAllMocks());

const range = (id: string, name: string, brand = "Prusament") => ({ id, name, discontinued: false, brand: { name: brand } });

describe("getFilamentRangeProgress", () => {
  it("returns nothing without owned links or follows", async () => {
    prismaMock.filament.findMany.mockResolvedValue([]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([]);
    expect(await getFilamentRangeProgress("user-1")).toEqual([]);
    expect(prismaMock.filament.findMany.mock.calls[0][0].where).toEqual({
      userId: "user-1",
      archived: false,
      catalogueVariantId: { not: null },
    });
    expect(prismaMock.productRange.findMany).not.toHaveBeenCalled();
  });

  it("counts distinct colours, not spools or sizes", async () => {
    prismaMock.filament.findMany.mockResolvedValue([
      { catalogueVariantId: "v-1kg" },
      { catalogueVariantId: "v-250g" },
      { catalogueVariantId: "v-jet" },
    ]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r2" }]);
    prismaMock.productVariant.findMany.mockResolvedValue([
      { product: { rangeId: "r1", name: "Galaxy Black" } },
      { product: { rangeId: "r1", name: "Galaxy Black" } },
      { product: { rangeId: "r1", name: "Jet Black" } },
    ]);
    prismaMock.productRange.findMany.mockResolvedValue([range("r2", "PETG"), range("r1", "PLA")]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([
      { rangeId: "r1", name: "Galaxy Black" },
      { rangeId: "r1", name: "Jet Black" },
      { rangeId: "r1", name: "Lipstick Red" },
      { rangeId: "r2", name: "Signal White" },
    ]);

    const res = await getFilamentRangeProgress("user-1");

    expect(prismaMock.productVariant.findMany.mock.calls[0][0].where).toEqual({
      id: { in: ["v-1kg", "v-250g", "v-jet"] },
      status: { not: "UNLISTED" },
      product: { kind: "FILAMENT", status: { not: "UNLISTED" }, rangeId: { not: null } },
    });
    expect(prismaMock.productRange.findMany.mock.calls[0][0].where).toEqual({ id: { in: ["r1", "r2"] }, kind: "FILAMENT" });
    expect(prismaMock.catalogueProduct.groupBy.mock.calls[0][0]).toEqual({
      by: ["rangeId", "name"],
      where: { kind: "FILAMENT", rangeId: { in: ["r1", "r2"] }, status: { not: "UNLISTED" } },
    });
    expect(res).toEqual([
      { rangeId: "r2", rangeName: "PETG", brandName: "Prusament", discontinued: false, owned: 0, total: 1, followed: true },
      { rangeId: "r1", rangeName: "PLA", brandName: "Prusament", discontinued: false, owned: 2, total: 3, followed: false },
    ]);
  });
});

describe("getAllFilamentRanges", () => {
  it("lists filament lines with a listed product and marks the user's follows", async () => {
    prismaMock.productRange.findMany.mockResolvedValue([range("r1", "PLA")]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r1" }]);
    expect(await getAllFilamentRanges("user-1")).toEqual([
      { rangeId: "r1", rangeName: "PLA", brandName: "Prusament", discontinued: false, followed: true },
    ]);
    expect(prismaMock.productRange.findMany.mock.calls[0][0].where).toEqual({
      kind: "FILAMENT",
      products: { some: { status: { not: "UNLISTED" } } },
    });
    expect(prismaMock.rangeFollow.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1" });
  });
});

describe("getFilamentRangeDetail", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const old = { sourceId: "ofd", firstSeenAt: new Date("2026-10-01T00:00:00Z") };
  const recent = { sourceId: "ofd", firstSeenAt: new Date("2026-12-05T00:00:00Z") };
  const size = (id: string, label: string, netWeightG: number, rec = old, status = "ACTIVE") => ({
    id, label, netWeightG, colorHex: "#111111", status, sourceRecords: [rec],
  });

  it("refuses a malformed id or a range that is not a filament line", async () => {
    expect(await getFilamentRangeDetail("user-1", "x".repeat(65))).toBeNull();
    expect(prismaMock.productRange.findFirst).not.toHaveBeenCalled();
    prismaMock.productRange.findFirst.mockResolvedValue(null);
    expect(await getFilamentRangeDetail("user-1", "r-paint")).toBeNull();
    expect(prismaMock.productRange.findFirst.mock.calls[0][0].where).toEqual({ id: "r-paint", kind: "FILAMENT" });
  });

  it("groups spool sizes under one colour and counts colours", async () => {
    prismaMock.productRange.findFirst.mockResolvedValue(range("r1", "PLA"));
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      { name: "Galaxy Black", status: "ACTIVE", variants: [size("v-1kg", "1 kg · 1.75 mm", 1000)] },
      { name: "Galaxy Black", status: "ACTIVE", variants: [size("v-250g", "250 g · 1.75 mm", 250)] },
      { name: "Lipstick Red", status: "ACTIVE", variants: [size("v-red", "1 kg · 1.75 mm", 1000, recent)] },
      { name: "Old Grey", status: "DISCONTINUED", variants: [size("v-grey", "1 kg · 1.75 mm", 1000)] },
    ]);
    prismaMock.filament.findMany.mockResolvedValue([{ catalogueVariantId: "v-250g" }]);
    prismaMock.rangeFollow.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([{ sourceId: "ofd", _min: { finishedAt: new Date("2026-11-01T00:00:00Z") } }]);

    const res = await getFilamentRangeDetail("user-1", "r1", now);

    expect(prismaMock.catalogueProduct.findMany.mock.calls[0][0].where).toEqual({
      rangeId: "r1",
      kind: "FILAMENT",
      status: { not: "UNLISTED" },
    });
    expect(prismaMock.rangeFollow.findFirst.mock.calls[0][0].where).toEqual({ userId: "user-1", rangeId: "r1" });
    expect(res).toMatchObject({ rangeId: "r1", followed: true, owned: 1, total: 3 });
    expect(res!.colours.map((c) => [c.name, c.owned, c.isNew, c.discontinued])).toEqual([
      ["Galaxy Black", true, false, false],
      ["Lipstick Red", false, true, false],
      ["Old Grey", false, false, true],
    ]);
    expect(res!.colours[0].sizes).toEqual([
      { variantId: "v-250g", label: "250 g · 1.75 mm", discontinued: false, owned: true },
      { variantId: "v-1kg", label: "1 kg · 1.75 mm", discontinued: false, owned: false },
    ]);
  });
});
```

Run: `npx vitest run src/data/filament-range.queries.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 2: Implement the queries**

Create `src/data/filament-range.queries.ts`:

```ts
import { prisma } from "@/lib/prisma";
import { isNewRelease } from "@/lib/catalogue/new-release";
import { sourceBaselines, type BrowsableRange, type RangeProgress } from "@/data/range-progress.queries";

/**
 * OFD stores one CatalogueProduct per spool size, so a filament *colour* is the
 * group (rangeId, product name). Progress counts colours, never spools or sizes.
 */

export interface FilamentRangeSize {
  variantId: string;
  /** e.g. "1 kg · 1.75 mm" */
  label: string;
  discontinued: boolean;
  owned: boolean;
}

export interface FilamentRangeColour {
  name: string;
  colorHex: string | null;
  /** Any size owned. */
  owned: boolean;
  /** Its earliest source record is a new release. */
  isNew: boolean;
  /** Every size discontinued. */
  discontinued: boolean;
  sizes: FilamentRangeSize[];
}

export interface FilamentRangeDetail {
  rangeId: string;
  rangeName: string;
  brandName: string;
  discontinued: boolean;
  followed: boolean;
  /** Owned colours. */
  owned: number;
  /** Listed colours. */
  total: number;
  colours: FilamentRangeColour[];
}

const LISTED = { not: "UNLISTED" as const };
const ID_MAX = 64;
/** 2,133 filament lines in the sandbox. */
const ALL_RANGES_TAKE = 3000;
/** The largest line has 440 products (sizes). */
const DETAIL_TAKE = 2000;

const RANGE_SELECT = { id: true, name: true, discontinued: true, brand: { select: { name: true } } } as const;

async function ownedFilamentVariantIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.filament.findMany({
    where: { userId, archived: false, catalogueVariantId: { not: null } },
    select: { catalogueVariantId: true },
  });
  return new Set(rows.map((r) => r.catalogueVariantId).filter((id): id is string => id !== null));
}

function addTo(map: Map<string, Set<string>>, key: string, value: string) {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

export async function getFilamentRangeProgress(userId: string): Promise<RangeProgress[]> {
  const [owned, follows] = await Promise.all([
    ownedFilamentVariantIds(userId),
    prisma.rangeFollow.findMany({ where: { userId }, select: { rangeId: true } }),
  ]);

  const ownedVariants = owned.size
    ? await prisma.productVariant.findMany({
        where: { id: { in: [...owned] }, status: LISTED, product: { kind: "FILAMENT", status: LISTED, rangeId: { not: null } } },
        select: { product: { select: { rangeId: true, name: true } } },
      })
    : [];
  const ownedColours = new Map<string, Set<string>>();
  for (const v of ownedVariants) if (v.product.rangeId) addTo(ownedColours, v.product.rangeId, v.product.name);

  const followed = new Set(follows.map((f) => f.rangeId));
  const rangeIds = [...new Set([...ownedColours.keys(), ...followed])].sort();
  if (rangeIds.length === 0) return [];

  const [ranges, colours] = await Promise.all([
    prisma.productRange.findMany({ where: { id: { in: rangeIds }, kind: "FILAMENT" }, select: RANGE_SELECT }),
    prisma.catalogueProduct.groupBy({
      by: ["rangeId", "name"],
      where: { kind: "FILAMENT", rangeId: { in: rangeIds }, status: LISTED },
    }),
  ]);
  const totals = new Map<string, Set<string>>();
  for (const c of colours) if (c.rangeId) addTo(totals, c.rangeId, c.name);

  return ranges
    .map((r) => ({
      rangeId: r.id,
      rangeName: r.name,
      brandName: r.brand.name,
      discontinued: r.discontinued,
      owned: ownedColours.get(r.id)?.size ?? 0,
      total: totals.get(r.id)?.size ?? 0,
      followed: followed.has(r.id),
    }))
    .sort((a, b) => a.brandName.localeCompare(b.brandName) || a.rangeName.localeCompare(b.rangeName));
}

/** Every filament line with at least one listed product, for browsing and following. */
export async function getAllFilamentRanges(userId: string): Promise<BrowsableRange[]> {
  const [ranges, follows] = await Promise.all([
    prisma.productRange.findMany({
      where: { kind: "FILAMENT", products: { some: { status: LISTED } } },
      orderBy: [{ brand: { name: "asc" } }, { name: "asc" }],
      take: ALL_RANGES_TAKE,
      select: RANGE_SELECT,
    }),
    prisma.rangeFollow.findMany({ where: { userId }, select: { rangeId: true } }),
  ]);
  const followed = new Set(follows.map((f) => f.rangeId));
  return ranges.map((r) => ({
    rangeId: r.id,
    rangeName: r.name,
    brandName: r.brand.name,
    discontinued: r.discontinued,
    followed: followed.has(r.id),
  }));
}

export async function getFilamentRangeDetail(userId: string, rangeId: string, now = new Date()): Promise<FilamentRangeDetail | null> {
  if (typeof rangeId !== "string" || rangeId.length === 0 || rangeId.length > ID_MAX) return null;
  const range = await prisma.productRange.findFirst({ where: { id: rangeId, kind: "FILAMENT" }, select: RANGE_SELECT });
  if (!range) return null;

  const [products, owned, follow, baselines] = await Promise.all([
    prisma.catalogueProduct.findMany({
      where: { rangeId: range.id, kind: "FILAMENT", status: LISTED },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: DETAIL_TAKE,
      select: {
        name: true,
        status: true,
        variants: {
          where: { status: LISTED },
          orderBy: { id: "asc" },
          select: {
            id: true, label: true, netWeightG: true, colorHex: true, status: true,
            sourceRecords: { orderBy: { firstSeenAt: "asc" }, take: 1, select: { sourceId: true, firstSeenAt: true } },
          },
        },
      },
    }),
    ownedFilamentVariantIds(userId),
    prisma.rangeFollow.findFirst({ where: { userId, rangeId: range.id }, select: { id: true } }),
    sourceBaselines(),
  ]);

  type Acc = {
    colour: FilamentRangeColour;
    weights: Map<string, number>;
    first: { sourceId: string; firstSeenAt: Date } | null;
  };
  const byName = new Map<string, Acc>();
  for (const p of products) {
    for (const v of p.variants) {
      let acc = byName.get(p.name);
      if (!acc) {
        acc = {
          colour: { name: p.name, colorHex: null, owned: false, isNew: false, discontinued: true, sizes: [] },
          weights: new Map(),
          first: null,
        };
        byName.set(p.name, acc);
      }
      const isOwned = owned.has(v.id);
      const discontinued = v.status === "DISCONTINUED" || p.status === "DISCONTINUED";
      acc.colour.sizes.push({ variantId: v.id, label: v.label ?? "Spool", discontinued, owned: isOwned });
      acc.weights.set(v.id, v.netWeightG ?? Number.MAX_SAFE_INTEGER);
      acc.colour.colorHex ??= v.colorHex;
      acc.colour.owned ||= isOwned;
      acc.colour.discontinued &&= discontinued;
      const rec = v.sourceRecords[0];
      if (rec && (!acc.first || rec.firstSeenAt.getTime() < acc.first.firstSeenAt.getTime())) acc.first = rec;
    }
  }

  const colours = [...byName.values()].map(({ colour, weights, first }) => ({
    ...colour,
    sizes: [...colour.sizes].sort((a, b) => weights.get(a.variantId)! - weights.get(b.variantId)! || a.label.localeCompare(b.label)),
    isNew: first ? isNewRelease(first.firstSeenAt, baselines.get(first.sourceId) ?? null, now) : false,
  }));

  return {
    rangeId: range.id,
    rangeName: range.name,
    brandName: range.brand.name,
    discontinued: range.discontinued,
    followed: !!follow,
    owned: colours.filter((c) => c.owned).length,
    total: colours.length,
    colours,
  };
}
```

Run: `npx vitest run src/data/filament-range.queries.test.ts`. Expected: PASS (5 tests).

- [ ] **Step 3: Let `followRange` accept filament lines**

In `src/app/(app)/ranges/actions.test.ts`, replace

```ts
  it("refuses a range that is not a paint range", async () => {
    signedIn("user-1");
    prismaMock.productRange.findFirst.mockResolvedValue(null);
    expect(await followRange("r-filament")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.productRange.findFirst.mock.calls[0][0].where).toEqual({ id: "r-filament", kind: "PAINT" });
    expect(prismaMock.rangeFollow.upsert).not.toHaveBeenCalled();
  });
```

with

```ts
  it("refuses a range that is not a paint range or a filament line", async () => {
    signedIn("user-1");
    prismaMock.productRange.findFirst.mockResolvedValue(null);
    expect(await followRange("r-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.productRange.findFirst.mock.calls[0][0].where).toEqual({
      id: "r-other",
      kind: { in: ["PAINT", "FILAMENT"] },
    });
    expect(prismaMock.rangeFollow.upsert).not.toHaveBeenCalled();
  });
```

Run: `npx vitest run 'src/app/(app)/ranges/actions.test.ts'`. Expected: FAIL (the `where` still has `kind: "PAINT"`).

In `src/app/(app)/ranges/actions.ts`, replace

```ts
  const range = await prisma.productRange.findFirst({ where: { id: rangeId, kind: "PAINT" }, select: { id: true } });
```

with

```ts
  const range = await prisma.productRange.findFirst({
    where: { id: rangeId, kind: { in: ["PAINT", "FILAMENT"] } },
    select: { id: true },
  });
```

Run: `npx vitest run 'src/app/(app)/ranges/actions.test.ts'`. Expected: PASS (5 tests).

- [ ] **Step 4: Add the filament tab to `/ranges`**

Replace the whole of `src/app/(app)/ranges/page.tsx` with:

```tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  getRangeProgress,
  getNewInFollowedRanges,
  getAllPaintRanges,
  type BrowsableRange,
  type NewRelease,
} from "@/data/range-progress.queries";
import { getAllFilamentRanges, getFilamentRangeProgress } from "@/data/filament-range.queries";
import { FollowButton } from "./_components/follow-button";

export const dynamic = "force-dynamic";

interface RangesPageProps {
  searchParams: Promise<{ kind?: string | string[] }>;
}

function groupByBrand(ranges: BrowsableRange[]): Map<string, BrowsableRange[]> {
  const byBrand = new Map<string, BrowsableRange[]>();
  for (const r of ranges) {
    const list = byBrand.get(r.brandName);
    if (list) list.push(r);
    else byBrand.set(r.brandName, [r]);
  }
  return byBrand;
}

function BrandRanges({ ranges }: { ranges: BrowsableRange[] }) {
  return (
    <div className="space-y-1">
      {ranges.map((r) => (
        <div key={r.rangeId} className="flex items-center justify-between gap-2">
          <Link href={`/ranges/${r.rangeId}`} className="text-sm hover:underline">
            {r.rangeName}{r.discontinued ? " · discontinued" : ""}
          </Link>
          <FollowButton rangeId={r.rangeId} followed={r.followed} />
        </div>
      ))}
    </div>
  );
}

export default async function RangesPage({ searchParams }: RangesPageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;
  const filament = (await searchParams).kind === "filament";

  const [ranges, fresh, allRanges] = filament
    ? await Promise.all([getFilamentRangeProgress(userId), Promise.resolve<NewRelease[]>([]), getAllFilamentRanges(userId)])
    : await Promise.all([getRangeProgress(userId), getNewInFollowedRanges(userId), getAllPaintRanges(userId)]);
  const byBrand = groupByBrand(allRanges);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ranges"
        description={
          filament
            ? "How complete your filament lines are, counted in colours (not spools or sizes) from filaments linked to the catalogue."
            : "How complete your paint ranges are, counted from paints linked to the catalogue."
        }
      >
        <Button variant={filament ? "outline" : "default"} size="sm" asChild>
          <Link href="/ranges">Paints</Link>
        </Button>
        <Button variant={filament ? "default" : "outline"} size="sm" asChild>
          <Link href="/ranges?kind=filament">Filament</Link>
        </Button>
      </PageHeader>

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
        filament ? (
          <p className="text-sm text-muted-foreground">
            No filament lines yet. Link your filaments to the catalogue on{" "}
            <Link href="/filaments/link" className="underline">Match filaments</Link>, or follow a line below.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            No ranges yet. Link your paints to the catalogue on{" "}
            <Link href="/paints/link" className="underline">Match paints</Link>, or pick paints from the catalogue when adding them.
          </p>
        )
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
                  <p className="text-xs text-muted-foreground">
                    {r.owned} of {r.total} {filament ? "colours " : ""}owned ({pct}%)
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {byBrand.size > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{filament ? "All filament lines" : "All paint ranges"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {[...byBrand.entries()].map(([brandName, brandRanges]) =>
              filament ? (
                // 167 brands and ~2,100 lines: collapsed per brand.
                <details key={brandName} className="space-y-2">
                  <summary className="cursor-pointer text-sm font-medium">
                    {brandName} <span className="text-muted-foreground">({brandRanges.length})</span>
                  </summary>
                  <BrandRanges ranges={brandRanges} />
                </details>
              ) : (
                <div key={brandName} className="space-y-2">
                  <p className="text-sm font-medium">{brandName}</p>
                  <BrandRanges ranges={brandRanges} />
                </div>
              ),
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Show a filament line on the detail page**

In `src/app/(app)/ranges/[rangeId]/page.tsx`, replace

```tsx
import { getRangeDetail, type RangeDetailItem } from "@/data/range-progress.queries";
```

with

```tsx
import { getRangeDetail, type RangeDetailItem } from "@/data/range-progress.queries";
import { getFilamentRangeDetail, type FilamentRangeColour, type FilamentRangeDetail } from "@/data/filament-range.queries";
```

and in the same file replace

```tsx
export default async function RangeDetailPage({ params }: { params: Promise<{ rangeId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { rangeId } = await params;

  const detail = await getRangeDetail(session.user.id, rangeId);
  if (!detail) notFound();
```

with

```tsx
function ColourRow({ colour, wishlist }: { colour: FilamentRangeColour; wishlist: boolean }) {
  return (
    <div className="space-y-1 py-1 text-sm">
      <div className="flex items-center gap-3">
        {colour.colorHex ? <ColorSwatch hex={colour.colorHex} size="sm" /> : <div className="h-4 w-4 rounded-sm border border-dashed" />}
        <span className="flex-1 truncate">{colour.name}</span>
        {colour.isNew && <Badge className="text-xs">New</Badge>}
        {colour.discontinued && <Badge variant="outline" className="text-xs">Discontinued</Badge>}
      </div>
      <div className="flex flex-wrap gap-x-3 pl-7 text-xs text-muted-foreground">
        {colour.sizes.map((s) => (
          <span key={s.variantId} className="inline-flex items-center gap-1">
            {s.label}
            {s.owned && <Badge className="text-[10px]">Owned</Badge>}
            {s.discontinued && !colour.discontinued && <span>(discontinued)</span>}
            {wishlist && !s.owned && <AddToWishlistButton variantId={s.variantId} />}
          </span>
        ))}
      </div>
    </div>
  );
}

function FilamentDetailView({ detail }: { detail: FilamentRangeDetail }) {
  const owned = detail.colours.filter((c) => c.owned);
  const missing = detail.colours.filter((c) => !c.owned);
  return (
    <div className="space-y-6">
      <PageHeader title={detail.rangeName} description={`${detail.brandName} · ${detail.owned} of ${detail.total} colours owned`}>
        <FollowButton rangeId={detail.rangeId} followed={detail.followed} />
      </PageHeader>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Missing colours ({missing.length})</CardTitle></CardHeader>
          <CardContent>
            {missing.map((c) => <ColourRow key={c.name} colour={c} wishlist />)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Owned colours ({owned.length})</CardTitle></CardHeader>
          <CardContent>
            {owned.map((c) => <ColourRow key={c.name} colour={c} wishlist={false} />)}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default async function RangeDetailPage({ params }: { params: Promise<{ rangeId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { rangeId } = await params;

  const detail = await getRangeDetail(session.user.id, rangeId);
  if (!detail) {
    const filament = await getFilamentRangeDetail(session.user.id, rangeId);
    if (!filament) notFound();
    return <FilamentDetailView detail={filament} />;
  }
```

- [ ] **Step 6: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- all tests pass, with 5 more than after Task 10 (the 5 new query tests; the follow test is renamed, not added);
- `tsc` is clean;
- lint shows the 9 baseline errors only.

Then run the protected-paths command. Expected: no output.

- [ ] **Step 7: Commit**

```bash
git add src/data/filament-range.queries.ts src/data/filament-range.queries.test.ts \
  'src/app/(app)/ranges/page.tsx' 'src/app/(app)/ranges/[rangeId]/page.tsx' \
  'src/app/(app)/ranges/actions.ts' 'src/app/(app)/ranges/actions.test.ts'
git commit -m "$(cat <<'EOF'
feat(ranges): filament lines with colour-based progress and follow

OFD stores one product per spool size, so a filament colour is the
group (range, product name). /ranges?kind=filament shows progress in
colours owned out of colours listed, the detail page groups sizes under
each colour with per-size "Add to wishlist", and followRange accepts
FILAMENT lines. "New in ranges you follow" stays paint-only.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 12: Colour-first filament picker — one row per colour, then a size step [sonnet]

**Model:** sonnet. The query change is the delicate part: it pages over colours, not rows. The UI change is small and shared by both pickers.

Spec §5.3: "one row per OFD product (colour); if it has more than one spool size, a second step picks the size; one size selects directly."
- In OFD, one `CatalogueProduct` is one spool size. Task 11 established this: 25,535 filament products form 16,263 colours, 2,690 of those colours have more than one size, and the most is 13. So **a colour is the group (rangeId, product name)**, exactly as on `/ranges`. Every product in a group has the same material and hex in the sandbox.
- `searchCatalogueFilaments` returns one `CatalogItem` per colour:
  - the name has no size label;
  - `sizes` lists every listed spool, sorted by net weight, then diameter, then label;
  - `owned` is the sum over the sizes;
  - the colour is `DISCONTINUED` only when every size is.
- The query pages over colours:
  1. A window query reads `limit × 4` rows (`rangeId`, `name` only) in display order and keeps the first `limit` distinct colours.
  2. A second query loads every listed size of those colours, so the last colour in the window is never cut short.
  3. `total` counts colours: `groupBy(["rangeId","name"])` over the filtered `where`, or the unfiltered colour groups when there is no brand or search filter.
  4. The brand chips count colours, from one `groupBy(["brandId","rangeId","name"])`.
- Selection goes through `directSelection(item)` in a new helper:
  - a paint (no `sizes`) selects as before;
  - a colour with one size selects that size directly;
  - a colour with several sizes opens the size step.

  `itemForSize` builds the size-specific item: the variant id, the size fields, and the name `"<line> <colour> (<label>)"` cut to 128. The inventory name therefore stays what it was before this task. Every consumer (filament form, wishlist browser) still receives one linkable variant.
- Both pickers get the size step:
  - `CatalogBrowser`: the list is replaced by the sizes, with a "Back to colours" row. Brand chips are hidden while the size step is open. Typing returns to the colours.
  - `AutocompleteInput`: the dropdown switches to the sizes, with a back row. Arrow keys and Enter work on the sizes; Escape goes back. Typing returns to the colours.

**Files:**
- Create: `src/lib/catalogue/filament-sizes.ts`, `src/lib/catalogue/filament-sizes.test.ts`
- Modify: `src/types/catalog.types.ts`, `src/data/catalogue.queries.ts`, `src/data/catalogue.queries.test.ts`, `src/components/shared/catalog-browser.tsx`, `src/components/shared/autocomplete-input.tsx` (replaced whole)

**Interfaces:**
- Consumes:
  - `CatalogItem`, `CatalogItemType` (resin removed in Task 2);
  - `toAppMaterial`;
  - Task 7's "Similar" link in `catalog-browser.tsx`, which this task keeps;
  - Task 4's multi-line import in `catalogue.queries.test.ts`, which this task does not touch.
- Produces:
  - `CatalogSize` and `CatalogItem.sizes`;
  - `itemForSize(item, size)`, `needsSizeStep(item)`, `directSelection(item)`;
  - `searchCatalogueFilaments(userId, opts)`, with the same signature, now returning one item per colour.

- [ ] **Step 1: Add the size type**

In `src/types/catalog.types.ts`, replace

```ts
  /** From the bundled legacy list; cannot be linked. */
  legacy?: boolean;
}
```

with

```ts
  /** From the bundled legacy list; cannot be linked. */
  legacy?: boolean;
  /** Filament colours only: every listed spool size. The picker asks for one when there are several. */
  sizes?: CatalogSize[];
}

/** One spool size of a filament colour (one OFD product and its variant). */
export interface CatalogSize {
  variantId: string;
  label: string | null;
  /** Net filament weight in g. */
  weight?: number;
  diameter?: number;
  emptySpoolWeight?: number;
  productCode?: string;
  owned: number;
  status: "ACTIVE" | "DISCONTINUED";
}
```

- [ ] **Step 2: Write the failing helper test**

Create `src/lib/catalogue/filament-sizes.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import type { CatalogItem, CatalogSize } from "@/types/catalog.types";
import { directSelection, itemForSize, needsSizeStep } from "./filament-sizes";

const size = (variantId: string, label: string, weight: number, owned = 0): CatalogSize => ({
  variantId, label, weight, diameter: 1.75, emptySpoolWeight: 193, owned, status: "ACTIVE",
});

const colour: CatalogItem = {
  id: "v3", name: "Prusament PA11 CF Galaxy Black", brand: "Prusament", type: "filament",
  color: "Galaxy Black", colorHex: "#1A1A1A", material: "Nylon", line: "Prusament PA11 CF",
  status: "ACTIVE", owned: 2,
  sizes: [size("v3", "0.5 kg · 1.75 mm", 500), { ...size("v1", "1 kg · 1.75 mm", 1000, 2), productCode: "PRM-1" }],
};

describe("itemForSize", () => {
  it("builds the linkable item for one size, with the size in the name and no size list", () => {
    const item = itemForSize(colour, colour.sizes![1]);
    expect(item).toEqual({
      id: "v1", variantId: "v1", name: "Prusament PA11 CF Galaxy Black (1 kg · 1.75 mm)",
      brand: "Prusament", type: "filament", color: "Galaxy Black", colorHex: "#1A1A1A", material: "Nylon",
      line: "Prusament PA11 CF", weight: 1000, diameter: 1.75, emptySpoolWeight: 193, productCode: "PRM-1",
      status: "ACTIVE", owned: 2,
    });
    expect("sizes" in item).toBe(false);
  });

  it("keeps the inventory name within 128 characters and skips a missing label", () => {
    expect(itemForSize({ ...colour, name: "x".repeat(125) }, colour.sizes![0]).name).toHaveLength(128);
    expect(itemForSize(colour, { ...colour.sizes![0], label: null }).name).toBe("Prusament PA11 CF Galaxy Black");
  });
});

describe("directSelection", () => {
  it("selects paints as they are, a single size directly, and asks when there are several sizes", () => {
    const paint: CatalogItem = { id: "p1", name: "Abaddon Black", brand: "Warhammer", type: "paint", variantId: "p1" };
    expect(directSelection(paint)).toBe(paint);
    expect(needsSizeStep(paint)).toBe(false);

    const single = { ...colour, sizes: [colour.sizes![1]] };
    expect(directSelection(single)?.variantId).toBe("v1");
    expect(needsSizeStep(single)).toBe(false);

    expect(directSelection(colour)).toBeNull();
    expect(needsSizeStep(colour)).toBe(true);
  });
});
```

Run: `npx vitest run src/lib/catalogue/filament-sizes.test.ts`. Expected: FAIL (the module does not exist).

- [ ] **Step 3: Implement the helper**

Create `src/lib/catalogue/filament-sizes.ts`:

```ts
import type { CatalogItem, CatalogSize } from "@/types/catalog.types";

/** The linkable item for one spool size of a colour. Filament.name is VARCHAR(128). */
export function itemForSize(item: CatalogItem, size: CatalogSize): CatalogItem {
  const sized: CatalogItem = {
    ...item,
    id: size.variantId,
    variantId: size.variantId,
    name: (size.label ? `${item.name} (${size.label})` : item.name).slice(0, 128),
    weight: size.weight,
    diameter: size.diameter,
    emptySpoolWeight: size.emptySpoolWeight,
    productCode: size.productCode,
    owned: size.owned,
    status: size.status,
  };
  delete sized.sizes;
  return sized;
}

/** True when the picker must ask which spool size the user means. */
export function needsSizeStep(item: CatalogItem): boolean {
  return (item.sizes?.length ?? 0) > 1;
}

/** What a click selects: the item itself, its only size, or null when the size step must open. */
export function directSelection(item: CatalogItem): CatalogItem | null {
  if (!item.sizes || item.sizes.length === 0) return item;
  if (item.sizes.length === 1) return itemForSize(item, item.sizes[0]);
  return null;
}
```

Run: `npx vitest run src/lib/catalogue/filament-sizes.test.ts`. Expected: PASS (3 tests).

- [ ] **Step 4: Rewrite the filament search tests**

In `src/data/catalogue.queries.test.ts`, replace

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

with

```ts
describe("searchCatalogueFilaments", () => {
  function spool(id: string, name: string, variant: Record<string, unknown>) {
    return {
      id, name, status: "ACTIVE", material: "PA11-CF", rangeId: "r1",
      brand: { name: "Prusament" }, range: { name: "Prusament PA11 CF" },
      variants: [{ code: null, colorHex: "#1A1A1A", diameterMm: 1.75, emptySpoolWeightG: 193, status: "ACTIVE", ...variant }],
    };
  }
  const kg = spool("p1", "Galaxy Black", { id: "v1", label: "1 kg · 1.75 mm", code: "PRM-1", netWeightG: 1000 });
  const twoKg = spool("p2", "Galaxy Black", { id: "v2", label: "2 kg · 1.75 mm", netWeightG: 2000 });
  const halfKg = spool("p3", "Galaxy Black", { id: "v3", label: "0.5 kg · 1.75 mm", netWeightG: 500 });
  const jet = spool("p4", "Jet Black", { id: "v4", label: "1 kg · 1.75 mm", netWeightG: 1000 });
  const rowOf = (p: { rangeId: string; name: string }) => ({ rangeId: p.rangeId, name: p.name });

  /** `window` answers the colour-window query, `products` the size query; colour groups follow the window. */
  function mockCatalogue(window: { rangeId: string; name: string }[], products: unknown[]) {
    prismaMock.catalogueProduct.findMany.mockImplementation((args: { select: { variants?: unknown } }) =>
      Promise.resolve(args.select.variants ? products : window),
    );
    const groups = [...new Set(window.map((w) => w.name))].map((name) => ({ brandId: "b1", rangeId: "r1", name }));
    prismaMock.catalogueProduct.groupBy.mockImplementation((args: { by: string[] }) =>
      Promise.resolve(args.by.includes("brandId") ? groups : groups.map(({ rangeId, name }) => ({ rangeId, name }))),
    );
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1", name: "Prusament" }]);
    prismaMock.filament.groupBy.mockResolvedValue([]);
  }
  const filteredGroupBy = () => prismaMock.catalogueProduct.groupBy.mock.calls.find((c) => !c[0].by.includes("brandId"))?.[0];

  it("returns an empty result, not null, before the first OFD sync", async () => {
    mockCatalogue([], []);
    expect(await searchCatalogueFilaments("user-1", {})).toEqual({ items: [], brands: [], total: 0 });
    expect(prismaMock.catalogueProduct.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.catalogueProduct.findMany.mock.calls[0][0].where).toEqual({ kind: "FILAMENT", status: { not: "UNLISTED" } });
  });

  it("returns one row per colour with its sizes by weight, summed ownership and no price", async () => {
    mockCatalogue([kg, twoKg, halfKg].map(rowOf), [twoKg, kg, halfKg]);
    prismaMock.filament.groupBy.mockResolvedValue([{ catalogueVariantId: "v1", _count: { _all: 2 } }]);
    const res = await searchCatalogueFilaments("user-1", {});
    expect(res.items).toEqual([{
      id: "v3", name: "Prusament PA11 CF Galaxy Black", brand: "Prusament", type: "filament",
      color: "Galaxy Black", colorHex: "#1A1A1A", material: "Nylon", line: "Prusament PA11 CF",
      status: "ACTIVE", owned: 2,
      sizes: [
        { variantId: "v3", label: "0.5 kg · 1.75 mm", weight: 500, diameter: 1.75, emptySpoolWeight: 193, owned: 0, status: "ACTIVE" },
        { variantId: "v1", label: "1 kg · 1.75 mm", weight: 1000, diameter: 1.75, emptySpoolWeight: 193, productCode: "PRM-1", owned: 2, status: "ACTIVE" },
        { variantId: "v2", label: "2 kg · 1.75 mm", weight: 2000, diameter: 1.75, emptySpoolWeight: 193, owned: 0, status: "ACTIVE" },
      ],
    }]);
    expect(res.brands).toEqual([{ id: "b1", name: "Prusament", type: "filament", itemCount: 1 }]);
    expect(res.total).toBe(1);
    expect(prismaMock.catalogueProduct.findMany.mock.calls[1][0].where).toEqual({
      kind: "FILAMENT", status: { not: "UNLISTED" }, OR: [{ rangeId: "r1", name: "Galaxy Black" }],
    });
    expect(prismaMock.filament.groupBy.mock.calls[0][0].where).toEqual({
      userId: "user-1", archived: false, catalogueVariantId: { in: ["v2", "v1", "v3"] },
    });
  });

  it("stops at the colour limit but loads every size of the last colour", async () => {
    mockCatalogue([kg, twoKg, jet].map(rowOf), [kg, twoKg]);
    const res = await searchCatalogueFilaments("user-1", { limit: 1 });
    const windowArgs = prismaMock.catalogueProduct.findMany.mock.calls[0][0];
    expect(windowArgs.take).toBe(4);
    expect(windowArgs.select).toEqual({ rangeId: true, name: true });
    expect(prismaMock.catalogueProduct.findMany.mock.calls[1][0].where.OR).toEqual([{ rangeId: "r1", name: "Galaxy Black" }]);
    expect(res.items.map((i) => i.sizes?.map((s) => s.variantId))).toEqual([["v1", "v2"]]);
    expect(res.total).toBe(2);
    expect(filteredGroupBy()).toBeUndefined();
  });

  it("counts filtered colours, and marks a colour discontinued only when every size is", async () => {
    mockCatalogue([kg, twoKg, jet].map(rowOf), [{ ...kg, status: "DISCONTINUED" }, twoKg, { ...jet, status: "DISCONTINUED" }]);
    prismaMock.catalogueProduct.groupBy.mockImplementation((args: { by: string[] }) =>
      Promise.resolve(args.by.includes("brandId")
        ? ["A", "B", "C", "D", "E"].map((name) => ({ brandId: "b1", rangeId: "r1", name }))
        : [{ rangeId: "r1", name: "Galaxy Black" }, { rangeId: "r1", name: "Jet Black" }]),
    );
    const res = await searchCatalogueFilaments("user-1", { brand: "prusament" });
    expect(res.items.map((i) => [i.color, i.status])).toEqual([["Galaxy Black", "ACTIVE"], ["Jet Black", "DISCONTINUED"]]);
    expect(res.items[0].sizes?.map((s) => s.status)).toEqual(["DISCONTINUED", "ACTIVE"]);
    expect(res.total).toBe(2);
    expect(res.brands[0].itemCount).toBe(5);
    expect(filteredGroupBy()?.where).toEqual(prismaMock.catalogueProduct.findMany.mock.calls[0][0].where);
    expect(filteredGroupBy()?.where.brand).toEqual({ name: { equals: "prusament", mode: "insensitive" } });
  });

  it("requires every search word (2+ chars, max 5) to match a name, material, brand, range or listed code/GTIN", async () => {
    mockCatalogue([], []);
    await searchCatalogueFilaments("user-1", { search: "prusament  galaxy x" });
    const where = prismaMock.catalogueProduct.findMany.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(2);
    expect(where.AND[1].OR).toContainEqual({ name: { contains: "galaxy", mode: "insensitive" } });
    expect(where.AND[1].OR).toContainEqual({
      variants: { some: { status: { not: "UNLISTED" }, OR: [{ code: { contains: "galaxy", mode: "insensitive" } }, { gtin: "galaxy" }] } },
    });
    expect(filteredGroupBy()).toEqual({ by: ["rangeId", "name"], where });
  });
});
```

Run: `npx vitest run src/data/catalogue.queries.test.ts`. Expected: FAIL. The new filament tests fail: the old query returns one row per spool and calls `count`.

- [ ] **Step 5: Implement colour paging**

In `src/data/catalogue.queries.ts`, replace

```ts
import type { CatalogBrand, CatalogItem } from "@/types/catalog.types";
```

with

```ts
import type { CatalogBrand, CatalogItem, CatalogSize } from "@/types/catalog.types";
```

and in the same file replace

```ts
/** Per-brand item counts for one catalogue kind, used for the browser's brand filter chips. */
async function catalogueBrandSummary(kind: "PAINT" | "FILAMENT", type: "paint" | "filament"): Promise<CatalogBrand[]> {
  const brandCounts = await prisma.catalogueProduct.groupBy({
    by: ["brandId"],
    where: { kind, status: { not: "UNLISTED" } },
    _count: { _all: true },
  });

  const brandRows = await prisma.catalogueBrand.findMany({
    where: { id: { in: brandCounts.map((b) => b.brandId) } },
    select: { id: true, name: true },
  });
  const brandName = new Map(brandRows.map((b) => [b.id, b.name]));
  return brandCounts
    .map((b) => ({ id: b.brandId, name: brandName.get(b.brandId) ?? "?", type, itemCount: b._count._all }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
```

with

```ts
/** Brand filter chips from per-brand item counts. */
async function brandChips(counts: Map<string, number>, type: "paint" | "filament"): Promise<CatalogBrand[]> {
  if (counts.size === 0) return [];
  const brandRows = await prisma.catalogueBrand.findMany({
    where: { id: { in: [...counts.keys()] } },
    select: { id: true, name: true },
  });
  const brandName = new Map(brandRows.map((b) => [b.id, b.name]));
  return [...counts]
    .map(([id, itemCount]) => ({ id, name: brandName.get(id) ?? "?", type, itemCount }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Per-brand product counts for one catalogue kind, used for the browser's brand filter chips. */
async function catalogueBrandSummary(kind: "PAINT" | "FILAMENT", type: "paint" | "filament"): Promise<CatalogBrand[]> {
  const brandCounts = await prisma.catalogueProduct.groupBy({
    by: ["brandId"],
    where: { kind, status: { not: "UNLISTED" } },
    _count: { _all: true },
  });
  return brandChips(new Map(brandCounts.map((b) => [b.brandId, b._count._all])), type);
}
```

and in the same file replace

```ts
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

  const [products, brands, total] = await Promise.all([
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
    catalogueBrandSummary("FILAMENT", "filament"),
    prisma.catalogueProduct.count({ where }),
  ]);

  const variantIds = products.map((p) => p.variants[0]?.id).filter((id): id is string => !!id);
  const ownedBy = await ownedCounts(prisma.filament, userId, variantIds);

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

with

```ts
/** A filament colour: OFD lists every spool size as its own product, so a colour is (line, product name). */
const colourKey = (rangeId: string | null, name: string) => JSON.stringify([rangeId, name]);

function bySpoolSize(a: CatalogSize, b: CatalogSize): number {
  return (
    (a.weight ?? Infinity) - (b.weight ?? Infinity) ||
    (a.diameter ?? Infinity) - (b.diameter ?? Infinity) ||
    (a.label ?? "").localeCompare(b.label ?? "")
  );
}

/**
 * Filament browser, colour first: one item per colour, with every listed spool size in `sizes`.
 * Pages over colours: a narrow window query picks the first `limit` colours in display order,
 * then a second query loads all of their sizes. `total` and the brand chips count colours.
 */
export async function searchCatalogueFilaments(
  userId: string,
  opts: { brand?: string; search?: string; limit?: number },
): Promise<{ items: CatalogItem[]; brands: CatalogBrand[]; total: number }> {
  const base: Prisma.CatalogueProductWhereInput = { kind: "FILAMENT", status: { not: "UNLISTED" } };
  const where: Prisma.CatalogueProductWhereInput = { ...base };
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
  const limit = opts.limit ?? 200;
  const orderBy: Prisma.CatalogueProductOrderByWithRelationInput[] = [
    { brand: { name: "asc" } }, { range: { name: "asc" } }, { name: "asc" }, { id: "asc" },
  ];

  // Most colours have one to three sizes, so four rows per colour nearly always fills the window.
  // When it does not, fewer colours are shown and the count label still reports the true total.
  const [window, colours, filteredColours] = await Promise.all([
    prisma.catalogueProduct.findMany({ where, orderBy, take: limit * 4, select: { rangeId: true, name: true } }),
    prisma.catalogueProduct.groupBy({ by: ["brandId", "rangeId", "name"], where: base }),
    opts.brand || words.length ? prisma.catalogueProduct.groupBy({ by: ["rangeId", "name"], where }) : null,
  ]);

  const brandCounts = new Map<string, number>();
  for (const c of colours) brandCounts.set(c.brandId, (brandCounts.get(c.brandId) ?? 0) + 1);
  const brands = await brandChips(brandCounts, "filament");
  const total = (filteredColours ?? colours).length;

  const picked: { rangeId: string | null; name: string }[] = [];
  const seen = new Set<string>();
  for (const row of window) {
    const key = colourKey(row.rangeId, row.name);
    if (seen.has(key)) continue;
    if (picked.length === limit) break;
    seen.add(key);
    picked.push(row);
  }
  if (picked.length === 0) return { items: [], brands, total };

  const products = await prisma.catalogueProduct.findMany({
    where: { ...base, OR: picked.map((c) => ({ rangeId: c.rangeId, name: c.name })) },
    orderBy,
    select: {
      name: true, status: true, material: true, rangeId: true,
      brand: { select: { name: true } },
      range: { select: { name: true } },
      variants: {
        where: { status: { not: "UNLISTED" } },
        orderBy: { id: "asc" },
        select: { id: true, label: true, code: true, colorHex: true, netWeightG: true, diameterMm: true, emptySpoolWeightG: true, status: true },
      },
    },
  });
  const ownedBy = await ownedCounts(prisma.filament, userId, products.flatMap((p) => p.variants.map((v) => v.id)));

  const byColour = new Map<string, typeof products>();
  for (const p of products) {
    const key = colourKey(p.rangeId, p.name);
    byColour.set(key, [...(byColour.get(key) ?? []), p]);
  }

  // Inventory widths: Filament.brand VARCHAR(64), color VARCHAR(64); itemForSize cuts the name to 128.
  const items = picked.flatMap((c): CatalogItem[] => {
    const members = byColour.get(colourKey(c.rangeId, c.name)) ?? [];
    const sizes = members
      .flatMap((p) => p.variants.map((v): CatalogSize => ({
        variantId: v.id,
        label: v.label,
        weight: v.netWeightG ?? undefined,
        diameter: v.diameterMm ?? undefined,
        emptySpoolWeight: v.emptySpoolWeightG ?? undefined,
        productCode: v.code ?? undefined,
        owned: ownedBy.get(v.id) ?? 0,
        status: p.status === "DISCONTINUED" || v.status === "DISCONTINUED" ? "DISCONTINUED" : "ACTIVE",
      })))
      .sort(bySpoolSize);
    const first = members[0];
    if (!first || sizes.length === 0) return [];
    return [{
      id: sizes[0].variantId,
      name: first.range ? `${first.range.name} ${first.name}` : first.name,
      brand: first.brand.name.slice(0, 64),
      type: "filament",
      color: first.name.slice(0, 64),
      colorHex: members.flatMap((m) => m.variants).find((v) => v.colorHex)?.colorHex ?? undefined,
      material: toAppMaterial(first.material),
      line: first.range?.name,
      status: sizes.every((s) => s.status === "DISCONTINUED") ? "DISCONTINUED" : "ACTIVE",
      owned: sizes.reduce((n, s) => n + s.owned, 0),
      sizes,
    }];
  });

  return { items, brands, total };
}
```

Run: `npx vitest run src/data/catalogue.queries.test.ts`. Expected: PASS. The paint browser tests still pass; `catalogueBrandSummary` makes the same two calls as before.

- [ ] **Step 6: Add the size step to the catalogue browser**

In `src/components/shared/catalog-browser.tsx`, replace

```tsx
import { Loader2 } from "lucide-react";
```

with

```tsx
import { ArrowLeft, Loader2 } from "lucide-react";
```

and in the same file replace

```tsx
import { catalogCountLabel, CATALOG_DISPLAY_LIMIT } from "@/lib/catalogue/count-label";
```

with

```tsx
import { catalogCountLabel, CATALOG_DISPLAY_LIMIT } from "@/lib/catalogue/count-label";
import { directSelection, itemForSize, needsSizeStep } from "@/lib/catalogue/filament-sizes";
```

and in the same file replace

```tsx
  const [hasFetched, setHasFetched] = useState(false);
```

with

```tsx
  const [hasFetched, setHasFetched] = useState(false);
  /** The filament colour whose spool size is being picked, or null for the colour list. */
  const [sizeFor, setSizeFor] = useState<CatalogItem | null>(null);
```

and in the same file replace

```tsx
      setActiveBrand(null);
      setSearch("");
```

with

```tsx
      setActiveBrand(null);
      setSearch("");
      setSizeFor(null);
```

and in the same file replace

```tsx
  function handleSelect(item: CatalogItem) {
    onSelect(item);
    onOpenChange(false);
  }
```

with

```tsx
  function handleSelect(item: CatalogItem) {
    const selected = directSelection(item);
    if (!selected) {
      setSizeFor(item);
      return;
    }
    onSelect(selected);
    onOpenChange(false);
  }
```

and in the same file replace

```tsx
    return null;
  }

  return (
```

with

```tsx
    return null;
  }

  /** cmdk filters rows by this text, so a size row reuses its colour's text to stay visible. */
  function searchValue(item: CatalogItem): string {
    return `${item.name} ${item.brand} ${item.color ?? ""} ${getSubLabel(item) ?? ""} ${item.id}`;
  }

  const rows = sizeFor
    ? (sizeFor.sizes ?? []).map((size) => itemForSize(sizeFor, size))
    : items.slice(0, CATALOG_DISPLAY_LIMIT);

  return (
```

and in the same file replace

```tsx
        onValueChange={setSearch}
```

with

```tsx
        onValueChange={(value) => {
          setSearch(value);
          setSizeFor(null);
        }}
```

and in the same file replace

```tsx
      {brands.length > 1 && (
```

with

```tsx
      {!sizeFor && brands.length > 1 && (
```

and in the same file replace

```tsx
        {!loading && items.length === 0 && (
          <CommandEmpty>No products found.</CommandEmpty>
        )}

        {!loading && items.length > 0 && (
          <CommandGroup heading={catalogCountLabel(Math.min(items.length, CATALOG_DISPLAY_LIMIT), total)}>
            {items.slice(0, CATALOG_DISPLAY_LIMIT).map((item) => {
              const sub = getSubLabel(item);
              return (
                <CommandItem
                  key={item.id}
                  value={`${item.name} ${item.brand} ${item.color ?? ""} ${sub ?? ""}`}
```

with

```tsx
        {!loading && rows.length === 0 && (
          <CommandEmpty>No products found.</CommandEmpty>
        )}

        {!loading && sizeFor && (
          <CommandGroup heading="Pick a spool size">
            <CommandItem
              value={`${searchValue(sizeFor)} back`}
              onSelect={() => setSizeFor(null)}
              className="flex items-center gap-2 text-xs text-muted-foreground"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to colours
            </CommandItem>
          </CommandGroup>
        )}

        {!loading && rows.length > 0 && (
          <CommandGroup
            heading={sizeFor ? `${sizeFor.brand} — ${sizeFor.name}` : catalogCountLabel(Math.min(items.length, CATALOG_DISPLAY_LIMIT), total)}
          >
            {rows.map((item) => {
              const sub = getSubLabel(item);
              return (
                <CommandItem
                  key={item.id}
                  value={sizeFor ? `${searchValue(sizeFor)} ${item.id}` : searchValue(item)}
```

and in the same file replace

```tsx
                  {item.owned != null && item.owned > 0 && (
                    <Badge className="shrink-0 text-xs">Owned{item.owned > 1 ? ` ×${item.owned}` : ""}</Badge>
                  )}
```

with

```tsx
                  {needsSizeStep(item) && (
                    <Badge variant="outline" className="shrink-0 text-xs">{item.sizes?.length} sizes</Badge>
                  )}

                  {item.owned != null && item.owned > 0 && (
                    <Badge className="shrink-0 text-xs">Owned{item.owned > 1 ? ` ×${item.owned}` : ""}</Badge>
                  )}
```

- [ ] **Step 7: Add the size step to the autocomplete**

Replace the whole of `src/components/shared/autocomplete-input.tsx` with:

```tsx
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { directSelection, itemForSize, needsSizeStep } from "@/lib/catalogue/filament-sizes";
import type { CatalogItem, CatalogItemType } from "@/types/catalog.types";

const API_PATHS: Record<CatalogItemType, string> = {
  filament: "/api/catalog/filaments",
  paint: "/api/catalog/paints",
};

interface AutocompleteInputProps {
  /** Which catalog to search */
  type: CatalogItemType;
  /** Called when a suggestion is selected — use this to auto-fill the form */
  onSelectItem: (item: CatalogItem) => void;
  /** The current text value of the input */
  value: string;
  /** Standard onChange for the text input */
  onChange: (value: string) => void;
  /** Input placeholder */
  placeholder?: string;
  /** Additional className for the input */
  className?: string;
}

/**
 * A text input with catalog autocomplete suggestions.
 * When the user types ≥ 2 chars, it searches the catalog API and shows
 * a dropdown of matching products. Selecting one calls onSelectItem
 * to auto-fill the entire form. A filament colour with several spool
 * sizes first switches the dropdown to its sizes.
 */
export function AutocompleteInput({
  type,
  onSelectItem,
  value,
  onChange,
  placeholder,
  className,
}: AutocompleteInputProps) {
  const [suggestions, setSuggestions] = useState<CatalogItem[]>([]);
  const [sizeFor, setSizeFor] = useState<CatalogItem | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const suppressRef = useRef(false);

  const options = sizeFor ? (sizeFor.sizes ?? []).map((size) => itemForSize(sizeFor, size)) : suggestions;

  // Fetch suggestions when value changes (debounced)
  const fetchSuggestions = useCallback(
    async (query: string) => {
      setSizeFor(null);
      if (query.length < 2) {
        setSuggestions([]);
        setIsOpen(false);
        return;
      }

      try {
        const params = new URLSearchParams({ search: query });
        const resp = await fetch(`${API_PATHS[type]}?${params.toString()}`);
        if (!resp.ok) return;

        const data = await resp.json();
        const items: CatalogItem[] = (data.items ?? []).slice(0, 8);
        setSuggestions(items);
        setIsOpen(items.length > 0);
        setActiveIndex(-1);
      } catch {
        setSuggestions([]);
        setIsOpen(false);
      }
    },
    [type],
  );

  useEffect(() => {
    // Don't fetch right after selecting an item
    if (suppressRef.current) {
      suppressRef.current = false;
      return;
    }

    const timeout = setTimeout(() => {
      fetchSuggestions(value);
    }, 300);
    return () => clearTimeout(timeout);
  }, [value, fetchSuggestions]);

  // Close on click outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function backToColours() {
    setSizeFor(null);
    setActiveIndex(-1);
  }

  function handleSelect(item: CatalogItem) {
    const selected = directSelection(item);
    if (!selected) {
      setSizeFor(item);
      setActiveIndex(-1);
      return;
    }
    suppressRef.current = true;
    onSelectItem(selected);
    setIsOpen(false);
    setSuggestions([]);
    setSizeFor(null);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!isOpen || options.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % options.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      handleSelect(options[activeIndex]);
    } else if (e.key === "Escape") {
      if (sizeFor) backToColours();
      else setIsOpen(false);
    }
  }

  function getSubLabel(item: CatalogItem): string | null {
    if (item.type === "filament" && item.material) return item.material;
    if (item.type === "paint" && item.line) return item.line;
    return null;
  }

  return (
    <div ref={containerRef} className="relative">
      <Input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onFocus={() => {
          if (options.length > 0) setIsOpen(true);
        }}
        placeholder={placeholder}
        className={className}
        autoComplete="off"
      />

      {isOpen && options.length > 0 && (
        <div className="absolute top-full left-0 z-50 mt-1 w-full rounded-md border bg-popover shadow-md">
          {sizeFor && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-b px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent"
              onMouseDown={(e) => {
                e.preventDefault();
                backToColours();
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{sizeFor.name}: pick a spool size</span>
            </button>
          )}
          <div className="max-h-[240px] overflow-y-auto py-1">
            {options.map((item, idx) => {
              const sub = getSubLabel(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent",
                    idx === activeIndex && "bg-accent",
                  )}
                  onMouseDown={(e) => {
                    e.preventDefault(); // Prevent blur before click
                    handleSelect(item);
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                >
                  {item.colorHex ? (
                    <ColorSwatch hex={item.colorHex} size="sm" className="shrink-0" />
                  ) : (
                    <div className="h-4 w-4 shrink-0 rounded-sm border border-dashed border-border" />
                  )}

                  <span className="min-w-0 flex-1 truncate">{item.name}</span>

                  {needsSizeStep(item) && (
                    <Badge variant="outline" className="shrink-0 text-[10px] px-1 py-0">
                      {item.sizes?.length} sizes
                    </Badge>
                  )}

                  {sub && (
                    <Badge variant="secondary" className="shrink-0 text-[10px] px-1 py-0">
                      {sub}
                    </Badge>
                  )}

                  {item.price != null && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      ${item.price.toFixed(2)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="border-t px-3 py-1 text-[10px] text-muted-foreground">
            {sizeFor ? "Select a size to auto-fill form" : "Select to auto-fill form"}
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 8: Run the checks**

```bash
npm test
npx tsc --noEmit
npm run lint
```

Expected:
- all tests pass, with 5 more than after Task 11 (3 helper tests; the filament search block grows from 3 to 5 tests);
- `tsc` is clean;
- lint shows the 9 baseline errors only.

Then run the protected-paths command. Expected: no output.

Check the picker by hand later, in Task 15:
- a colour with several sizes shows "N sizes" and opens the size step;
- a single-size colour fills the form directly;
- the filament name keeps the size label, e.g. "… (1 kg · 1.75 mm)".

- [ ] **Step 9: Commit**

```bash
git add src/lib/catalogue/filament-sizes.ts src/lib/catalogue/filament-sizes.test.ts src/types/catalog.types.ts \
  src/data/catalogue.queries.ts src/data/catalogue.queries.test.ts \
  src/components/shared/catalog-browser.tsx src/components/shared/autocomplete-input.tsx
git commit -m "$(cat <<'EOF'
feat(filaments): colour-first catalogue picker with a size step

The filament browser and autocomplete list one row per colour, the
group (line, product name), since OFD stores one product per spool
size. A colour with one size selects directly; several sizes open a
second step. Paging, the total and the brand chips count colours; every
consumer still receives one linkable variant.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 13: Housekeeping — lock tests, missing tests, duplicate tests, lint [haiku]

**Model:** haiku. Every edit is mechanical and fully specified.

This task covers spec §5.4.
- **Apply lock.** Task 6 already exported `withApplyLock` and moved the `now` stamp inside the lock. This task:
  - makes the poll interval, the wait limit and the sleep injectable;
  - tests the wait, timeout and reject paths;
  - adds a regression test that `now` is taken after the lock is acquired.
- **Missing tests.**
  - The product-UNLISTED branch of `resolveCatalogueVariantId`.
  - The 64-character `line` slice in `searchCataloguePaints`. `Paint.line` is VARCHAR(64); the wishlist prefill already has its own test.
- **Duplicate tests in `paints/link/actions.test.ts`.**
  - `"refuses to link an UNLISTED variant"` and `"refuses to link a variant whose product is UNLISTED"` make identical assertions.
  - `"only resolves variants belonging to a PAINT product"` is a subset of them.

  The three become one test.
- **Paintdex fetch reuses `worker/src/catalogue/http.ts`.** This is already done in commit `c873cff` ("dedupe bounded JSON reader"). There is nothing to change; Task 14 records it.
- **Lint.** The baseline has 9 errors:
  - 2 are outside protected paths, both `react-hooks/set-state-in-effect` in `src/components/layout/notification-bell.tsx` (lines 57 and 64). They are fixed here.
  - 7 are inside protected paths and are left untouched. Task 14 lists them in DECISIONS:
    - `src/app/(app)/stls/_components/package-files-drawer.tsx:168` set-state-in-effect
    - `src/app/(app)/stls/_components/stl-table.tsx:416` refs during render
    - `src/app/(app)/stls/_components/upload-dialog.tsx:42` set-state-in-effect
    - `src/app/(app)/telegram/_components/account-links-drawer.tsx:81` set-state-in-effect
    - `src/app/(app)/telegram/_components/channel-picker-dialog.tsx:56` set-state-in-effect
    - `src/app/(app)/telegram/_components/join-channel-dialog.tsx:40` set-state-in-effect
    - `src/app/(app)/telegram/_components/topics-drawer.tsx:62` set-state-in-effect

**Files:**
- Modify: `worker/src/catalogue/run.ts`, `worker/src/catalogue/run.test.ts`, `src/data/catalogue.queries.test.ts`, `src/app/(app)/paints/link/actions.test.ts`, `src/components/layout/notification-bell.tsx`

**Interfaces:**
- Consumes: Task 6's exported `withApplyLock(fn)` and its `beforeEach`, which resets `releaseLock` and `fillVariantColours`.
- Produces: `withApplyLock(fn, opts?: ApplyLockOptions)` and `ApplyLockOptions { pollMs?, maxWaitMs?, sleep? }`. Existing callers are unchanged.

- [ ] **Step 1: Write the failing lock tests**

In `worker/src/catalogue/run.test.ts`, replace

```ts
const { db, tryAcquireLock, releaseLock, fillVariantColours } = vi.hoisted(() => ({
  fillVariantColours: vi.fn(),
```

with

```ts
const { db, tryAcquireLock, releaseLock, fillVariantColours, applyPaintImport } = vi.hoisted(() => ({
  fillVariantColours: vi.fn(),
  applyPaintImport: vi.fn(),
```

and in the same file replace

```ts
vi.mock("./colour-fill.js", () => ({ fillVariantColours }));
```

with

```ts
vi.mock("./colour-fill.js", () => ({ fillVariantColours }));
// Only the now-stamp test runs the transaction callback; every other test resolves $transaction directly.
vi.mock("./apply.js", () => ({ applyPaintImport }));
```

and in the same file replace

```ts
import { runPaintdexSync, runOfdSync, markStaleCatalogueRunsFailed } from "./run.js";
```

with

```ts
import { runPaintdexSync, runOfdSync, markStaleCatalogueRunsFailed, withApplyLock } from "./run.js";
```

Append to `worker/src/catalogue/run.test.ts`:

```ts
describe("withApplyLock", () => {
  it("polls until the lock is free, runs fn once, then releases it", async () => {
    tryAcquireLock.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const sleep = vi.fn(async () => {});
    const fn = vi.fn(async () => "done");
    expect(await withApplyLock(fn, { pollMs: 5, sleep })).toBe("done");
    expect(tryAcquireLock.mock.calls).toEqual([["catalogue:apply"], ["catalogue:apply"], ["catalogue:apply"]]);
    expect(sleep.mock.calls).toEqual([[5], [5]]);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledWith("catalogue:apply");
  });

  it("times out without running fn or releasing a lock it never held", async () => {
    tryAcquireLock.mockResolvedValue(false);
    const fn = vi.fn(async () => "never");
    await expect(withApplyLock(fn, { maxWaitMs: 0, sleep: async () => {} })).rejects.toThrow(
      "Timed out waiting for the catalogue:apply lock",
    );
    expect(fn).not.toHaveBeenCalled();
    expect(releaseLock).not.toHaveBeenCalled();
  });

  it("releases the lock when fn rejects, and passes the error on", async () => {
    tryAcquireLock.mockResolvedValue(true);
    await expect(withApplyLock(async () => { throw new Error("tx failed"); })).rejects.toThrow("tx failed");
    expect(releaseLock).toHaveBeenCalledWith("catalogue:apply");
  });

  it("returns fn's result even when releasing the lock fails", async () => {
    tryAcquireLock.mockResolvedValue(true);
    releaseLock.mockRejectedValueOnce(new Error("connection already released"));
    expect(await withApplyLock(async () => 42)).toBe(42);
  });

  it("stamps the apply time after the apply lock is acquired, not before waiting for it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-11T10:00:00Z"));
      tryAcquireLock.mockImplementation(async (key: string) => {
        // Simulates a five-minute wait for the shared lock.
        if (key === "catalogue:apply") vi.setSystemTime(new Date("2026-12-11T10:05:00Z"));
        return true;
      });
      db.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn({}));
      applyPaintImport.mockResolvedValue({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
      const res = await runPaintdexSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => snapshot });
      expect(res.status).toBe("SUCCEEDED");
      expect(applyPaintImport.mock.calls[0][1].now).toEqual(new Date("2026-12-11T10:05:00Z"));
    } finally {
      vi.useRealTimers();
      tryAcquireLock.mockReset();
      db.$transaction.mockReset();
    }
  });
});
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/run.test.ts`. Expected: FAIL. `withApplyLock` still ignores its options. The first test fails after about 4 seconds of real 2-second sleeps, because the injected `sleep` is never called. The timeout test hits vitest's 5-second test timeout, because the real deadline is 20 minutes. The now-stamp test already passes, since Task 6 moved the stamp.

- [ ] **Step 2: Make the lock options injectable**

In `worker/src/catalogue/run.ts`, replace

```ts
/** Waits for the shared apply lock, runs `fn`, then always releases it. */
export async function withApplyLock<T>(fn: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + APPLY_LOCK_MAX_WAIT_MS;
  while (!(await tryAcquireLock(APPLY_LOCK_KEY))) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for the ${APPLY_LOCK_KEY} lock`);
    await sleep(APPLY_LOCK_POLL_MS);
  }
```

with

```ts
export interface ApplyLockOptions {
  /** Delay between attempts (default 2 s). */
  pollMs?: number;
  /** Give up after this long (default 20 min). */
  maxWaitMs?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

/** Waits for the shared apply lock, runs `fn`, then always releases it. */
export async function withApplyLock<T>(fn: () => Promise<T>, opts: ApplyLockOptions = {}): Promise<T> {
  const pollMs = opts.pollMs ?? APPLY_LOCK_POLL_MS;
  const wait = opts.sleep ?? sleep;
  const deadline = Date.now() + (opts.maxWaitMs ?? APPLY_LOCK_MAX_WAIT_MS);
  while (!(await tryAcquireLock(APPLY_LOCK_KEY))) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for the ${APPLY_LOCK_KEY} lock`);
    await wait(pollMs);
  }
```

Run: `cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run src/catalogue/run.test.ts`. Expected: PASS.

- [ ] **Step 3: Add the two missing app tests**

In `src/data/catalogue.queries.test.ts`, replace

```ts
    expect(await resolveCatalogueVariantId("v2", "PAINT", "v1")).toEqual({ ok: false });
  });
});
```

with

```ts
    expect(await resolveCatalogueVariantId("v2", "PAINT", "v1")).toEqual({ ok: false });
  });
  it("refuses a variant whose product has gone UNLISTED, unless it is the unchanged link", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1", status: "ACTIVE", product: { status: "UNLISTED" } });
    expect(await resolveCatalogueVariantId("v1")).toEqual({ ok: false });
    expect(await resolveCatalogueVariantId("v1", "PAINT", "v2")).toEqual({ ok: false });
    expect(await resolveCatalogueVariantId("v1", "PAINT", "v1")).toEqual({ ok: true, id: "v1" });
  });
});
```

and in the same file replace

```ts
    expect(prismaMock.catalogueProduct.count.mock.calls[1][0].where).toEqual(
      prismaMock.catalogueProduct.findMany.mock.calls[0][0].where,
    );
  });
});
```

with

```ts
    expect(prismaMock.catalogueProduct.count.mock.calls[1][0].where).toEqual(
      prismaMock.catalogueProduct.findMany.mock.calls[0][0].where,
    );
  });

  it("cuts the catalogue line to 64 characters, the Paint.line column width", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValue(1);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      {
        id: "p1", name: "Abaddon Black", status: "ACTIVE", paintType: "opaque", metallic: false,
        brand: { name: "Warhammer" }, range: { name: "x".repeat(100) },
        variants: [{ id: "v1", code: null, colorHex: "#231F20", volumeMl: null }],
      },
    ]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);
    prismaMock.paint.groupBy.mockResolvedValue([]);
    const res = await searchCataloguePaints("user-1", {});
    expect(res!.items[0].line).toBe("x".repeat(64));
  });
});
```

Run: `npx vitest run src/data/catalogue.queries.test.ts`. Expected: PASS. Both branches already exist, so these tests guard against regressions.

- [ ] **Step 4: Merge the duplicate link tests**

In `src/app/(app)/paints/link/actions.test.ts`, replace

```ts
  it("refuses to link an UNLISTED variant", async () => {
```

with

```ts
  it("refuses UNLISTED variants and variants of UNLISTED or non-PAINT products", async () => {
```

and in the same file delete the lines

```ts
  it("only resolves variants belonging to a PAINT product", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    prismaMock.paint.updateMany.mockResolvedValue({ count: 1 });
    await linkPaintToVariant("paint-1", "v1");
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toMatchObject({
      id: "v1",
      product: { kind: "PAINT" },
    });
  });

```

and in the same file delete the lines

```ts
  it("refuses to link a variant whose product is UNLISTED", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await linkPaintToVariant("paint-1", "v1")).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toMatchObject({
      id: "v1",
      status: { not: "UNLISTED" },
      product: { kind: "PAINT", status: { not: "UNLISTED" } },
    });
  });

```

Run: `npx vitest run 'src/app/(app)/paints/link/actions.test.ts'`. Expected: PASS (9 tests, down from 11).

- [ ] **Step 5: Fix the notification bell lint errors**

In `src/components/layout/notification-bell.tsx`, replace

```tsx
  // Poll every 30 seconds + on mount
  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 30_000);
    return () => clearInterval(interval);
  }, [fetchNotifications]);

  // Refresh when popover opens
  useEffect(() => {
    if (open) fetchNotifications();
  }, [open, fetchNotifications]);
```

with

```tsx
  // Poll every 30 seconds + on mount. The first fetch runs from a zero-delay timer, so the
  // effect never sets state synchronously (react-hooks/set-state-in-effect).
  useEffect(() => {
    const first = setTimeout(fetchNotifications, 0);
    const interval = setInterval(fetchNotifications, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [fetchNotifications]);

  // Refresh when the popover opens: from the event, not from an effect.
  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) fetchNotifications();
  }
```

and in the same file replace

```tsx
    <Popover open={open} onOpenChange={setOpen}>
```

with

```tsx
    <Popover open={open} onOpenChange={handleOpenChange}>
```

- [ ] **Step 6: Run the checks**

```bash
npm test
(cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run)
npx tsc --noEmit
(cd worker && npx tsc --noEmit)
npm run lint
```

Expected:
- the app test count is unchanged from Task 12: 2 tests added, 2 duplicates removed;
- the worker has 5 more tests than after Task 6;
- both `tsc` runs are clean;
- lint shows **7 errors**, all in `src/app/(app)/stls/**` and `src/app/(app)/telegram/**` (the list above), and none in `notification-bell.tsx`.

Then run the protected-paths command. Expected: no output.

- [ ] **Step 7: Commit**

```bash
git add worker/src/catalogue/run.ts worker/src/catalogue/run.test.ts src/data/catalogue.queries.test.ts \
  'src/app/(app)/paints/link/actions.test.ts' src/components/layout/notification-bell.tsx
git commit -m "$(cat <<'EOF'
chore: apply-lock tests, missing catalogue tests, bell lint fix

withApplyLock takes injectable poll/wait/sleep options; tests cover the
wait, timeout, reject and release-failure paths and pin the apply time
to after the lock is acquired. Adds tests for the product-UNLISTED
branch of resolveCatalogueVariantId and the 64-character line slice,
merges three overlapping paints/link tests, and fixes the two
set-state-in-effect errors in the notification bell. The 7 remaining
lint errors are in protected stls/telegram paths.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 14: Docs — CLAUDE.md, DECISIONS and the migration runbook [haiku]

**Model:** haiku. Every edit is given in full.

This task covers the documentation parts of spec §2 (D3 and `CLAUDE.md`) and §6 (the runbook gains the new migration names and a `UsageLog` count check). It also records two housekeeping facts from Task 13:
- the Paintdex fetch already reuses `worker/src/catalogue/http.ts` (commit `c873cff`);
- the 7 lint errors that stay, because they are in protected paths.

**Files:**
- Modify: `CLAUDE.md`, `docs/catalogue/DECISIONS.md`, `docs/catalogue/MIGRATION-RUNBOOK.md`

**Interfaces:**
- Consumes: the migration names from Tasks 2, 3, 4, 6, 9 and 10; `cli.ts --fill-colours` from Task 6; the lint list from Task 13.
- Produces: nothing in code.

- [ ] **Step 1: Update `CLAUDE.md`**

In `CLAUDE.md`, delete the line

```markdown
- `app/share/[token]` — Public, read-only, `noindex` showcase reached by a secret share link (allowed through the auth middleware; no mutations)
```

and in the same file replace

```markdown
- **Wishlist, showcase, share links** — Wishlist/showcase reads select explicit columns and never return cost, purchase date, notes, vendor, location or (to the owner) who reserved a gift. Mutations are keyed on the session user (`updateMany`/`deleteMany where {id, userId}`). Share tokens are stored only as SHA-256 hashes; revoke clears, regenerate rotates. Gift reservations need a logged-in user.
```

with

```markdown
- **Wishlist and showcase** — Wishlist/showcase reads select explicit columns and never return cost, purchase date, notes, vendor, location or (to the owner) who reserved a gift. Mutations are keyed on the session user (`updateMany`/`deleteMany where {id, userId}`). The showcase is in-app only: there is no public share link (D3), and gift reservations need a logged-in user.
- **Resin is manual entry** — no resin catalogue or storefront fetch. `Resin.unit` (`ML` | `G`) labels `bottleSize`/`usedML` (the column names are historical). There is no ml↔g conversion anywhere; resin usage logs record the resin's own unit (`src/lib/resin/resin.ts`).
- **Usage logging** — each usage dialog sends one `crypto.randomUUID()` per open. `UsageLog` is unique on `(userId, idempotencyKey)`, and a repeat key returns success without a second deduction. Item relations use `onDelete: SetNull`, and `itemName` keeps the name, so deleting an item keeps its history ("(deleted)"). `src/lib/usage/schema-guard.test.ts` pins the foreign keys.
- **Colour** — `src/lib/colour/` (OKLab, family/band, specialty class, matching) is the app copy. `worker/src/catalogue/colour.ts` is the worker copy, and both are pinned to the same golden vectors. Catalogue variant colours are stored by the worker on `product_variants`. Owned paints are classified when a page loads. Matching never crosses a specialty class and never matches `NONE` or a paint without a hex. Suggestions offer only "Add to wishlist"; nothing is added automatically.
```

and in the same file replace

```markdown
Two sources, each synced daily and on `pg_notify('catalogue_sync', '{"sourceKey":"paintdex"|"ofd","dryRun":false}')` (the admin Catalogue page sends these): Paintdex (paints, pinned commit) and the Open Filament Database (filament spools, one bounded JSON dump from `api.openfilamentdatabase.org`, version-checked against its index). `runSourceSync` validates, diffs against `catalogue_source_records` and applies in one transaction under the advisory lock `catalogue:<sourceKey>`. It never deletes catalogue rows (missing → UNLISTED), follows OFD renames (`moved_from`) instead of re-creating, and never writes inventory, wishlist or reservation tables. Manual run: `cd worker && DATABASE_URL=… npx tsx src/catalogue/cli.ts [--source=paintdex|ofd] [--dry-run]`.
```

with

```markdown
Two sources, each synced daily and on `pg_notify('catalogue_sync', '{"sourceKey":"paintdex"|"ofd","dryRun":false}')` (the admin Catalogue page sends these): Paintdex (paints, pinned commit) and the Open Filament Database (filament spools, one bounded JSON dump from `api.openfilamentdatabase.org`, version-checked against its index). `runSourceSync` runs under the advisory lock `catalogue:<sourceKey>`, validates, diffs against `catalogue_source_records` and applies in one transaction while holding the shared `catalogue:apply` lock, so two sources never apply at once. Variant colours (OKLab, family, lightness band) are written in the same transaction, and after each successful sync any variant whose `colourComputedFrom` differs from `colorHex` is refilled. It never deletes catalogue rows (missing → UNLISTED), follows OFD renames (`moved_from`) instead of re-creating, and never writes inventory, usage, wishlist, reservation or colour-goal tables. Manual run: `cd worker && DATABASE_URL=… npx tsx src/catalogue/cli.ts [--source=paintdex|ofd] [--dry-run]`. Colour fill only (no network): `… cli.ts --fill-colours`.
```

Run: `grep -nE "share link|share/|[Ss]hare token" CLAUDE.md`. Expected: exactly one line, the "Wishlist and showcase" bullet ("no public share link").

- [ ] **Step 2: Update `docs/catalogue/DECISIONS.md`**

In `docs/catalogue/DECISIONS.md`, replace

```markdown
| Resin | Manual entry; optional EU-storefront adapter with backoff later | No open machine-readable resin catalogue exists. Shopify `products.json` returns 429. |
```

with

```markdown
| Resin | **Manual entry only** (round 3 removed the Shopify resin fetch). An EU storefront adapter is out of scope. | No open machine-readable resin catalogue exists. Shopify `products.json` returns 429. |
```

and in the same file replace

```markdown
| D3 | Showcase | **Both**: a read-only in-app view for logged-in users and an optional, revocable secret share link for people without an account. Only the owner edits. |
```

with

```markdown
| D3 | Showcase | **In-app only** (revised 2026-12-11): a read-only view for logged-in users. The public share link was removed before it shipped and is deferred. Only the owner edits; gift reservations need a logged-in user. |
```

Append to `docs/catalogue/DECISIONS.md`:

```markdown
- 2026-12-11: Round 3 implemented on `feat/catalogue-v2` (see `docs/superpowers/plans/2026-12-10-catalogue-round-3.md`, spec `docs/superpowers/specs/2026-12-10-catalogue-round-3-design.md`). Public share links removed (D3 revised; the unshipped `20261210122000_showcase` migration was edited). Resin is manual-only, with an `ML`/`G` unit, opened and expiry dates and a batch; there is no conversion. Usage logging is idempotent, and deleting an item keeps its history (`SetNull` + `itemName`). Also: filament match-review, filament lines on `/ranges`, a colour-first filament picker, and colour intelligence (OKLab library mirrored in the worker, similar paints, paint explorer, collection gaps, colour goals). Six new migrations; only the `UsageLog` foreign-key swap is not purely additive, and it changes no rows. The Paintdex fetch already reuses `worker/src/catalogue/http.ts` (commit `c873cff`). Not merged. Next gate: owner reviews the sandbox walkthrough, then runs `docs/catalogue/MIGRATION-RUNBOOK.md`.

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
```

Run: `npm run lint 2>&1 | grep -E "^/| error "`. Expected: 7 error lines, each under one of the seven files in the table. If a line number differs, correct the table to what lint prints. Do not touch the files.

- [ ] **Step 3: Update `docs/catalogue/MIGRATION-RUNBOOK.md`**

In `docs/catalogue/MIGRATION-RUNBOOK.md`, replace

```markdown
## 1. Get the latest dump
```

with

```markdown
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
```

and in the same file replace

```markdown
diff before.txt after.txt && echo "row counts unchanged"
```

with

```markdown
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

and in the same file replace

```markdown
Optionally point a local `npm run dev` at `$REHEARSAL_DB` and click through
Paints, Kickstarters and STLs.
```

with

```markdown
Optionally point a local `npm run dev` at `$REHEARSAL_DB` and click through
Paints, Resins, Usage, Kickstarters and STLs.

After the merge, the worker fills catalogue variant colours during each sync.
To fill them without a sync (no network), run in the worker container or checkout:
`DATABASE_URL=… npx tsx src/catalogue/cli.ts --fill-colours`.
```

and in the same file replace

```markdown
All catalogue migrations are additive. If a deploy misbehaves, revert the merge
commit; the new tables and nullable columns are ignored by the old code. Do not
drop them in production without a fresh backup.
```

with

```markdown
All catalogue migrations are additive except `20261211110000_usage_safety`. If a
deploy misbehaves, revert the merge commit; the new tables and nullable columns
are ignored by the old code. Do not drop them in production without a fresh backup.

After a revert, keep these differences in mind:
- The `UsageLog` item keys stay `SET NULL`. Deleting an item in the old code
  then keeps its logs, and the old history shows them as "Unknown" instead of
  deleting them. Nothing is lost. To restore `CASCADE`, take a backup first.
- The old code reads every resin amount as ml. A resin entered in grams shows
  the right number with the wrong label until round 3 is redeployed.
```

- [ ] **Step 4: Check and commit**

```bash
git diff --stat
grep -c "20261211" docs/catalogue/MIGRATION-RUNBOOK.md
```

Expected: only the three docs files changed, and `6` or more.

```bash
git add CLAUDE.md docs/catalogue/DECISIONS.md docs/catalogue/MIGRATION-RUNBOOK.md
git commit -m "$(cat <<'EOF'
docs: round 3 in CLAUDE.md, DECISIONS and the migration runbook

D3 is now in-app only (share link removed before it shipped). CLAUDE.md
drops the share route and documents manual resin units, idempotent usage
logging, the colour library and the shared apply lock. DECISIONS records
round 3 and the 7 lint errors left in protected paths. The runbook lists
every branch migration, marks the UsageLog FK swap as non-additive, and
checks UsageLog row counts, the itemName backfill and the new FK rules.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 15: Sandbox rehearsal and browser walkthrough — rebuild from `main`, upgrade, fingerprints, spec §7 [sonnet]

**Model:** sonnet. The commands are given, but the browser walkthrough needs judgement about what the page shows.

This task covers spec §7 and success criterion 4. It throws the sandbox away and rebuilds it the way production will meet this branch:
1. `main`'s migrations and seed;
2. a fingerprint of every inventory, usage and Kickstarter row;
3. this branch's `migrate deploy`;
4. the same fingerprint again, which must be identical;
5. real Paintdex and OFD syncs, then the fingerprint a third time;
6. a browser walkthrough of every round-3 feature.

Nothing in this task changes repository files. If any expectation fails, stop and report. Do not fix code inside this task.

**Files:**
- None in the repository. Temporary files live in `$REH` (a `mktemp -d` directory) and are removed in Step 9.

**Interfaces:**
- Consumes: everything from Tasks 1–14.
- Produces: the rehearsal report (Step 10).

- [ ] **Step 1: Full checks on the finished branch**

```bash
npm test
(cd worker && WORKER_TEMP_DIR=$(mktemp -d) npx vitest run)
npx tsc --noEmit
(cd worker && npx tsc --noEmit)
npm run lint
```

Expected:
- App: `Tests  327 passed (327)`, 51 files (baseline 191 in 33 files).
- Worker: `Tests  279 passed (279)`, 32 files (baseline 263 in 29 files).
- Both `tsc` runs are clean. If `tsc` rewrote `tsconfig.tsbuildinfo`, run `git checkout tsconfig.tsbuildinfo`.
- Lint: exactly the 7 errors listed in `docs/catalogue/DECISIONS.md` ("Lint errors left in protected paths").

If a count differs, stop and report which test files differ. Do not edit tests to make the numbers match.

Then run the protected-paths command from Global Constraints. Expected: no output.

- [ ] **Step 2: Production build**

```bash
AUTH_SECRET=local-build-only AUTH_TRUST_HOST=true NEXT_PUBLIC_APP_URL=http://localhost:3000 DATABASE_URL=$SANDBOX_DB npm run build
git status --short
```

Expected:
- The build succeeds. Its route list includes `/paints/explore`, `/paints/similar`, `/paints/gaps`, `/paints/goals`, `/filaments/link`, `/ranges`, `/wishlist` and `/showcase`.
- It does **not** include `/share/[token]` or `/api/catalog/resins`.
- `git status --short` shows no tracked change from the build, apart from the pre-existing ` M .claude/settings.local.json`.

- [ ] **Step 3: Rebuild the sandbox empty**

The sandbox holds only throwaway data. This removes container `ds-sandbox-pg` and nothing else. Never touch `dragonsstash*` containers, and never use port 55432.

```bash
docker rm -fv ds-sandbox-pg
ss -ltn | grep ':55439 ' || echo "55439 free"
docker run -d --name ds-sandbox-pg -p 127.0.0.1:55439:5432 \
  -e POSTGRES_USER=sandbox -e POSTGRES_PASSWORD=sandbox -e POSTGRES_DB=dragonsstash \
  postgres:16-alpine
until docker exec ds-sandbox-pg pg_isready -h 127.0.0.1 -U sandbox -d dragonsstash; do sleep 1; done
export SANDBOX_DB=postgresql://sandbox:sandbox@127.0.0.1:55439/dragonsstash
psql_sb() { docker exec ds-sandbox-pg psql -v ON_ERROR_STOP=1 -U sandbox -d dragonsstash -At -c "$1"; }
```

Expected: `55439 free`, then `accepting connections`.

- [ ] **Step 4: Migrate and seed it as `main`**

This uses `main`'s migrations, config and seed from `git archive`, plus a Prisma client generated from `main`'s schema into `$REH/gen`. No branch switch is involved, and the repository's own generated client is untouched.

```bash
REH=$(mktemp -d)
git archive main prisma prisma.config.ts | tar -x -C "$REH"
ln -s "$PWD/node_modules" "$REH/node_modules"
sed -i 's#^  provider = "prisma-client-js"$#  provider = "prisma-client-js"\n  output   = "../gen/client"#' "$REH/prisma/schema.prisma"
grep -n 'output   = "../gen/client"' "$REH/prisma/schema.prisma"
sed 's#from "@prisma/client"#from "../gen/client"#' "$REH/prisma/seed.ts" > "$REH/prisma/seed-main.ts"
(cd "$REH" && DATABASE_URL=$SANDBOX_DB npx prisma migrate deploy)
(cd "$REH" && npx prisma generate)
(cd "$REH" && DATABASE_URL=$SANDBOX_DB npx tsx prisma/seed-main.ts)
psql_sb "INSERT INTO kickstarters (id, name, \"userId\", \"updatedAt\") SELECT 'rehearsal-ks-1', 'Rehearsal Kickstarter', id, now() FROM \"User\" WHERE email = 'admin@dragonsstash.local'"
psql_sb "INSERT INTO \"Supply\" (id, name, brand, category, \"totalAmount\", unit, \"userId\", \"updatedAt\") SELECT 'rehearsal-supply-1', 'Rehearsal Glue', 'Generic', 'adhesive', 100, 'ml', id, now() FROM \"User\" WHERE email = 'admin@dragonsstash.local'"
psql_sb 'SELECT migration_name FROM _prisma_migrations ORDER BY 1 DESC LIMIT 1'
```

Expected:
- `grep` prints one line;
- `migrate deploy` applies `main`'s migrations, ending with `20260731000000_add_forward_priority_ingestion`;
- the seed prints its summary;
- `INSERT 0 1` twice (the seed creates no Kickstarter and no supply);
- the last migration is `20260731000000_add_forward_priority_ingestion`.

- [ ] **Step 5: Fingerprint, upgrade, fingerprint again**

The fingerprint query is built once, from the columns that exist **before** the upgrade. The same query therefore runs unchanged afterwards, and new columns (such as `Resin.unit` or `UsageLog.itemName`) cannot change it.

```bash
FP_SQL=$(psql_sb "SELECT string_agg(format('SELECT %L, count(*), md5(coalesce(string_agg(t::text, %L ORDER BY t::text), %L)) FROM (SELECT %s FROM %I) t', table_name, '|', '', cols, table_name), ' UNION ALL ') FROM (SELECT table_name, string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position) AS cols FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('User', 'Paint', 'Filament', 'Resin', 'Supply', 'UsageLog', 'Vendor', 'Location', 'kickstarters') GROUP BY table_name) c")
psql_sb "$FP_SQL ORDER BY 1" > "$REH/fp-before.txt"
cat "$REH/fp-before.txt"

DATABASE_URL=$SANDBOX_DB npx prisma migrate deploy
DATABASE_URL=$SANDBOX_DB npx prisma migrate status
DATABASE_URL=$SANDBOX_DB npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script

psql_sb "$FP_SQL ORDER BY 1" > "$REH/fp-after.txt"
diff "$REH/fp-before.txt" "$REH/fp-after.txt" && echo "fingerprints identical"
```

Expected:
- `fp-before.txt` has 9 lines, one per table, and each count is non-zero (the seed creates 10 paints, 10 filaments, 5 resins and 5 `UsageLog` rows; `Supply` and `kickstarters` have 1 each).
- `migrate deploy` applies the 14 branch migrations, from `20261209100000_user_role_default_user` to `20261211150000_colour_goals`, with no error.
- `migrate status`: `Database schema is up to date!`
- `migrate diff` prints only the two known `packages` statements.
- `fingerprints identical`.

Then check the round-3 data migrations:

```bash
psql_sb 'SELECT unit, count(*) FROM "Resin" GROUP BY 1'
psql_sb 'SELECT count(*) FROM "UsageLog" WHERE "itemName" IS NULL'
psql_sb 'SELECT conname, confdeltype FROM pg_constraint WHERE conrelid = to_regclass($$"UsageLog"$$) AND contype = $$f$$ ORDER BY conname'
psql_sb 'SELECT count(*) FROM information_schema.columns WHERE table_name = $$showcases$$ AND column_name LIKE $$share%$$'
```

Expected:
- `ML|5`;
- `0` (every seeded log points at an item, so every one was backfilled);
- `UsageLog_filamentId_fkey|n`, `UsageLog_paintId_fkey|n`, `UsageLog_resinId_fkey|n`, `UsageLog_supplyId_fkey|n`, `UsageLog_userId_fkey|c`;
- `0` (no share-token columns).

- [ ] **Step 6: Sync both catalogues and fill colours**

These two runs need network access to GitHub and `api.openfilamentdatabase.org`.

```bash
npx prisma generate
(cd worker && npx prisma generate --schema ../prisma/schema.prisma)
(cd worker && DATABASE_URL=$SANDBOX_DB npx tsx src/catalogue/cli.ts --source=paintdex)
(cd worker && DATABASE_URL=$SANDBOX_DB npx tsx src/catalogue/cli.ts --source=ofd)
psql_sb 'SELECT kind, count(*) FROM catalogue_products GROUP BY 1 ORDER BY 1'
psql_sb 'SELECT count(*) FROM product_variants WHERE "colorHex" IS DISTINCT FROM "colourComputedFrom"'
(cd worker && DATABASE_URL=$SANDBOX_DB npx tsx src/catalogue/cli.ts --fill-colours)
psql_sb "$FP_SQL ORDER BY 1" > "$REH/fp-synced.txt"
diff "$REH/fp-before.txt" "$REH/fp-synced.txt" && echo "inventory untouched by sync"
```

Expected:
- each sync prints `"status":"SUCCEEDED"`;
- about 5,400 `PAINT` and 25,500 `FILAMENT` products (the exact numbers depend on upstream);
- `0` (colours were written in the apply transaction);
- `{"filled":0}`;
- `inventory untouched by sync`.

If a sync fails because the network is unavailable, record the error, skip the catalogue parts of Step 8 (similar, explorer, gaps, goals, picker, match-review, filament lines), and still do the rest.

- [ ] **Step 7: Start the app on the sandbox**

```bash
DATABASE_URL=$SANDBOX_DB AUTH_SECRET=local-dev-only AUTH_TRUST_HOST=true npm run dev -- -p 3100
```

Run it in the background, wait for `Ready`, then open `http://localhost:3100`. Log in as the seeded admin (credentials in `prisma/seed.ts`). This is a local test account on a local development host.

Before clicking, record the baseline:

```bash
psql_sb 'SELECT (SELECT count(*) FROM "Paint"), (SELECT count(*) FROM "UsageLog"), (SELECT count(*) FROM wishlist_items)'
```

- [ ] **Step 8: Browser walkthrough (spec §7)**

For each item, note what the page showed. Run the SQL checks as given. A failed expectation is a finding: record it and continue with the next item.

1. **Explorer filters.** Paints → Explore. Pick a family, then a lightness band, a class and a brand.
   Expected: each filter narrows the list, and the URL carries the filters. Rows show swatch, brand, name and an Owned badge where it applies. The "swatches are approximate" note is visible.
2. **Similar paints.** Paints → a row's actions → Similar.
   Expected: `/paints/similar?paint=…` lists catalogue paints of the same specialty class, nearest first. Discontinued ones carry a badge. A metallic paint never shows opaque matches.
3. **Gaps and dismiss.** Paints → Gaps. Dismiss one gap cell.
   Expected: the cell disappears and stays gone after a reload. "Reset dismissals" brings it back.
4. **A goal with three targets.** Paints → Goals → New goal. Name it "Rehearsal triad". Add three targets (for example `#1F3A93` near, `#C0392B` near, `#F1C40F` loose), leave the classes as Opaque, and save.
   Expected: the goal shows three targets. Each uncovered target lists up to a few catalogue suggestions within tolerance. Owned paints within tolerance mark the target as covered.
5. **Add to wishlist from a suggestion.** On the goal (or on a gap), click "Add to wishlist" on one suggestion.
   Expected: a success toast, and `/wishlist` shows the paint. Then run the SQL baseline query from Step 7 again: `wishlist_items` is +1, and `Paint` is unchanged (nothing is added to inventory).
6. **Resin in grams with expiry.** Resins → Add. Name it "Rehearsal Resin", unit **g**, bottle size 500, expiry date 10 days from today, batch "R-1". Save, then log usage of 40.
   Expected: the table shows "Expires within 30 days" and "Batch R-1". Remaining shows `460 g`. The usage history shows the entry in `g`. There is no catalogue browser on the resin form.
   ```bash
   psql_sb 'SELECT unit, "bottleSize", "usedML" FROM "Resin" WHERE name = $$Rehearsal Resin$$'
   psql_sb 'SELECT amount, unit FROM "UsageLog" WHERE "itemName" = $$Rehearsal Resin$$'
   ```
   Expected: `G|500|40` and `40|g`.
7. **A double-submitted usage entry.** Open "Log usage" on a seeded paint, enter 1, and double-click the submit button (or click it again while it is pending).
   Expected: one success, and the dialog closes.
   ```bash
   psql_sb 'SELECT count(*) FROM "UsageLog" WHERE "itemType" = $$PAINT$$ AND "idempotencyKey" IS NOT NULL'
   ```
   Expected: `1` (seeded logs have no key), and the paint's remaining amount dropped by 1, not 2.
8. **Deleting an item with history.** Delete the paint from item 7. The dialog text says its usage history is kept.
   Expected: Usage history shows the entry as "<name> (deleted)".
   ```bash
   psql_sb 'SELECT "paintId" IS NULL, "itemName" FROM "UsageLog" WHERE "itemType" = $$PAINT$$ ORDER BY "createdAt" DESC LIMIT 1'
   ```
   Expected: `t|<the paint's name>`.
9. **Filament match-review.** Filaments → Match to catalogue.
   Expected: seeded filaments with a matching brand, material, colour and diameter show suggestions with reasons. Link one: it disappears from the list, and its edit form says "Linked to the filament catalogue." Skip another: it stays gone after a reload.
10. **Filament range follow.** Ranges → Filament (`/ranges?kind=filament`).
    Expected: "All filament lines" lists OFD product lines with owned/total progress, counted in colours, not spools. The filament linked in item 9 counts in its line. Follow one: the button flips to "Unfollow" and stays after a reload. Its detail page lists the line's colours with Owned badges.
11. **Colour-first picker.** Filaments → Add → Browse catalogue. Search a brand with several spool sizes (for example "Bambu Lab PLA Basic").
    Expected: one row per colour, and colours with several sizes show "N sizes". Choosing one opens the size step, with "Back to colours". Picking a size fills the form, and the name keeps the size label, such as "… (1 kg · 1.75 mm)". A single-size colour fills the form directly.
12. **`/share/anything` returns 404.**
    ```bash
    curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3100/share/anything
    ```
    Expected: `404`. In the logged-in browser, `/share/anything` shows the not-found page. The Showcase page has no share-link controls.

Stop the dev server.

- [ ] **Step 9: Clean up**

```bash
rm -rf "$REH"
git status --short
```

Expected: only ` M .claude/settings.local.json`. Leave `ds-sandbox-pg` running; it is the rebuilt sandbox.

- [ ] **Step 10: Stop and report**

Do not push, open a PR or merge. Report to the owner:
- the test counts and lint result from Step 1, and the build result from Step 2;
- the three fingerprint files (or "identical") and the Step 5 checks;
- the sync results and product counts from Step 6;
- for each of the 12 walkthrough items: passed, or what was seen instead;
- any deviation from this plan.

The next gate is the owner's review, then `docs/catalogue/MIGRATION-RUNBOOK.md` on a restored production backup.

---

## Self-review

**Spec coverage** (`docs/superpowers/specs/2026-12-10-catalogue-round-3-design.md`):

| Spec | Task(s) |
|---|---|
| §1 Colour intelligence: library, worker columns, similar, explorer, gaps, goals, dismissals | 5, 6, 7, 8, 9, 10 |
| §2 Remove share links (code, unshipped migration, auth exception, `noindex` header, docs) | 1, 14 |
| §3 Resin manual-only, `AmountUnit`, dates, batch, badges, no conversion | 2 |
| §4 Usage safety: idempotency key, `itemName`, `SetNull`, "(deleted)" | 3 |
| §5.1 Filament match-review | 4 |
| §5.2 Filament lines on `/ranges` | 11 |
| §5.3 Colour-first filament picker | 12 |
| §5.4 Housekeeping: lock tests, missing tests, duplicate tests, `http.ts` reuse, lint | 13 (the `http.ts` reuse was already in `c873cff`; Task 14 records it) |
| §6 Migrations and runbook | 2, 3, 4, 6, 9, 10 (SQL); 14 (runbook) |
| §7 Tests, sandbox rehearsal, browser walkthrough | every task (unit tests); 15 |

**Placeholder scan.** No "TBD", "similar to Task N" or "add appropriate…" remains. Every edit is a full replace, append, delete or whole-file block, and no step relies on code from another task without naming it under Interfaces.

**Mechanical check of the edits.** All edits in Tasks 1–14 were applied in order to a scratch copy of the repository (`src`, `prisma`, `worker`, `next.config.ts`, and the three docs files), with the Task 1 and Task 2 `git rm` steps. Every replace anchor matched exactly once. On that copy:
- `prisma generate` succeeded;
- `tsc` over `src/**` was clean (except one pre-existing narrowing error in the untouched `src/data/settings.queries.ts`, caused by the scratch client path, not by this plan);
- the app had 327 tests passing in 51 files;
- the worker had 279 tests passing in 32 files, and its `tsc` was clean;
- ESLint over `src` showed the 7 protected-path errors and no new warning: the three removed were the two bell errors and the unused `Textarea` import.

**Type and name consistency.** These names are used the same way everywhere they appear:
- `resinUnitLabel` / `resinExpiryStatus` (`src/lib/resin/resin.ts`);
- `isUniqueViolation` / `snapshotItemName` / `batchEntryKey` (`src/lib/usage/idempotency.ts`);
- `usageItemName` (`src/lib/usage/item-name.ts`);
- `withApplyLock(fn, opts?)` (Task 6 creates it, Task 13 extends it);
- `fillVariantColours`;
- `CatalogSize` and `CatalogItem.sizes`;
- `AddToWishlistButton` → `addCatalogueWishlistItem`;
- the dismissal key formats `gap:…` and `suggest:…`.

**Review Focus pins.** Each of the five header items names a test that exists in the task it cites:
- Task 3: usage, paints and schema-guard tests;
- Tasks 5 and 6: the golden vectors;
- Tasks 5 and 7: class and `NONE` refusal;
- Tasks 4, 9 and 10: foreign ids.

**Known limits, accepted:**
- `/filaments/link` loads all ~25k active filament variants per request (Task 4 note).
- The colour-first picker reads a window of `limit × 4` spools, so a page can show fewer colours than `limit`; the total count stays correct.
- "New in followed ranges" stays paint-only.
- Browser checks are manual, in Task 15.
