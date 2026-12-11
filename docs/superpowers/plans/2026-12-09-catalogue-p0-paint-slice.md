# Catalogue v2 — P0 Safety Fixes + Paint Catalogue Slice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the P0 safety gaps found in the audit, then replace the static paint catalogue with a persisted, daily-synced Paintdex catalogue that owned paints can link to.

**Architecture:** Additive only. New catalogue tables live beside the four existing inventory tables; `Paint` gets one nullable FK. The worker gains a self-contained `catalogue/` module (fetch → validate → plan → apply in one transaction) with its own advisory lock, a daily timer and a `catalogue_sync` pg_notify trigger. The app reads the catalogue from Postgres, falls back to the bundled `paints.json` for brands Paintdex does not cover, and offers an admin sync page and a per-user match-review screen.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7.4 + PostgreSQL 16, Auth.js v5, Zod v4 (`zod/v4`), vitest 3 (worker already, app new), Node 20 `fetch`.

**Spec:** `docs/catalogue/DECISIONS.md` (approved scope, decisions D1–D10) and `docs/catalogue/AUDIT.md` (evidence, file references). Upstream spec: `DRAGON_STASH_CATALOGUE_V2.md` (owner's file, not in repo).

## Global Constraints

- Branch: `feat/catalogue-v2`. Never commit to or merge into `main` — merging to `main` auto-deploys and runs `prisma migrate deploy` in production (`.drone.yml`, `docker-entrypoint.sh`).
- **This machine runs production** (`dragonsstash`, `dragonsstash-db`, `dragonsstash-worker` containers). Never connect to `dragonsstash-db`, never `docker compose up` either compose file, never `docker exec` into production containers.
- Every Prisma CLI or DB-touching command sets `DATABASE_URL` inline to the scratch database: `postgresql://scratch:scratch@127.0.0.1:55439/dragonsstash_scratch`. `prisma.config.ts` loads dotenv, so an unset variable could pick up a stray `.env`.
- Migrations are additive (new tables, new nullable columns, defaults). No drops, no renames, no data rewrites. Hand-written SQL in `prisma/migrations/<timestamp>_<name>/migration.sql`, matching the repo's existing style.
- No new runtime dependencies. Dev dependency allowed: `vitest@^3.2.4` at the repo root (same version as `worker/`).
- Do not commit `.claude/settings.local.json` (pre-existing local modification).
- Sync never creates or edits `Paint`, `Filament`, `Resin`, `Supply`, `UsageLog` or wishlist rows, and never deletes catalogue rows. Items missing upstream become `UNLISTED`.
- Catalogue/list price is never written into any `cost` field (D10).
- Data attribution text (shown in the UI): "Paint data from Paintdex (MIT), originally imported from Arcturus5404/miniature-paints (MIT, © 2022 Rick Fleuren / the Miniature Painter Pro team). Brand and product names are trademarks of their owners."
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Paintdex returns a partial snapshot** (GitHub hiccup, a brand file missing, a truncated response): existing paints must not be mass-marked `UNLISTED`. → guard in `planImport` (Task 7) + whole-run failure on any fetch error (Task 8).
2. **A single invalid upstream record** (bad hex, unknown type): only that record is skipped; it must not be marked `UNLISTED`, and the rest of the import proceeds. → `keep` option in `planImport` (Task 7), parser test (Task 7).
3. **Catalogue empty before the first sync, or a brand Paintdex lacks** (Reaper, Mr. Hobby, Foundry, Mission Models, … exist in today's `paints.json`): the paint picker must keep working with today's coverage. → legacy fallback merge in `/api/catalog/paints` (Task 10).
4. **Two syncs at once** (daily timer fires while an admin clicks "Sync now"): the second must skip, not double-import. → advisory lock in `runPaintdexSync` (Task 9).
5. **A forged or stale `catalogueVariantId`** submitted with the paint form, or a link to another user's paint in the review screen: rejected with a clear error, no FK crash, no cross-user write. → `resolveCatalogueVariantId` and ownership checks (Tasks 10, 12).

---

## File Structure

**App (root)**
- `vitest.config.mts` — app test runner config (alias `@` → `src`).
- `src/test/mocks.ts` — shared `vi.mock` factories for `@/lib/auth`, `@/lib/prisma`, `next/cache`.
- `src/lib/auth.ts` — remove GitHub; no forced ADMIN.
- `src/lib/security/safe-equal.ts` — constant-time string compare.
- `src/lib/catalog/shopify.ts` — export `parseResinVolumeMl`.
- `src/lib/catalogue/paint-type.ts` — Paintdex type → app finish.
- `src/lib/catalogue/match.ts` — brand/name normalisation and match suggestions.
- `src/lib/catalogue/attribution.ts` — attribution string constant.
- `src/data/catalogue.queries.ts` — catalogue reads (search, owned counts, sync overview, suggestions).
- `src/app/api/catalog/paints/route.ts` — DB-backed with legacy fallback.
- `src/app/(app)/catalogue/{page.tsx,actions.ts,_components/catalogue-sync-panel.tsx}` — admin sync page.
- `src/app/(app)/paints/link/{page.tsx,actions.ts,_components/link-review.tsx}` — match review.
- Modified: paint/filament/resin forms, `paint.schema.ts`, `paints/actions.ts`, `kickstarter.schema.ts`, `kickstarter.queries.ts`, `api/packages/linked/route.ts`, `telegram/api-auth.ts`, `catalog-browser.tsx`, `catalog.types.ts`, `constants.ts`, `sidebar.tsx`, `mobile-sidebar.tsx`, `register/actions.ts`, `paint-table.tsx`, `prisma/schema.prisma`, `.github/workflows/ci.yml`, `package.json`, `CLAUDE.md`, `README.md`, `.env.example`, `docker-compose.yml`.

**Worker**
- `worker/src/catalogue/paintdex/schema.ts` — record types + validating parsers.
- `worker/src/catalogue/paintdex/fetch.ts` — pinned-commit snapshot download.
- `worker/src/catalogue/normalise.ts` — slugify, normalised paint, content hash.
- `worker/src/catalogue/plan.ts` — pure create/update/unchanged/missing diff with guards.
- `worker/src/catalogue/apply.ts` — DB writes in one transaction.
- `worker/src/catalogue/run.ts` — lock + SyncRun bookkeeping + orchestration.
- `worker/src/catalogue/payload.ts` — `catalogue_sync` payload parser.
- `worker/src/catalogue/schedule.ts` — daily timer.
- `worker/src/catalogue/cli.ts` — manual run against the scratch DB.
- Modified: `worker/src/fetch-listener.ts`, `worker/src/index.ts`.

**Docs**
- `docs/catalogue/MIGRATION-RUNBOOK.md`.

---

## Scratch database (used by Tasks 2, 6, 9, 13)

Start once; reuse; remove at the end of Task 13.

**Port 55432 is taken by `lorehaven-postgres` (another project) — never use it.** Before starting, confirm 55439 is free: `ss -ltn | grep ':55439 '` must print nothing. If `ds-scratch-pg` already exists, reuse it (`docker start ds-scratch-pg`).

```bash
docker run -d --name ds-scratch-pg -p 127.0.0.1:55439:5432 \
  -e POSTGRES_USER=scratch -e POSTGRES_PASSWORD=scratch -e POSTGRES_DB=dragonsstash_scratch \
  postgres:16-alpine
export SCRATCH_DB=postgresql://scratch:scratch@127.0.0.1:55439/dragonsstash_scratch
DATABASE_URL=$SCRATCH_DB npx prisma migrate deploy
```

`psql` is not installed on the host; run SQL through the container: `docker exec ds-scratch-pg psql -U scratch -d dragonsstash_scratch -Atc '<sql>'`.

Prisma 7 note: `migrate diff` uses `--to-schema` (not `--to-schema-datamodel`) and has no `--shadow-database-url`. Drift is checked by diffing the migrated scratch DB (`--from-config-datasource`) against the schema file.

---

### Task 1: App test harness, Kickstarter smoke tests, CI

**Files:**
- Modify: `package.json` (scripts `test`, `test:watch`; devDependency `vitest`)
- Create: `vitest.config.mts`
- Create: `src/test/mocks.ts`
- Create: `src/app/(app)/kickstarters/actions.test.ts`
- Modify: `.github/workflows/ci.yml`
- Modify: `CLAUDE.md` (Testing section)

**Interfaces:**
- Produces: `npm test` (vitest run). `src/test/mocks.ts` exports `authMock`, `prismaMock`, `signedIn(userId, role?)`, `signedOut()`, used by every later app test via:
  ```ts
  vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
  vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
  vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
  ```

- [ ] **Step 1: Install vitest**

Run: `npm install --save-dev vitest@^3.2.4`
Then add scripts to `package.json`:
```json
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 2: Create `vitest.config.mts`**

```ts
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
```

- [ ] **Step 3: Create `src/test/mocks.ts`**

```ts
import { vi } from "vitest";

/** Session returned by the mocked `auth()`. */
export const authMock = vi.fn();

export function signedIn(userId = "user-1", role: "ADMIN" | "USER" = "USER") {
  authMock.mockResolvedValue({ user: { id: userId, role } });
}

export function signedOut() {
  authMock.mockResolvedValue(null);
}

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
  productVariant: delegate(),
  catalogueProduct: delegate(),
  catalogueBrand: delegate(),
  catalogueSource: delegate(),
  catalogueSyncRun: delegate(),
  user: delegate(),
  $transaction: vi.fn(async (fn: unknown) =>
    typeof fn === "function" ? (fn as (tx: unknown) => unknown)(prismaMock) : Promise.all(fn as unknown[]),
  ),
  $executeRawUnsafe: vi.fn(),
};
```

- [ ] **Step 4: Write the Kickstarter smoke tests**

`src/app/(app)/kickstarters/actions.test.ts`:
```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createKickstarter, updateKickstarter } from "./actions";

const valid = {
  name: "Dragon Bundle",
  link: "https://www.kickstarter.com/projects/x/y",
  filesUrl: "",
  deliveryStatus: "NOT_DELIVERED",
  paymentStatus: "PAID",
  hostId: "",
  notes: "",
};

beforeEach(() => vi.clearAllMocks());

describe("createKickstarter", () => {
  it("rejects when signed out", async () => {
    signedOut();
    expect(await createKickstarter(valid)).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.kickstarter.create).not.toHaveBeenCalled();
  });

  it("rejects invalid input", async () => {
    signedIn();
    const res = await createKickstarter({ ...valid, name: "" });
    expect(res.success).toBe(false);
  });

  it("creates the kickstarter for the signed-in user", async () => {
    signedIn("user-1");
    prismaMock.kickstarter.create.mockResolvedValue({ id: "ks-1" });
    const res = await createKickstarter(valid);
    expect(res).toEqual({ success: true, data: { id: "ks-1" } });
    expect(prismaMock.kickstarter.create.mock.calls[0][0].data.userId).toBe("user-1");
  });
});

describe("updateKickstarter", () => {
  it("refuses to update another user's kickstarter", async () => {
    signedIn("user-1");
    prismaMock.kickstarter.findFirst.mockResolvedValue(null);
    const res = await updateKickstarter("ks-other", valid);
    expect(res).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.kickstarter.findFirst).toHaveBeenCalledWith({
      where: { id: "ks-other", userId: "user-1" },
    });
    expect(prismaMock.kickstarter.update).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 5: Run tests**

Run: `npm test`
Expected: 4 passed. (These pin current behaviour; they pass immediately — that is the point of a regression smoke test.)

- [ ] **Step 6: Add the test step to CI**

In `.github/workflows/ci.yml`, after "Install dependencies" and before "Run database migrations":
```yaml
      - name: Unit tests
        run: npm test
```

- [ ] **Step 7: Update CLAUDE.md Testing section**

Replace:
```
## Testing

No test framework is configured. Testing is manual.
```
with:
```
## Testing

- App: `npm test` (vitest, `src/**/*.test.ts`). Prisma, `auth()` and `next/cache` are mocked via `src/test/mocks.ts`; tests never touch a database.
- Worker: `cd worker && npm test`. Set `WORKER_TEMP_DIR` to a writable directory when `/tmp/zips` does not exist.
- UI is still verified manually.
```

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json vitest.config.mts src/test/mocks.ts "src/app/(app)/kickstarters/actions.test.ts" .github/workflows/ci.yml CLAUDE.md
git commit -m "test: add vitest to the app with kickstarter smoke tests"
```

---

### Task 2: Remove GitHub login, default role USER, default currency EUR

**Files:**
- Modify: `src/lib/auth.ts`
- Modify: `prisma/schema.prisma:25` (`role Role @default(USER)`)
- Create: `prisma/migrations/20261209100000_user_role_default_user/migration.sql`
- Modify: `src/app/(auth)/register/actions.ts:53` (`currency: "EUR"`)
- Modify: `.env.example`, `docker-compose.yml:13-14`, `README.md:264-265` (remove `AUTH_GITHUB_*`)
- Modify: `CLAUDE.md` (Auth line)
- Test: `src/lib/auth.test.ts`

**Interfaces:**
- Consumes: `src/test/mocks.ts` (Task 1).
- Produces: nothing new.

- [ ] **Step 1: Write the failing test**

`src/lib/auth.test.ts` — inspects the config handed to NextAuth:
```ts
import { describe, it, expect, vi, beforeAll } from "vitest";

// vi.mock factories are hoisted above imports; shared spies must come from vi.hoisted.
const { nextAuthSpy } = vi.hoisted(() => ({
  nextAuthSpy: vi.fn((_config: unknown) => ({ auth: vi.fn(), handlers: {}, signIn: vi.fn(), signOut: vi.fn() })),
}));
vi.mock("next-auth", () => ({ default: nextAuthSpy }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: vi.fn(() => ({})) }));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

type Config = { providers: { id: string }[]; events?: { createUser?: unknown } };
let config: Config;

beforeAll(async () => {
  process.env.AUTH_GITHUB_ID = "set-in-env";
  await import("./auth");
  config = nextAuthSpy.mock.calls[0][0] as Config;
});

describe("auth config", () => {
  it("offers credentials sign-in only, even when AUTH_GITHUB_ID is set", () => {
    expect(config.providers.map((p) => p.id)).toEqual(["credentials"]);
  });

  it("never promotes adapter-created users to ADMIN", () => {
    expect(config.events?.createUser).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/auth.test.ts`
Expected: FAIL — providers `["credentials", "github"]` and `createUser` defined.

- [ ] **Step 3: Edit `src/lib/auth.ts`**

- Delete `import GitHub from "next-auth/providers/github";`.
- Delete the whole `events: { async createUser … }` block (only OAuth/adapter sign-ups trigger it; credentials registration creates its own settings row in `register/actions.ts`).
- Delete the `...(process.env.AUTH_GITHUB_ID ? [GitHub(...)] : [])` spread.
- In the `jwt` callback change the fallback: `token.role = dbUser?.role ?? user.role ?? "USER";`

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/lib/auth.test.ts`
Expected: PASS (2).

- [ ] **Step 5: Schema default + migration**

In `prisma/schema.prisma` change `role Role @default(ADMIN)` to `role Role @default(USER)`.

`prisma/migrations/20261209100000_user_role_default_user/migration.sql`:
```sql
-- New users default to USER. Existing users keep their current role.
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'USER';
```

- [ ] **Step 6: Verify the migration matches the schema (scratch DB)**

Start the scratch DB (see "Scratch database" above), then:
```bash
DATABASE_URL=$SCRATCH_DB npx prisma migrate deploy
DATABASE_URL=$SCRATCH_DB npx prisma migrate diff \
  --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```
Expected: exit code 0 (empty diff).

- [ ] **Step 7: EUR default and env cleanup**

- `src/app/(auth)/register/actions.ts`: `currency: "USD"` → `currency: "EUR"`.
- Remove the `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` lines from `.env.example`, `docker-compose.yml` (app service env) and the README env table.
- `CLAUDE.md`: "Auth.js v5 (NextAuth) with credentials + optional GitHub OAuth" → "Auth.js v5 (NextAuth) with credentials (invite-only registration)".

- [ ] **Step 8: Run all app tests**

Run: `npm test` — Expected: all pass.

- [ ] **Step 9: Commit**

```bash
git add src/lib/auth.ts src/lib/auth.test.ts prisma/schema.prisma prisma/migrations/20261209100000_user_role_default_user "src/app/(auth)/register/actions.ts" .env.example docker-compose.yml README.md CLAUDE.md
git commit -m "fix(auth): remove GitHub login and default new users to USER"
```

---

### Task 3: Kickstarter IDOR, constant-time API key, http(s)-only links

**Files:**
- Modify: `src/data/kickstarter.queries.ts:122-128`
- Modify: `src/app/api/packages/linked/route.ts:19`
- Create: `src/lib/security/safe-equal.ts`
- Modify: `src/lib/telegram/api-auth.ts:19`
- Modify: `src/schemas/kickstarter.schema.ts:5-6`
- Test: `src/data/kickstarter.queries.test.ts`, `src/lib/security/safe-equal.test.ts`, `src/schemas/kickstarter.schema.test.ts`

**Interfaces:**
- Produces: `getLinkedPackageIds(kickstarterId: string, userId: string): Promise<string[]>`; `safeEqual(a: string, b: string): boolean`.

- [ ] **Step 1: Write the failing tests**

`src/data/kickstarter.queries.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getLinkedPackageIds } from "./kickstarter.queries";

describe("getLinkedPackageIds", () => {
  it("only returns links for a kickstarter owned by the user", async () => {
    prismaMock.kickstarterPackage.findMany.mockResolvedValue([{ packageId: "p1" }]);
    expect(await getLinkedPackageIds("ks-1", "user-1")).toEqual(["p1"]);
    expect(prismaMock.kickstarterPackage.findMany).toHaveBeenCalledWith({
      where: { kickstarterId: "ks-1", kickstarter: { userId: "user-1" } },
      select: { packageId: true },
    });
  });
});
```

`src/lib/security/safe-equal.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { safeEqual } from "./safe-equal";

describe("safeEqual", () => {
  it("matches identical strings", () => expect(safeEqual("abc123", "abc123")).toBe(true));
  it("rejects different strings of equal length", () => expect(safeEqual("abc123", "abc124")).toBe(false));
  it("rejects different lengths without throwing", () => expect(safeEqual("abc", "abcd")).toBe(false));
  it("rejects empty input", () => expect(safeEqual("", "")).toBe(false));
});
```

`src/schemas/kickstarter.schema.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { kickstarterSchema } from "./kickstarter.schema";

const base = { name: "X", deliveryStatus: "NOT_DELIVERED", paymentStatus: "PAID" };

describe("kickstarterSchema links", () => {
  it("accepts https and http", () => {
    expect(kickstarterSchema.safeParse({ ...base, link: "https://kickstarter.com/a" }).success).toBe(true);
    expect(kickstarterSchema.safeParse({ ...base, filesUrl: "http://files.example/x" }).success).toBe(true);
  });
  it("accepts empty links", () => {
    expect(kickstarterSchema.safeParse({ ...base, link: "", filesUrl: "" }).success).toBe(true);
  });
  it("rejects javascript: and data: links", () => {
    expect(kickstarterSchema.safeParse({ ...base, link: "javascript:alert(1)" }).success).toBe(false);
    expect(kickstarterSchema.safeParse({ ...base, filesUrl: "data:text/html,hi" }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run src/data src/lib/security src/schemas`
Expected: FAIL — `safe-equal` module missing; query called without `kickstarter.userId`; `javascript:` accepted.

- [ ] **Step 3: Implement**

`src/data/kickstarter.queries.ts`:
```ts
export async function getLinkedPackageIds(kickstarterId: string, userId: string): Promise<string[]> {
  const links = await prisma.kickstarterPackage.findMany({
    where: { kickstarterId, kickstarter: { userId } },
    select: { packageId: true },
  });
  return links.map((l) => l.packageId);
}
```
`src/app/api/packages/linked/route.ts:19` → `const packageIds = await getLinkedPackageIds(kickstarterId, session.user.id);`
Then `grep -rn "getLinkedPackageIds(" src` and pass `userId` at any other call site.

`src/lib/security/safe-equal.ts`:
```ts
import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time string comparison. Hashing first equalises lengths. */
export function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}
```
`src/lib/telegram/api-auth.ts`: import `safeEqual` from `@/lib/security/safe-equal` and replace `apiKey === envKey` with `safeEqual(apiKey, envKey)`.

`src/schemas/kickstarter.schema.ts`:
```ts
const httpUrl = z.url({ protocol: /^https?$/, error: "Must be an http(s) link" });
// …
  link: httpUrl.optional().or(z.literal("")),
  filesUrl: httpUrl.optional().or(z.literal("")),
```

- [ ] **Step 4: Run tests**

Run: `npm test` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/data/kickstarter.queries.ts src/data/kickstarter.queries.test.ts src/app/api/packages/linked/route.ts src/lib/security src/lib/telegram/api-auth.ts src/schemas/kickstarter.schema.ts src/schemas/kickstarter.schema.test.ts
git commit -m "fix(security): scope linked packages to owner, constant-time API key, http(s) links"
```

---

### Task 4: Catalogue price is never the paid price; resin units fixed

**Files:**
- Modify: `src/app/(app)/paints/_components/paint-form.tsx:97`, `filaments/_components/filament-form.tsx:98`, `resins/_components/resin-form.tsx:94`
- Modify: `src/components/shared/catalog-browser.tsx` (price label)
- Modify: `src/lib/catalog/shopify.ts:277-286`
- Test: `src/lib/catalog/shopify.test.ts`

**Interfaces:**
- Produces: `export function parseResinVolumeMl(text: string): number | undefined` in `src/lib/catalog/shopify.ts`.

- [ ] **Step 1: Write the failing test**

`src/lib/catalog/shopify.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { parseResinVolumeMl } from "./shopify";

describe("parseResinVolumeMl", () => {
  it("reads millilitres", () => expect(parseResinVolumeMl("Grey 500ml")).toBe(500));
  it("reads litres", () => expect(parseResinVolumeMl("Clear 1L")).toBe(1000));
  it("reads decimal litres", () => expect(parseResinVolumeMl("2.5 liter")).toBe(2500));
  it("does not treat kilograms as volume", () => expect(parseResinVolumeMl("Black 1kg")).toBeUndefined());
  it("does not treat grams as volume", () => expect(parseResinVolumeMl("Black 500g")).toBeUndefined());
  it("does not read 'lb' as litres", () => expect(parseResinVolumeMl("2 lb bottle")).toBeUndefined());
  it("returns undefined with no size", () => expect(parseResinVolumeMl("Space Grey")).toBeUndefined());
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run src/lib/catalog` — Expected: FAIL (`parseResinVolumeMl` is not exported).

- [ ] **Step 3: Implement**

In `src/lib/catalog/shopify.ts` add (top-level, exported):
```ts
/**
 * Resin bottle volume in ml from free text. Weight units (g, kg, lb) return
 * undefined: converting mass to volume needs a density we don't have.
 */
export function parseResinVolumeMl(text: string): number | undefined {
  const ml = text.match(/(\d+(?:\.\d+)?)\s*ml\b/i);
  if (ml) return parseFloat(ml[1]);
  const l = text.match(/(\d+(?:\.\d+)?)\s*(?:l|liter|litre)\b/i);
  if (l) return parseFloat(l[1]) * 1000;
  return undefined;
}
```
Replace the volume block in `normaliseResin` (the `mlMatch`/`lMatch`/`kgMatch`/`gMatch` lines) with:
```ts
    const volume = parseResinVolumeMl(allText);
```

- [ ] **Step 4: Stop copying list price into `cost`**

Delete the line `if (item.price != null) form.setValue("cost", item.price);` from all three forms.
Verify: `grep -rn 'setValue("cost"' src` → no output.

In `catalog-browser.tsx` replace the price span body:
```tsx
                  {item.price != null && (
                    <span className="shrink-0 text-xs text-muted-foreground" title="Retailer list price — not saved as your paid price">
                      list {item.price.toFixed(2)} {item.currency ?? ""}
                    </span>
                  )}
```

- [ ] **Step 5: Run tests and lint the touched files**

Run: `npm test && npx eslint src/lib/catalog src/components/shared/catalog-browser.tsx "src/app/(app)/paints/_components" "src/app/(app)/filaments/_components" "src/app/(app)/resins/_components"`
Expected: tests pass; no new lint errors.

- [ ] **Step 6: Commit**

```bash
git add src/lib/catalog "src/app/(app)/paints/_components/paint-form.tsx" "src/app/(app)/filaments/_components/filament-form.tsx" "src/app/(app)/resins/_components/resin-form.tsx" src/components/shared/catalog-browser.tsx
git commit -m "fix(catalog): never copy list price into paid cost; stop reading weight as resin volume"
```

---

### Task 5: Migration rehearsal runbook

**Files:**
- Create: `docs/catalogue/MIGRATION-RUNBOOK.md`

- [ ] **Step 1: Write the runbook**

````markdown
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
````

- [ ] **Step 2: Commit**

```bash
git add docs/catalogue/MIGRATION-RUNBOOK.md
git commit -m "docs(catalogue): add migration rehearsal runbook"
```

---

### Task 6: Catalogue schema and migration

**Files:**
- Modify: `prisma/schema.prisma` (new section after the Kickstarter section; `Paint` additions)
- Create: `prisma/migrations/20261209110000_add_catalogue/migration.sql` (generated, then reviewed)

**Interfaces:**
- Produces (Prisma client names used by Tasks 7–12):
  - enums `CatalogueKind { PAINT FILAMENT RESIN SUPPLY }`, `CatalogueStatus { ACTIVE DISCONTINUED UNLISTED }`, `CatalogueSyncStatus { RUNNING SUCCEEDED FAILED }`
  - models `CatalogueSource`, `CatalogueBrand`, `ProductRange`, `CatalogueProduct`, `ProductVariant`, `SourceRecord`, `CatalogueSyncRun` (delegates `prisma.catalogueSource`, `.catalogueBrand`, `.productRange`, `.catalogueProduct`, `.productVariant`, `.sourceRecord`, `.catalogueSyncRun`)
  - `Paint.catalogueVariantId String?`, `Paint.catalogueVariant ProductVariant?`, `Paint.catalogueLinkDismissedAt DateTime?`

- [ ] **Step 1: Add the models**

Append to `prisma/schema.prisma`:
```prisma
// ───────────────────────────────────────
// Global catalogue (shared across users; never edited by users)
// ───────────────────────────────────────

enum CatalogueKind {
  PAINT
  FILAMENT
  RESIN
  SUPPLY
}

enum CatalogueStatus {
  ACTIVE
  DISCONTINUED
  /// No longer present upstream. Kept so links and history survive.
  UNLISTED
}

enum CatalogueSyncStatus {
  RUNNING
  SUCCEEDED
  FAILED
}

model CatalogueSource {
  id          String   @id @default(cuid())
  key         String   @unique @db.VarChar(64)
  name        String   @db.VarChar(128)
  homepage    String?  @db.VarChar(512)
  license     String   @db.VarChar(64)
  attribution String   @db.Text
  enabled     Boolean  @default(true)
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  records SourceRecord[]
  runs    CatalogueSyncRun[]

  @@map("catalogue_sources")
}

model CatalogueBrand {
  id        String   @id @default(cuid())
  slug      String   @unique @db.VarChar(64)
  name      String   @db.VarChar(128)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  ranges   ProductRange[]
  products CatalogueProduct[]

  @@map("catalogue_brands")
}

model ProductRange {
  id           String        @id @default(cuid())
  brandId      String
  kind         CatalogueKind
  slug         String        @db.VarChar(96)
  name         String        @db.VarChar(128)
  line         String?       @db.VarChar(64)
  format       String?       @db.VarChar(32)
  discontinued Boolean       @default(false)
  createdAt    DateTime      @default(now())
  updatedAt    DateTime      @updatedAt

  brand    CatalogueBrand     @relation(fields: [brandId], references: [id], onDelete: Restrict)
  products CatalogueProduct[]

  @@unique([brandId, slug])
  @@map("product_ranges")
}

model CatalogueProduct {
  id        String          @id @default(cuid())
  kind      CatalogueKind
  brandId   String
  rangeId   String?
  name      String          @db.VarChar(160)
  status    CatalogueStatus @default(ACTIVE)
  /// Paint behaviour from the source: opaque, contrast, wash, glaze, ink, primer, varnish, medium, technical.
  paintType String?         @db.VarChar(16)
  metallic  Boolean         @default(false)
  createdAt DateTime        @default(now())
  updatedAt DateTime        @updatedAt

  brand    CatalogueBrand   @relation(fields: [brandId], references: [id], onDelete: Restrict)
  range    ProductRange?    @relation(fields: [rangeId], references: [id], onDelete: SetNull)
  variants ProductVariant[]

  @@index([kind, brandId])
  @@index([rangeId])
  @@index([name])
  @@map("catalogue_products")
}

model ProductVariant {
  id         String          @id @default(cuid())
  productId  String
  /// Null for single-variant products (most paints).
  label      String?         @db.VarChar(128)
  code       String?         @db.VarChar(64)
  gtin       String?         @db.VarChar(14)
  colorHex   String?         @db.VarChar(7)
  volumeMl   Float?
  netWeightG Float?
  status     CatalogueStatus @default(ACTIVE)
  createdAt  DateTime        @default(now())
  updatedAt  DateTime        @updatedAt

  product       CatalogueProduct @relation(fields: [productId], references: [id], onDelete: Restrict)
  sourceRecords SourceRecord[]
  paints        Paint[]

  @@index([productId])
  @@index([gtin])
  @@map("product_variants")
}

model SourceRecord {
  id           String    @id @default(cuid())
  sourceId     String
  externalId   String    @db.VarChar(191)
  variantId    String
  /// sha256 of the normalised record; equal hash = unchanged.
  contentHash  String    @db.VarChar(64)
  payload      Json
  firstSeenAt  DateTime  @default(now())
  lastSeenAt   DateTime
  missingSince DateTime?

  source  CatalogueSource @relation(fields: [sourceId], references: [id], onDelete: Restrict)
  variant ProductVariant  @relation(fields: [variantId], references: [id], onDelete: Restrict)

  @@unique([sourceId, externalId])
  @@index([variantId])
  @@map("catalogue_source_records")
}

model CatalogueSyncRun {
  id           String              @id @default(cuid())
  sourceId     String
  status       CatalogueSyncStatus @default(RUNNING)
  trigger      String              @db.VarChar(16)
  dryRun       Boolean             @default(false)
  upstreamRef  String?             @db.VarChar(64)
  startedAt    DateTime            @default(now())
  finishedAt   DateTime?
  created      Int                 @default(0)
  updated      Int                 @default(0)
  unchanged    Int                 @default(0)
  unlisted     Int                 @default(0)
  skipped      Int                 @default(0)
  errorMessage String?             @db.Text

  source CatalogueSource @relation(fields: [sourceId], references: [id], onDelete: Restrict)

  @@index([sourceId, startedAt])
  @@index([status])
  @@map("catalogue_sync_runs")
}
```

In `model Paint` add after `archived`:
```prisma
  /// Optional link to the global catalogue. Catalogue sync never writes Paint fields.
  catalogueVariantId       String?
  /// Set when the owner skipped catalogue matching for this paint.
  catalogueLinkDismissedAt DateTime?
```
and with the relations:
```prisma
  catalogueVariant ProductVariant? @relation(fields: [catalogueVariantId], references: [id], onDelete: SetNull)
```
and with the indexes:
```prisma
  @@index([catalogueVariantId])
```

- [ ] **Step 2: Validate and generate**

Run: `npx prisma validate && npx prisma generate`
Expected: "The schema … is valid"; client generated.

- [ ] **Step 3: Generate the migration SQL from the diff**

```bash
mkdir -p prisma/migrations/20261209110000_add_catalogue
# Scratch DB must already have every earlier migration applied (Task 2 Step 6).
DATABASE_URL=$SCRATCH_DB npx prisma migrate deploy
DATABASE_URL=$SCRATCH_DB npx prisma migrate diff \
  --from-config-datasource --to-schema prisma/schema.prisma \
  --script -o prisma/migrations/20261209110000_add_catalogue/migration.sql
```

- [ ] **Step 4: Review the SQL by hand**

Open the file. It must contain only `CREATE TYPE`, `CREATE TABLE`, `CREATE INDEX`/`CREATE UNIQUE INDEX`, `ALTER TABLE "Paint" ADD COLUMN …` (two nullable columns) and `ADD CONSTRAINT … FOREIGN KEY`. Reject (and fix the schema) if it contains `DROP`, `ALTER COLUMN … TYPE`, `SET NOT NULL` on an existing table, or touches any table other than `Paint`. Add a header comment:
```sql
-- Catalogue v2: global catalogue tables + optional Paint → variant link.
-- Additive only: new enums/tables, two nullable columns on "Paint".
```

- [ ] **Step 5: Apply on the scratch DB and confirm no drift**

```bash
DATABASE_URL=$SCRATCH_DB npx prisma migrate deploy
DATABASE_URL=$SCRATCH_DB npx prisma migrate diff \
  --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```
Expected: deploy applies 1 migration; diff exit code 0.

- [ ] **Step 6: Type-check the app**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: no errors. (`tsc` with `noEmit` writes nothing except `tsconfig.tsbuildinfo`; restore it with `git checkout tsconfig.tsbuildinfo` if it changes.)

- [ ] **Step 7: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261209110000_add_catalogue
git commit -m "feat(catalogue): add additive catalogue schema and Paint link column"
```

---

### Task 7: Paintdex parsing, normalisation and import planning (worker, pure)

**Files:**
- Create: `worker/src/catalogue/paintdex/schema.ts`
- Create: `worker/src/catalogue/normalise.ts`
- Create: `worker/src/catalogue/plan.ts`
- Test: `worker/src/catalogue/paintdex/schema.test.ts`, `worker/src/catalogue/normalise.test.ts`, `worker/src/catalogue/plan.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // paintdex/schema.ts
  export const PAINTDEX_TYPES: readonly ["opaque","contrast","wash","glaze","ink","primer","varnish","medium","technical"];
  export type PaintdexType = (typeof PAINTDEX_TYPES)[number];
  export interface PaintdexPaint { id: string; name: string; brand: string; range: string; type: PaintdexType; hex: string; code: string | null; discontinued: boolean; metallic: boolean }
  export interface PaintdexRange { brand: string; name: string; slug: string; line: string | null; format: string | null; discontinued: boolean }
  export interface ParseResult { paints: PaintdexPaint[]; errors: { file: string; id: string | null; message: string }[] }
  export function parsePaintdexFile(raw: unknown, file: string): ParseResult;
  export function parsePaintdexRanges(raw: unknown): PaintdexRange[];
  // normalise.ts
  export function slugify(s: string): string;
  export interface NormalisedPaint { externalId: string; brandName: string; brandSlug: string; rangeName: string; rangeSlug: string; name: string; paintType: PaintdexType; metallic: boolean; discontinued: boolean; colorHex: string; code: string | null; contentHash: string }
  export function normalisePaintdexPaint(p: PaintdexPaint, rangeSlugs: Map<string, string>): NormalisedPaint;
  // plan.ts
  export interface ExistingRecord { externalId: string; contentHash: string; missingSince: Date | null }
  export interface ImportPlan<T> { create: T[]; update: T[]; unchanged: string[]; missing: string[] }
  export class ImportGuardError extends Error {}
  export function planImport<T extends { externalId: string; contentHash: string }>(incoming: T[], existing: ExistingRecord[], opts?: { keep?: Set<string>; minRatio?: number }): ImportPlan<T>;
  ```

- [ ] **Step 1: Write the failing tests**

`worker/src/catalogue/paintdex/schema.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { parsePaintdexFile, parsePaintdexRanges } from "./schema.js";

const good = { id: "army-painter-abomination-gore", name: "Abomination Gore", brand: "Army Painter", range: "Warpaints", type: "opaque", hex: "#A32F26", code: "WP1401", discontinued: false };

describe("parsePaintdexFile", () => {
  it("accepts a valid record and defaults metallic to false", () => {
    const r = parsePaintdexFile([good], "army-painter.json");
    expect(r.errors).toEqual([]);
    expect(r.paints).toEqual([{ ...good, metallic: false }]);
  });

  it("skips an invalid record and reports it with its id", () => {
    const r = parsePaintdexFile([good, { ...good, id: "bad-one", hex: "red" }], "f.json");
    expect(r.paints).toHaveLength(1);
    expect(r.errors).toEqual([{ file: "f.json", id: "bad-one", message: expect.stringContaining("hex") }]);
  });

  it("rejects unknown types", () => {
    const r = parsePaintdexFile([{ ...good, type: "glitter" }], "f.json");
    expect(r.paints).toHaveLength(0);
    expect(r.errors[0].message).toMatch(/type/);
  });

  it("reports a non-array file as one error", () => {
    const r = parsePaintdexFile({ nope: true }, "f.json");
    expect(r.paints).toEqual([]);
    expect(r.errors).toEqual([{ file: "f.json", id: null, message: "file is not a JSON array" }]);
  });
});

describe("parsePaintdexRanges", () => {
  it("flattens brand → range map", () => {
    const ranges = parsePaintdexRanges({
      ranges: { "Army Painter": { Warpaints: { slug: "warpaints", line: "warpaints", format: "brush", defaultType: "opaque" } } },
      exceptions: {},
    });
    expect(ranges).toEqual([{ brand: "Army Painter", name: "Warpaints", slug: "warpaints", line: "warpaints", format: "brush", discontinued: false }]);
  });

  it("throws when the ranges object is missing", () => {
    expect(() => parsePaintdexRanges({})).toThrow(/ranges/);
  });
});
```

`worker/src/catalogue/normalise.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { slugify, normalisePaintdexPaint } from "./normalise.js";
import type { PaintdexPaint } from "./paintdex/schema.js";

const paint: PaintdexPaint = { id: "army-painter-abomination-gore", name: "Abomination Gore", brand: "Army Painter", range: "Warpaints", type: "opaque", hex: "#A32F26", code: "WP1401", discontinued: false, metallic: false };
const slugs = new Map([["Army Painter|Warpaints", "warpaints"]]);

describe("slugify", () => {
  it("lowercases and hyphenates", () => expect(slugify("Scale 75")).toBe("scale-75"));
  it("strips accents and punctuation", () => expect(slugify("Coat d'Armes")).toBe("coat-d-armes"));
});

describe("normalisePaintdexPaint", () => {
  it("maps fields and uses the range slug from ranges.json", () => {
    const n = normalisePaintdexPaint(paint, slugs);
    expect(n).toMatchObject({ externalId: paint.id, brandSlug: "army-painter", rangeSlug: "warpaints", rangeName: "Warpaints", paintType: "opaque", colorHex: "#A32F26", code: "WP1401" });
    expect(n.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("falls back to a slug of the range name when ranges.json lacks it", () => {
    expect(normalisePaintdexPaint({ ...paint, range: "New Line" }, slugs).rangeSlug).toBe("new-line");
  });

  it("hash is stable and changes when content changes", () => {
    const a = normalisePaintdexPaint(paint, slugs).contentHash;
    expect(normalisePaintdexPaint({ ...paint }, slugs).contentHash).toBe(a);
    expect(normalisePaintdexPaint({ ...paint, hex: "#000000" }, slugs).contentHash).not.toBe(a);
  });
});
```

`worker/src/catalogue/plan.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { planImport, ImportGuardError } from "./plan.js";

const rec = (externalId: string, contentHash = "h") => ({ externalId, contentHash });
const ex = (externalId: string, contentHash = "h", missingSince: Date | null = null) => ({ externalId, contentHash, missingSince });

describe("planImport", () => {
  it("classifies create / update / unchanged / missing", () => {
    const p = planImport([rec("a"), rec("b", "new"), rec("c")], [ex("b"), ex("c"), ex("d")]);
    expect(p.create.map((r) => r.externalId)).toEqual(["a"]);
    expect(p.update.map((r) => r.externalId)).toEqual(["b"]);
    expect(p.unchanged).toEqual(["c"]);
    expect(p.missing).toEqual(["d"]);
  });

  it("re-lists a previously missing record even when its hash is unchanged", () => {
    const p = planImport([rec("a")], [ex("a", "h", new Date())]);
    expect(p.update.map((r) => r.externalId)).toEqual(["a"]);
    expect(p.unchanged).toEqual([]);
  });

  it("does not re-mark records that are already missing", () => {
    const p = planImport([rec("a")], [ex("a"), ex("z", "h", new Date())]);
    expect(p.missing).toEqual([]);
  });

  it("never marks kept ids (invalid upstream records) as missing", () => {
    const p = planImport([rec("a")], [ex("a"), ex("bad")], { keep: new Set(["bad"]) });
    expect(p.missing).toEqual([]);
  });

  it("refuses a snapshot far smaller than what we hold", () => {
    const existing = Array.from({ length: 200 }, (_, i) => ex(`p${i}`));
    const incoming = Array.from({ length: 50 }, (_, i) => rec(`p${i}`));
    expect(() => planImport(incoming, existing)).toThrow(ImportGuardError);
  });

  it("allows small catalogues to shrink (guard only applies at >= 100 active)", () => {
    const p = planImport([rec("a")], [ex("a"), ex("b"), ex("c")]);
    expect(p.missing).toEqual(["b", "c"]);
  });

  it("refuses duplicate external ids in the snapshot", () => {
    expect(() => planImport([rec("a"), rec("a")], [])).toThrow(/duplicate/);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd worker && npx vitest run src/catalogue` — Expected: FAIL (modules missing).

- [ ] **Step 3: Implement `paintdex/schema.ts`**

```ts
export const PAINTDEX_TYPES = ["opaque", "contrast", "wash", "glaze", "ink", "primer", "varnish", "medium", "technical"] as const;
export type PaintdexType = (typeof PAINTDEX_TYPES)[number];

export interface PaintdexPaint {
  id: string;
  name: string;
  brand: string;
  range: string;
  type: PaintdexType;
  hex: string;
  code: string | null;
  discontinued: boolean;
  metallic: boolean;
}

export interface PaintdexRange {
  brand: string;
  name: string;
  slug: string;
  line: string | null;
  format: string | null;
  discontinued: boolean;
}

export interface ParseError {
  file: string;
  id: string | null;
  message: string;
}

export interface ParseResult {
  paints: PaintdexPaint[];
  errors: ParseError[];
}

const ID_RE = /^[a-z0-9-]{1,191}$/;
const HEX_RE = /^#[0-9A-F]{6}$/;

function str(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim().length > 0 && v.length <= max ? v.trim() : null;
}

/** Validate one paint record. Returns the paint or a reason it was rejected. */
function parsePaint(raw: unknown): PaintdexPaint | string {
  if (typeof raw !== "object" || raw === null) return "record is not an object";
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !ID_RE.test(r.id)) return "invalid id";
  const name = str(r.name, 160);
  if (!name) return "invalid name";
  const brand = str(r.brand, 128);
  if (!brand) return "invalid brand";
  const range = str(r.range, 128);
  if (!range) return "invalid range";
  if (!PAINTDEX_TYPES.includes(r.type as PaintdexType)) return `invalid type ${String(r.type)}`;
  if (typeof r.hex !== "string" || !HEX_RE.test(r.hex)) return "invalid hex";
  const code = r.code == null ? null : str(r.code, 64);
  if (r.code != null && code === null) return "invalid code";
  return {
    id: r.id,
    name,
    brand,
    range,
    type: r.type as PaintdexType,
    hex: r.hex,
    code,
    discontinued: r.discontinued === true,
    metallic: r.metallic === true,
  };
}

export function parsePaintdexFile(raw: unknown, file: string): ParseResult {
  if (!Array.isArray(raw)) return { paints: [], errors: [{ file, id: null, message: "file is not a JSON array" }] };
  const paints: PaintdexPaint[] = [];
  const errors: ParseError[] = [];
  for (const item of raw) {
    const parsed = parsePaint(item);
    if (typeof parsed === "string") {
      const id = typeof (item as { id?: unknown })?.id === "string" ? (item as { id: string }).id : null;
      errors.push({ file, id, message: parsed });
    } else {
      paints.push(parsed);
    }
  }
  return { paints, errors };
}

export function parsePaintdexRanges(raw: unknown): PaintdexRange[] {
  const ranges = (raw as { ranges?: unknown })?.ranges;
  if (typeof ranges !== "object" || ranges === null) throw new Error("ranges.json: missing 'ranges' object");
  const out: PaintdexRange[] = [];
  for (const [brand, byName] of Object.entries(ranges as Record<string, unknown>)) {
    if (typeof byName !== "object" || byName === null) continue;
    for (const [name, def] of Object.entries(byName as Record<string, Record<string, unknown>>)) {
      const slug = typeof def?.slug === "string" ? def.slug : null;
      if (!slug) continue;
      out.push({
        brand,
        name,
        slug,
        line: typeof def.line === "string" ? def.line : null,
        format: typeof def.format === "string" ? def.format : null,
        discontinued: def.discontinued === true,
      });
    }
  }
  return out;
}
```

- [ ] **Step 4: Implement `normalise.ts`**

```ts
import { createHash } from "node:crypto";
import type { PaintdexPaint, PaintdexType } from "./paintdex/schema.js";

export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface NormalisedPaint {
  externalId: string;
  brandName: string;
  brandSlug: string;
  rangeName: string;
  rangeSlug: string;
  name: string;
  paintType: PaintdexType;
  metallic: boolean;
  discontinued: boolean;
  colorHex: string;
  code: string | null;
  contentHash: string;
}

/** `rangeSlugs` is keyed by `${brand}|${rangeName}` from ranges.json. */
export function normalisePaintdexPaint(p: PaintdexPaint, rangeSlugs: Map<string, string>): NormalisedPaint {
  const base = {
    externalId: p.id,
    brandName: p.brand,
    brandSlug: slugify(p.brand),
    rangeName: p.range,
    rangeSlug: rangeSlugs.get(`${p.brand}|${p.range}`) ?? slugify(p.range),
    name: p.name,
    paintType: p.type,
    metallic: p.metallic,
    discontinued: p.discontinued,
    colorHex: p.hex,
    code: p.code,
  };
  const contentHash = createHash("sha256").update(JSON.stringify(base)).digest("hex");
  return { ...base, contentHash };
}
```

- [ ] **Step 5: Implement `plan.ts`**

```ts
export interface ExistingRecord {
  externalId: string;
  contentHash: string;
  missingSince: Date | null;
}

export interface ImportPlan<T> {
  create: T[];
  update: T[];
  unchanged: string[];
  missing: string[];
}

export class ImportGuardError extends Error {}

/** Below this many active records the shrink guard is skipped. */
const GUARD_MIN_ACTIVE = 100;

/**
 * Pure diff between an upstream snapshot and what we already hold.
 * Refuses (throws) rather than marking large parts of the catalogue missing.
 */
export function planImport<T extends { externalId: string; contentHash: string }>(
  incoming: T[],
  existing: ExistingRecord[],
  opts: { keep?: Set<string>; minRatio?: number } = {},
): ImportPlan<T> {
  const keep = opts.keep ?? new Set<string>();
  const minRatio = opts.minRatio ?? 0.5;

  const seen = new Set<string>();
  for (const r of incoming) {
    if (seen.has(r.externalId)) throw new ImportGuardError(`duplicate external id in snapshot: ${r.externalId}`);
    seen.add(r.externalId);
  }

  const active = existing.filter((e) => e.missingSince === null);
  if (active.length >= GUARD_MIN_ACTIVE && incoming.length < active.length * minRatio) {
    throw new ImportGuardError(
      `snapshot has ${incoming.length} records but ${active.length} are active; refusing to mark the rest missing`,
    );
  }

  const byId = new Map(existing.map((e) => [e.externalId, e]));
  const plan: ImportPlan<T> = { create: [], update: [], unchanged: [], missing: [] };

  for (const r of incoming) {
    const e = byId.get(r.externalId);
    if (!e) plan.create.push(r);
    else if (e.contentHash !== r.contentHash || e.missingSince !== null) plan.update.push(r);
    else plan.unchanged.push(r.externalId);
  }
  for (const e of active) {
    if (!seen.has(e.externalId) && !keep.has(e.externalId)) plan.missing.push(e.externalId);
  }
  return plan;
}
```

- [ ] **Step 6: Run tests**

Run: `cd worker && npx vitest run src/catalogue` — Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add worker/src/catalogue
git commit -m "feat(worker): parse, normalise and plan Paintdex imports"
```

---

### Task 8: Paintdex snapshot fetcher (worker)

**Files:**
- Create: `worker/src/catalogue/paintdex/fetch.ts`
- Test: `worker/src/catalogue/paintdex/fetch.test.ts`

**Interfaces:**
- Consumes: `parsePaintdexFile`, `parsePaintdexRanges`, `ParseError`, `PaintdexPaint`, `PaintdexRange` (Task 7).
- Produces:
  ```ts
  export interface PaintdexSnapshot { ref: string; paints: PaintdexPaint[]; ranges: PaintdexRange[]; errors: ParseError[] }
  export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
  export async function fetchPaintdexSnapshot(fetchImpl?: FetchLike): Promise<PaintdexSnapshot>;
  ```

- [ ] **Step 1: Write the failing test**

`worker/src/catalogue/paintdex/fetch.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { fetchPaintdexSnapshot, type FetchLike } from "./fetch.js";

const SHA = "a".repeat(40);
const paint = { id: "army-painter-x", name: "X", brand: "Army Painter", range: "Warpaints", type: "opaque", hex: "#000000", code: null, discontinued: false };

function fakeFetch(routes: Record<string, unknown | number>): FetchLike {
  return async (url) => {
    const body = routes[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    if (typeof body === "number") return new Response("err", { status: body });
    return new Response(JSON.stringify(body), { status: 200 });
  };
}

const base = {
  "https://api.github.com/repos/s10-steve/paintdex/commits/main": { sha: SHA },
  [`https://api.github.com/repos/s10-steve/paintdex/contents/data/paints?ref=${SHA}`]: [
    { name: "army-painter.json", type: "file" },
    { name: "README.md", type: "file" },
  ],
  [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: [paint],
  [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/ranges.json`]: {
    ranges: { "Army Painter": { Warpaints: { slug: "warpaints" } } },
  },
};

describe("fetchPaintdexSnapshot", () => {
  it("downloads every brand file at one pinned commit", async () => {
    const snap = await fetchPaintdexSnapshot(fakeFetch(base));
    expect(snap.ref).toBe(SHA);
    expect(snap.paints.map((p) => p.id)).toEqual(["army-painter-x"]);
    expect(snap.ranges).toHaveLength(1);
    expect(snap.errors).toEqual([]);
  });

  it("fails the whole snapshot when one brand file fails", async () => {
    const routes = { ...base, [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: 503 };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/HTTP 503/);
  });

  it("rejects a malformed commit sha", async () => {
    const routes = { ...base, "https://api.github.com/repos/s10-steve/paintdex/commits/main": { sha: "../../x" } };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/commit/);
  });

  it("fails when no brand files are listed", async () => {
    const routes = { ...base, [`https://api.github.com/repos/s10-steve/paintdex/contents/data/paints?ref=${SHA}`]: [] };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/no paint files/);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd worker && npx vitest run src/catalogue/paintdex/fetch.test.ts` — Expected: FAIL (module missing).

- [ ] **Step 3: Implement `paintdex/fetch.ts`**

```ts
import { parsePaintdexFile, parsePaintdexRanges, type PaintdexPaint, type PaintdexRange, type ParseError } from "./schema.js";

const REPO = "s10-steve/paintdex";
const API = `https://api.github.com/repos/${REPO}`;
const RAW = `https://raw.githubusercontent.com/${REPO}`;
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 5 * 1024 * 1024;
const FILE_RE = /^[a-z0-9-]+\.json$/;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface PaintdexSnapshot {
  ref: string;
  paints: PaintdexPaint[];
  ranges: PaintdexRange[];
  errors: ParseError[];
}

async function getJson(fetchImpl: FetchLike, url: string): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: { "User-Agent": "DragonsStash-catalogue-sync", Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error(`${url} → response larger than ${MAX_BYTES} bytes`);
  return JSON.parse(text);
}

/**
 * Download one consistent Paintdex snapshot: resolve `main` to a commit and
 * read every file at that commit. Any HTTP failure aborts the whole snapshot,
 * so a partial download can never look like paints disappearing upstream.
 */
export async function fetchPaintdexSnapshot(fetchImpl: FetchLike = fetch): Promise<PaintdexSnapshot> {
  const commit = (await getJson(fetchImpl, `${API}/commits/main`)) as { sha?: unknown };
  if (typeof commit.sha !== "string" || !/^[0-9a-f]{40}$/.test(commit.sha)) {
    throw new Error("Paintdex: unexpected commit response");
  }
  const ref = commit.sha;

  const listing = await getJson(fetchImpl, `${API}/contents/data/paints?ref=${ref}`);
  if (!Array.isArray(listing)) throw new Error("Paintdex: unexpected directory listing");
  const files = listing
    .filter((f): f is { name: string; type: string } => typeof f?.name === "string" && f.type === "file")
    .map((f) => f.name)
    .filter((name) => FILE_RE.test(name));
  if (files.length === 0) throw new Error("Paintdex: no paint files listed");

  const paints: PaintdexPaint[] = [];
  const errors: ParseError[] = [];
  for (const file of files) {
    const parsed = parsePaintdexFile(await getJson(fetchImpl, `${RAW}/${ref}/data/paints/${file}`), file);
    paints.push(...parsed.paints);
    errors.push(...parsed.errors);
  }

  const ranges = parsePaintdexRanges(await getJson(fetchImpl, `${RAW}/${ref}/data/ranges.json`));
  return { ref, paints, ranges, errors };
}
```

- [ ] **Step 4: Run tests**

Run: `cd worker && npx vitest run src/catalogue` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add worker/src/catalogue/paintdex/fetch.ts worker/src/catalogue/paintdex/fetch.test.ts
git commit -m "feat(worker): fetch a pinned Paintdex snapshot"
```

---

### Task 9: Sync runner, DB apply, lock, pg_notify trigger and daily schedule (worker)

**Files:**
- Create: `worker/src/catalogue/apply.ts`
- Create: `worker/src/catalogue/run.ts`
- Create: `worker/src/catalogue/payload.ts`
- Create: `worker/src/catalogue/schedule.ts`
- Create: `worker/src/catalogue/cli.ts`
- Modify: `worker/src/fetch-listener.ts` (LISTEN `catalogue_sync`)
- Modify: `worker/src/index.ts` (start/stop the catalogue scheduler)
- Test: `worker/src/catalogue/payload.test.ts`, `worker/src/catalogue/schedule.test.ts`, `worker/src/catalogue/run.test.ts`

**Interfaces:**
- Consumes: Tasks 6–8; `tryAcquireLock(key: string): Promise<boolean>`, `releaseLock(key: string): Promise<void>` from `worker/src/db/locks.ts`; `db` from `worker/src/db/client.ts`; `childLogger` from `worker/src/util/logger.ts`.
- Produces:
  ```ts
  // payload.ts
  export type CatalogueSyncRequest = { sourceKey: "paintdex"; dryRun: boolean };
  export function parseCatalogueSyncPayload(payload: string): { ok: true; request: CatalogueSyncRequest } | { ok: false; error: string };
  // schedule.ts
  export const CATALOGUE_SYNC_INTERVAL_MS: number; // 24h
  export function isSyncDue(lastSuccessAt: Date | null, now: Date, intervalMs?: number): boolean;
  export function startCatalogueScheduler(): void;
  export function stopCatalogueScheduler(): void;
  // run.ts
  export const PAINTDEX_SOURCE: { key: "paintdex"; name: string; homepage: string; license: string; attribution: string };
  export type SyncTrigger = "schedule" | "manual";
  export interface SyncResult { status: "SUCCEEDED" | "FAILED" | "SKIPPED"; runId?: string; error?: string }
  export async function runPaintdexSync(opts: { trigger: SyncTrigger; dryRun: boolean }, deps?: { fetchSnapshot?: () => Promise<PaintdexSnapshot> }): Promise<SyncResult>;
  // apply.ts
  export interface ApplyCounts { created: number; updated: number; unchanged: number; unlisted: number }
  export async function applyPaintImport(tx: Prisma.TransactionClient, args: { sourceId: string; plan: ImportPlan<NormalisedPaint>; ranges: PaintdexRange[]; now: Date }): Promise<ApplyCounts>;
  ```
- pg_notify contract (used by Task 11): channel `catalogue_sync`, payload JSON `{"sourceKey":"paintdex","dryRun":false}`.

- [ ] **Step 1: Write the failing tests**

`worker/src/catalogue/payload.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { parseCatalogueSyncPayload } from "./payload.js";

describe("parseCatalogueSyncPayload", () => {
  it("accepts a paintdex request", () => {
    expect(parseCatalogueSyncPayload('{"sourceKey":"paintdex","dryRun":true}')).toEqual({ ok: true, request: { sourceKey: "paintdex", dryRun: true } });
  });
  it("defaults dryRun to false", () => {
    expect(parseCatalogueSyncPayload('{"sourceKey":"paintdex"}')).toEqual({ ok: true, request: { sourceKey: "paintdex", dryRun: false } });
  });
  it("rejects unknown sources", () => {
    expect(parseCatalogueSyncPayload('{"sourceKey":"brushforge"}').ok).toBe(false);
  });
  it("rejects malformed JSON", () => {
    expect(parseCatalogueSyncPayload("{").ok).toBe(false);
  });
});
```

`worker/src/catalogue/schedule.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {}, pool: {} }));

import { isSyncDue } from "./schedule.js";

const now = new Date("2026-12-09T12:00:00Z");
const h = (n: number) => new Date(now.getTime() - n * 3_600_000);

describe("isSyncDue", () => {
  it("is due when there has never been a successful sync", () => expect(isSyncDue(null, now)).toBe(true));
  it("is not due 23h after the last success", () => expect(isSyncDue(h(23), now)).toBe(false));
  it("is due 24h after the last success", () => expect(isSyncDue(h(24), now)).toBe(true));
});
```

`worker/src/catalogue/run.test.ts`:
```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

// vi.mock factories are hoisted above imports; shared mocks must come from vi.hoisted.
const { db, tryAcquireLock, releaseLock } = vi.hoisted(() => ({
  db: {
    catalogueSource: { upsert: vi.fn() },
    catalogueSyncRun: { create: vi.fn(), update: vi.fn() },
    sourceRecord: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
  tryAcquireLock: vi.fn(),
  releaseLock: vi.fn(),
}));
vi.mock("../db/client.js", () => ({ db, pool: {} }));
vi.mock("../db/locks.js", () => ({ tryAcquireLock, releaseLock }));

import { runPaintdexSync } from "./run.js";

const paint = { id: "army-painter-x", name: "X", brand: "Army Painter", range: "Warpaints", type: "opaque" as const, hex: "#000000", code: null, discontinued: false, metallic: false };
const snapshot = { ref: "a".repeat(40), paints: [paint], ranges: [], errors: [] };

beforeEach(() => {
  vi.clearAllMocks();
  db.catalogueSource.upsert.mockResolvedValue({ id: "src-1" });
  db.catalogueSyncRun.create.mockResolvedValue({ id: "run-1" });
  db.sourceRecord.findMany.mockResolvedValue([]);
});

describe("runPaintdexSync", () => {
  it("skips without creating a run when another sync holds the lock", async () => {
    tryAcquireLock.mockResolvedValue(false);
    const res = await runPaintdexSync({ trigger: "manual", dryRun: false }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SKIPPED");
    expect(db.catalogueSyncRun.create).not.toHaveBeenCalled();
  });

  it("dry run records counts but writes no catalogue rows", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const res = await runPaintdexSync({ trigger: "manual", dryRun: true }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SUCCEEDED");
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "SUCCEEDED", created: 1, updated: 0 }) }),
    );
    expect(releaseLock).toHaveBeenCalledWith("catalogue:paintdex");
  });

  it("marks the run FAILED and releases the lock when the fetch throws", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const res = await runPaintdexSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => { throw new Error("HTTP 503"); } });
    expect(res).toMatchObject({ status: "FAILED", error: "HTTP 503" });
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", errorMessage: "HTTP 503" }) }),
    );
    expect(releaseLock).toHaveBeenCalledWith("catalogue:paintdex");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd worker && npx vitest run src/catalogue` — Expected: FAIL (modules missing).

- [ ] **Step 3: Implement `payload.ts`**

```ts
export type CatalogueSyncRequest = { sourceKey: "paintdex"; dryRun: boolean };

export function parseCatalogueSyncPayload(
  payload: string,
): { ok: true; request: CatalogueSyncRequest } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return { ok: false, error: "payload is not JSON" };
  }
  const r = raw as { sourceKey?: unknown; dryRun?: unknown };
  if (r?.sourceKey !== "paintdex") return { ok: false, error: `unknown source ${String(r?.sourceKey)}` };
  return { ok: true, request: { sourceKey: "paintdex", dryRun: r.dryRun === true } };
}
```

- [ ] **Step 4: Implement `apply.ts`**

```ts
import type { Prisma } from "@prisma/client";
import type { ImportPlan } from "./plan.js";
import type { NormalisedPaint } from "./normalise.js";
import type { PaintdexRange } from "./paintdex/schema.js";
import { slugify } from "./normalise.js";

export interface ApplyCounts {
  created: number;
  updated: number;
  unchanged: number;
  unlisted: number;
}

function statusOf(p: NormalisedPaint) {
  return p.discontinued ? ("DISCONTINUED" as const) : ("ACTIVE" as const);
}

/** Upsert brands and ranges; returns lookups keyed by brand slug and `${brandSlug}|${rangeSlug}`. */
async function ensureBrandsAndRanges(
  tx: Prisma.TransactionClient,
  paints: NormalisedPaint[],
  ranges: PaintdexRange[],
) {
  const brandIds = new Map<string, string>();
  for (const name of new Set(paints.map((p) => p.brandName))) {
    const slug = slugify(name);
    const b = await tx.catalogueBrand.upsert({ where: { slug }, create: { slug, name }, update: { name } });
    brandIds.set(slug, b.id);
  }

  const rangeMeta = new Map(ranges.map((r) => [`${slugify(r.brand)}|${r.slug}`, r]));
  const rangeIds = new Map<string, string>();
  const wanted = new Map<string, { brandSlug: string; slug: string; name: string }>();
  for (const p of paints) wanted.set(`${p.brandSlug}|${p.rangeSlug}`, { brandSlug: p.brandSlug, slug: p.rangeSlug, name: p.rangeName });
  for (const [key, r] of wanted) {
    const brandId = brandIds.get(r.brandSlug)!;
    const meta = rangeMeta.get(key);
    const data = { name: r.name, line: meta?.line ?? null, format: meta?.format ?? null, discontinued: meta?.discontinued ?? false };
    const row = await tx.productRange.upsert({
      where: { brandId_slug: { brandId, slug: r.slug } },
      create: { brandId, slug: r.slug, kind: "PAINT", ...data },
      update: data,
    });
    rangeIds.set(key, row.id);
  }
  return { brandIds, rangeIds };
}

/**
 * Apply a planned import. Only catalogue tables are written; user inventory is
 * never touched. Nothing is deleted: records missing upstream become UNLISTED.
 */
export async function applyPaintImport(
  tx: Prisma.TransactionClient,
  args: { sourceId: string; plan: ImportPlan<NormalisedPaint>; ranges: PaintdexRange[]; now: Date },
): Promise<ApplyCounts> {
  const { sourceId, plan, ranges, now } = args;
  const touched = [...plan.create, ...plan.update];
  const { brandIds, rangeIds } = await ensureBrandsAndRanges(tx, touched, ranges);

  for (const p of plan.create) {
    const product = await tx.catalogueProduct.create({
      data: {
        kind: "PAINT",
        brandId: brandIds.get(p.brandSlug)!,
        rangeId: rangeIds.get(`${p.brandSlug}|${p.rangeSlug}`) ?? null,
        name: p.name,
        status: statusOf(p),
        paintType: p.paintType,
        metallic: p.metallic,
        variants: { create: { code: p.code, colorHex: p.colorHex, status: statusOf(p) } },
      },
      include: { variants: { select: { id: true } } },
    });
    await tx.sourceRecord.create({
      data: {
        sourceId,
        externalId: p.externalId,
        variantId: product.variants[0].id,
        contentHash: p.contentHash,
        payload: p as unknown as Prisma.InputJsonValue,
        lastSeenAt: now,
      },
    });
  }

  for (const p of plan.update) {
    const record = await tx.sourceRecord.update({
      where: { sourceId_externalId: { sourceId, externalId: p.externalId } },
      data: { contentHash: p.contentHash, payload: p as unknown as Prisma.InputJsonValue, lastSeenAt: now, missingSince: null },
      select: { variantId: true, variant: { select: { productId: true } } },
    });
    await tx.productVariant.update({
      where: { id: record.variantId },
      data: { code: p.code, colorHex: p.colorHex, status: statusOf(p) },
    });
    await tx.catalogueProduct.update({
      where: { id: record.variant.productId },
      data: {
        brandId: brandIds.get(p.brandSlug)!,
        rangeId: rangeIds.get(`${p.brandSlug}|${p.rangeSlug}`) ?? null,
        name: p.name,
        status: statusOf(p),
        paintType: p.paintType,
        metallic: p.metallic,
      },
    });
  }

  if (plan.unchanged.length > 0) {
    await tx.sourceRecord.updateMany({
      where: { sourceId, externalId: { in: plan.unchanged } },
      data: { lastSeenAt: now },
    });
  }

  if (plan.missing.length > 0) {
    const records = await tx.sourceRecord.findMany({
      where: { sourceId, externalId: { in: plan.missing } },
      select: { variantId: true, variant: { select: { productId: true } } },
    });
    await tx.sourceRecord.updateMany({
      where: { sourceId, externalId: { in: plan.missing } },
      data: { missingSince: now },
    });
    await tx.productVariant.updateMany({
      where: { id: { in: records.map((r) => r.variantId) } },
      data: { status: "UNLISTED" },
    });
    await tx.catalogueProduct.updateMany({
      where: { id: { in: records.map((r) => r.variant.productId) } },
      data: { status: "UNLISTED" },
    });
  }

  return { created: plan.create.length, updated: plan.update.length, unchanged: plan.unchanged.length, unlisted: plan.missing.length };
}
```

- [ ] **Step 5: Implement `run.ts`**

```ts
import { db } from "../db/client.js";
import { tryAcquireLock, releaseLock } from "../db/locks.js";
import { childLogger } from "../util/logger.js";
import { fetchPaintdexSnapshot, type PaintdexSnapshot } from "./paintdex/fetch.js";
import { normalisePaintdexPaint } from "./normalise.js";
import { planImport } from "./plan.js";
import { applyPaintImport } from "./apply.js";

const log = childLogger("catalogue");
const LOCK_KEY = "catalogue:paintdex";

export const PAINTDEX_SOURCE = {
  key: "paintdex",
  name: "Paintdex",
  homepage: "https://github.com/s10-steve/paintdex",
  license: "MIT",
  attribution:
    "Paint data from Paintdex (MIT), originally imported from Arcturus5404/miniature-paints (MIT, © 2022 Rick Fleuren / the Miniature Painter Pro team). Brand and product names are trademarks of their owners.",
} as const;

export type SyncTrigger = "schedule" | "manual";

export interface SyncResult {
  status: "SUCCEEDED" | "FAILED" | "SKIPPED";
  runId?: string;
  error?: string;
}

export async function runPaintdexSync(
  opts: { trigger: SyncTrigger; dryRun: boolean },
  deps: { fetchSnapshot?: () => Promise<PaintdexSnapshot> } = {},
): Promise<SyncResult> {
  const fetchSnapshot = deps.fetchSnapshot ?? (() => fetchPaintdexSnapshot());

  if (!(await tryAcquireLock(LOCK_KEY))) {
    log.info({ trigger: opts.trigger }, "Paintdex sync already running — skipping");
    return { status: "SKIPPED" };
  }

  let runId: string | undefined;
  try {
    const { key, ...sourceData } = PAINTDEX_SOURCE;
    const source = await db.catalogueSource.upsert({ where: { key }, create: { key, ...sourceData }, update: sourceData });
    const run = await db.catalogueSyncRun.create({ data: { sourceId: source.id, trigger: opts.trigger, dryRun: opts.dryRun } });
    runId = run.id;

    const snapshot = await fetchSnapshot();
    const rangeSlugs = new Map(snapshot.ranges.map((r) => [`${r.brand}|${r.name}`, r.slug]));
    const incoming = snapshot.paints.map((p) => normalisePaintdexPaint(p, rangeSlugs));
    const keep = new Set(snapshot.errors.map((e) => e.id).filter((id): id is string => id !== null));
    const existing = await db.sourceRecord.findMany({
      where: { sourceId: source.id },
      select: { externalId: true, contentHash: true, missingSince: true },
    });
    const plan = planImport(incoming, existing, { keep });

    let counts = { created: plan.create.length, updated: plan.update.length, unchanged: plan.unchanged.length, unlisted: plan.missing.length };
    if (!opts.dryRun) {
      const now = new Date();
      counts = await db.$transaction((tx) => applyPaintImport(tx, { sourceId: source.id, plan, ranges: snapshot.ranges, now }), {
        timeout: 300_000,
        maxWait: 30_000,
      });
    }

    await db.catalogueSyncRun.update({
      where: { id: run.id },
      data: { status: "SUCCEEDED", finishedAt: new Date(), upstreamRef: snapshot.ref, skipped: snapshot.errors.length, ...counts },
    });
    log.info({ ...counts, skipped: snapshot.errors.length, ref: snapshot.ref, dryRun: opts.dryRun }, "Paintdex sync finished");
    return { status: "SUCCEEDED", runId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error({ err }, "Paintdex sync failed");
    if (runId) {
      await db.catalogueSyncRun
        .update({ where: { id: runId }, data: { status: "FAILED", finishedAt: new Date(), errorMessage: message.slice(0, 2000) } })
        .catch((e) => log.error({ err: e }, "Could not record sync failure"));
    }
    return { status: "FAILED", runId, error: message };
  } finally {
    await releaseLock(LOCK_KEY);
  }
}
```

- [ ] **Step 6: Implement `schedule.ts`**

```ts
import { db } from "../db/client.js";
import { childLogger } from "../util/logger.js";
import { runPaintdexSync } from "./run.js";

const log = childLogger("catalogue-schedule");

export const CATALOGUE_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** How often we check whether a sync is due. */
const CHECK_EVERY_MS = 60 * 60 * 1000;
/** Delay after worker start so startup work finishes first. */
const STARTUP_DELAY_MS = 5 * 60 * 1000;

let timer: NodeJS.Timeout | null = null;

export function isSyncDue(lastSuccessAt: Date | null, now: Date, intervalMs = CATALOGUE_SYNC_INTERVAL_MS): boolean {
  return lastSuccessAt === null || now.getTime() - lastSuccessAt.getTime() >= intervalMs;
}

async function tick(): Promise<void> {
  try {
    const last = await db.catalogueSyncRun.findFirst({
      where: { status: "SUCCEEDED", dryRun: false, source: { key: "paintdex" } },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true },
    });
    if (isSyncDue(last?.startedAt ?? null, new Date())) {
      await runPaintdexSync({ trigger: "schedule", dryRun: false });
    }
  } catch (err) {
    log.error({ err }, "Catalogue schedule tick failed");
  }
}

export function startCatalogueScheduler(): void {
  if (timer) return;
  timer = setTimeout(function loop() {
    void tick().finally(() => {
      if (timer) timer = setTimeout(loop, CHECK_EVERY_MS);
    });
  }, STARTUP_DELAY_MS);
  log.info("Catalogue scheduler started (daily Paintdex sync)");
}

export function stopCatalogueScheduler(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
```

- [ ] **Step 7: Wire the listener and startup**

In `worker/src/fetch-listener.ts`:
- imports: `import { parseCatalogueSyncPayload } from "./catalogue/payload.js";` and `import { runPaintdexSync } from "./catalogue/run.js";`
- after `await pgClient.query("LISTEN backfill_slicer_tags");` add `await pgClient.query("LISTEN catalogue_sync");`
- in the notification `if/else` chain add:
  ```ts
      } else if (msg.channel === "catalogue_sync") {
        handleCatalogueSync(msg.payload ?? "");
  ```
- add `catalogue_sync` to the "Fetch listener started (…)" log string and the doc comment's channel list.
- add the handler near the other handlers:
  ```ts
  function handleCatalogueSync(payload: string): void {
    const parsed = parseCatalogueSyncPayload(payload);
    if (!parsed.ok) {
      log.warn({ error: parsed.error }, "Ignoring catalogue_sync notification");
      return;
    }
    // Not under the TDLib mutex: catalogue sync never touches Telegram.
    void runPaintdexSync({ trigger: "manual", dryRun: parsed.request.dryRun });
  }
  ```

In `worker/src/index.ts`: import `{ startCatalogueScheduler, stopCatalogueScheduler } from "./catalogue/schedule.js"`; call `startCatalogueScheduler();` after `await startScheduler();`; call `stopCatalogueScheduler();` in `shutdown` right after `stopFetchListener();`.

- [ ] **Step 8: Add the manual CLI**

`worker/src/catalogue/cli.ts`:
```ts
/** Manual run: `DATABASE_URL=… npx tsx src/catalogue/cli.ts [--dry-run]` */
import { runPaintdexSync } from "./run.js";
import { db, pool } from "../db/client.js";

const dryRun = process.argv.includes("--dry-run");
const result = await runPaintdexSync({ trigger: "manual", dryRun });
console.log(JSON.stringify(result));
await db.$disconnect();
await pool.end();
process.exit(result.status === "FAILED" ? 1 : 0);
```

- [ ] **Step 9: Run unit tests and type-check**

Run: `cd worker && npx vitest run src/catalogue && npx tsc --noEmit`
Expected: all catalogue tests pass; tsc clean. (Full worker suite: `WORKER_TEMP_DIR=$(mktemp -d) npm test` — expect all 151+ pass.)

- [ ] **Step 10: Real sync against the scratch DB**

```bash
cd worker
DATABASE_URL=$SCRATCH_DB npx prisma generate --schema ../prisma/schema.prisma
DATABASE_URL=$SCRATCH_DB npx tsx src/catalogue/cli.ts --dry-run
DATABASE_URL=$SCRATCH_DB npx tsx src/catalogue/cli.ts
DATABASE_URL=$SCRATCH_DB npx tsx src/catalogue/cli.ts
docker exec ds-scratch-pg psql -U scratch -d dragonsstash_scratch -Atc 'SELECT "dryRun", status, created, updated, unchanged, unlisted, skipped FROM catalogue_sync_runs ORDER BY "startedAt"'
docker exec ds-scratch-pg psql -U scratch -d dragonsstash_scratch -Atc 'SELECT (SELECT count(*) FROM catalogue_products), (SELECT count(*) FROM catalogue_brands)'
```
Expected: run 1 dry-run `created≈5400`; run 2 `created≈5400`; run 3 `created=0, updated=0, unchanged≈5400, unlisted=0` (idempotent); ~5,400 products, 11 brands. Paste the actual numbers into the task report.

- [ ] **Step 11: Commit**

```bash
git add worker/src/catalogue worker/src/fetch-listener.ts worker/src/index.ts
git commit -m "feat(worker): daily and on-demand Paintdex catalogue sync"
```

---

### Task 10: DB-backed paint catalogue, Owned badge, paint ↔ variant link

**Files:**
- Create: `src/lib/catalogue/paint-type.ts`
- Create: `src/lib/catalogue/match.ts` (normalisers only here; suggestions added in Task 12)
- Create: `src/lib/catalogue/attribution.ts`
- Create: `src/data/catalogue.queries.ts`
- Modify: `src/types/catalog.types.ts`
- Modify: `src/app/api/catalog/paints/route.ts`
- Modify: `src/components/shared/catalog-browser.tsx`
- Modify: `src/schemas/paint.schema.ts`, `src/app/(app)/paints/actions.ts`, `src/app/(app)/paints/_components/paint-form.tsx`
- Test: `src/lib/catalogue/paint-type.test.ts`, `src/lib/catalogue/match.test.ts`, `src/app/(app)/paints/actions.test.ts`, `src/data/catalogue.queries.test.ts`

**Interfaces:**
- Consumes: Prisma models from Task 6; mocks from Task 1.
- Produces:
  ```ts
  // paint-type.ts
  export function paintTypeToFinish(type: string | null, metallic: boolean): (typeof PAINT_FINISHES)[number];
  // match.ts
  export function normaliseBrand(brand: string): string;
  export function normaliseName(name: string): string;
  // attribution.ts
  export const PAINTDEX_ATTRIBUTION: string;
  // catalogue.queries.ts
  export async function searchCataloguePaints(userId: string, opts: { brand?: string; search?: string; limit?: number }): Promise<{ items: CatalogItem[]; brands: CatalogBrand[] } | null>;
  export async function resolveCatalogueVariantId(input: string | undefined): Promise<{ ok: true; id: string | null } | { ok: false }>;
  // catalog.types.ts additions on CatalogItem
  variantId?: string; owned?: number; status?: "ACTIVE" | "DISCONTINUED" | "UNLISTED"; legacy?: boolean;
  ```

- [ ] **Step 1: Write the failing tests**

`src/lib/catalogue/paint-type.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { paintTypeToFinish } from "./paint-type";

describe("paintTypeToFinish", () => {
  it.each([
    ["opaque", false, "Matte"],
    ["opaque", true, "Metallic"],
    ["contrast", false, "Contrast"],
    ["wash", false, "Wash"],
    ["ink", false, "Ink"],
    ["primer", false, "Primer"],
    ["varnish", false, "Varnish"],
    ["glaze", false, "Other"],
    ["medium", false, "Other"],
    ["technical", false, "Other"],
    [null, false, "Matte"],
  ])("%s (metallic=%s) → %s", (type, metallic, finish) => {
    expect(paintTypeToFinish(type, metallic)).toBe(finish);
  });
});
```

`src/lib/catalogue/match.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { normaliseBrand, normaliseName } from "./match";

describe("normaliseBrand", () => {
  it.each([
    ["Citadel", "warhammer"],
    ["Warhammer", "warhammer"],
    ["The Army Painter", "armypainter"],
    ["Army Painter", "armypainter"],
    ["AMMO by MIG", "mig"],
    ["Mig", "mig"],
    ["P3 (Privateer Press)", "p3"],
    ["Scale75", "scale75"],
    ["Scale 75", "scale75"],
    ["Reaper", "reaper"],
  ])("%s → %s", (input, out) => expect(normaliseBrand(input)).toBe(out));
});

describe("normaliseName", () => {
  it("ignores case, accents, punctuation and spacing", () => {
    expect(normaliseName("Abaddon  Black!")).toBe(normaliseName("abaddon black"));
    expect(normaliseName("Nuln Oil (Gloss)")).toBe("nulnoilgloss");
    expect(normaliseName("Rhinox Hide")).not.toBe(normaliseName("Rhinox Hyde"));
  });
});
```

`src/data/catalogue.queries.test.ts`:
```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { resolveCatalogueVariantId, searchCataloguePaints } from "./catalogue.queries";

beforeEach(() => vi.clearAllMocks());

describe("resolveCatalogueVariantId", () => {
  it("treats empty input as no link", async () => {
    expect(await resolveCatalogueVariantId("")).toEqual({ ok: true, id: null });
    expect(await resolveCatalogueVariantId(undefined)).toEqual({ ok: true, id: null });
  });
  it("accepts an existing variant", async () => {
    prismaMock.productVariant.findUnique.mockResolvedValue({ id: "v1" });
    expect(await resolveCatalogueVariantId("v1")).toEqual({ ok: true, id: "v1" });
  });
  it("rejects an unknown variant", async () => {
    prismaMock.productVariant.findUnique.mockResolvedValue(null);
    expect(await resolveCatalogueVariantId("forged")).toEqual({ ok: false });
  });
});

describe("searchCataloguePaints", () => {
  it("returns null when the catalogue has no paints yet", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValue(0);
    expect(await searchCataloguePaints("user-1", {})).toBeNull();
  });

  it("maps products to catalogue items with owned counts", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValue(1);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      {
        id: "p1", name: "Abaddon Black", status: "ACTIVE", paintType: "opaque", metallic: false,
        brand: { name: "Warhammer" }, range: { name: "Base" },
        variants: [{ id: "v1", code: null, colorHex: "#231F20", volumeMl: null }],
      },
    ]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([{ brandId: "b1", _count: { _all: 1 } }]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1", name: "Warhammer" }]);
    prismaMock.paint.groupBy.mockResolvedValue([{ catalogueVariantId: "v1", _count: { _all: 2 } }]);

    const res = await searchCataloguePaints("user-1", { search: "abaddon" });
    expect(res!.items[0]).toMatchObject({
      id: "v1", variantId: "v1", name: "Abaddon Black", brand: "Warhammer", line: "Base",
      color: "Abaddon Black", colorHex: "#231F20", finish: "Matte", owned: 2, status: "ACTIVE", type: "paint",
    });
    expect(res!.brands).toEqual([{ id: "b1", name: "Warhammer", type: "paint", itemCount: 1 }]);
    expect(prismaMock.paint.groupBy.mock.calls[0][0].where).toMatchObject({ userId: "user-1", archived: false });
  });
});
```

`src/app/(app)/paints/actions.test.ts`:
```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createPaint } from "./actions";

const valid = { name: "Abaddon Black", brand: "Warhammer", line: "Base", color: "Abaddon Black", colorHex: "#231F20", finish: "Matte", volumeML: 12, usedML: 0 };

beforeEach(() => vi.clearAllMocks());

describe("createPaint catalogue link", () => {
  it("stores the catalogue variant when it exists", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findUnique.mockResolvedValue({ id: "v1" });
    prismaMock.paint.create.mockResolvedValue({ id: "paint-1" });
    const res = await createPaint({ ...valid, catalogueVariantId: "v1" });
    expect(res.success).toBe(true);
    expect(prismaMock.paint.create.mock.calls[0][0].data.catalogueVariantId).toBe("v1");
  });

  it("rejects an unknown catalogue variant without writing", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findUnique.mockResolvedValue(null);
    const res = await createPaint({ ...valid, catalogueVariantId: "forged" });
    expect(res).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.paint.create).not.toHaveBeenCalled();
  });

  it("creates an unlinked paint when no variant is given", async () => {
    signedIn("user-1");
    prismaMock.paint.create.mockResolvedValue({ id: "paint-1" });
    await createPaint(valid);
    expect(prismaMock.paint.create.mock.calls[0][0].data.catalogueVariantId).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test` — Expected: FAIL (modules/fields missing).

- [ ] **Step 3: Implement the pure helpers**

`src/lib/catalogue/paint-type.ts`:
```ts
import type { PAINT_FINISHES } from "@/lib/constants";

type Finish = (typeof PAINT_FINISHES)[number];

const BY_TYPE: Record<string, Finish> = {
  opaque: "Matte",
  contrast: "Contrast",
  wash: "Wash",
  ink: "Ink",
  primer: "Primer",
  varnish: "Varnish",
  glaze: "Other",
  medium: "Other",
  technical: "Other",
};

/** Map a catalogue paint type onto the app's finish list. */
export function paintTypeToFinish(type: string | null, metallic: boolean): Finish {
  if (metallic) return "Metallic";
  return (type && BY_TYPE[type]) || "Matte";
}
```

`src/lib/catalogue/match.ts`:
```ts
function fold(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Old catalogue and free-text brand names → the folded Paintdex brand. */
const BRAND_ALIASES: Record<string, string> = {
  citadel: "warhammer",
  citadelcolour: "warhammer",
  gamesworkshop: "warhammer",
  thearmypainter: "armypainter",
  ammobymig: "mig",
  ammo: "mig",
  migjimenez: "mig",
  p3privateerpress: "p3",
  privateerpress: "p3",
  formulap3: "p3",
  akinteractive: "akinteractive",
  ak: "akinteractive",
};

export function normaliseBrand(brand: string): string {
  const f = fold(brand);
  return BRAND_ALIASES[f] ?? f;
}

export function normaliseName(name: string): string {
  return fold(name);
}
```

`src/lib/catalogue/attribution.ts`:
```ts
export const PAINTDEX_ATTRIBUTION =
  "Paint data from Paintdex (MIT), originally imported from Arcturus5404/miniature-paints (MIT, © 2022 Rick Fleuren / the Miniature Painter Pro team). Brand and product names are trademarks of their owners.";
```

- [ ] **Step 4: Extend `CatalogItem`**

In `src/types/catalog.types.ts` add to `CatalogItem`:
```ts
  /** Catalogue variant id; present only for items that can be linked. */
  variantId?: string;
  /** How many non-archived inventory rows the viewer has linked to this variant. */
  owned?: number;
  status?: "ACTIVE" | "DISCONTINUED" | "UNLISTED";
  /** From the bundled legacy list; cannot be linked. */
  legacy?: boolean;
```

- [ ] **Step 5: Implement `src/data/catalogue.queries.ts`**

```ts
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import type { CatalogBrand, CatalogItem } from "@/types/catalog.types";
import { paintTypeToFinish } from "@/lib/catalogue/paint-type";

export async function resolveCatalogueVariantId(
  input: string | undefined,
): Promise<{ ok: true; id: string | null } | { ok: false }> {
  if (!input) return { ok: true, id: null };
  const v = await prisma.productVariant.findUnique({ where: { id: input }, select: { id: true } });
  return v ? { ok: true, id: v.id } : { ok: false };
}

/** Returns null while the catalogue holds no paints (callers fall back to the bundled list). */
export async function searchCataloguePaints(
  userId: string,
  opts: { brand?: string; search?: string; limit?: number },
): Promise<{ items: CatalogItem[]; brands: CatalogBrand[] } | null> {
  if ((await prisma.catalogueProduct.count({ where: { kind: "PAINT" } })) === 0) return null;

  const where: Prisma.CatalogueProductWhereInput = { kind: "PAINT", status: { not: "UNLISTED" } };
  if (opts.brand) where.brand = { name: { equals: opts.brand, mode: "insensitive" } };
  if (opts.search && opts.search.length >= 2) {
    const s = opts.search;
    where.OR = [
      { name: { contains: s, mode: "insensitive" } },
      { brand: { name: { contains: s, mode: "insensitive" } } },
      { range: { name: { contains: s, mode: "insensitive" } } },
      { variants: { some: { code: { contains: s, mode: "insensitive" } } } },
    ];
  }

  const [products, brandCounts] = await Promise.all([
    prisma.catalogueProduct.findMany({
      where,
      orderBy: [{ brand: { name: "asc" } }, { name: "asc" }],
      take: opts.limit ?? 200,
      select: {
        id: true, name: true, status: true, paintType: true, metallic: true,
        brand: { select: { name: true } },
        range: { select: { name: true } },
        variants: { take: 1, select: { id: true, code: true, colorHex: true, volumeMl: true } },
      },
    }),
    prisma.catalogueProduct.groupBy({
      by: ["brandId"],
      where: { kind: "PAINT", status: { not: "UNLISTED" } },
      _count: { _all: true },
    }),
  ]);

  const brandRows = await prisma.catalogueBrand.findMany({
    where: { id: { in: brandCounts.map((b) => b.brandId) } },
    select: { id: true, name: true },
  });
  const brandName = new Map(brandRows.map((b) => [b.id, b.name]));
  const brands: CatalogBrand[] = brandCounts
    .map((b) => ({ id: b.brandId, name: brandName.get(b.brandId) ?? "?", type: "paint" as const, itemCount: b._count._all }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const variantIds = products.map((p) => p.variants[0]?.id).filter((id): id is string => !!id);
  const owned = variantIds.length
    ? await prisma.paint.groupBy({
        by: ["catalogueVariantId"],
        where: { userId, archived: false, catalogueVariantId: { in: variantIds } },
        _count: { _all: true },
      })
    : [];
  const ownedBy = new Map(owned.map((o) => [o.catalogueVariantId, o._count._all]));

  const items: CatalogItem[] = products.flatMap((p) => {
    const v = p.variants[0];
    if (!v) return [];
    return [{
      id: v.id,
      variantId: v.id,
      name: p.name,
      brand: p.brand.name,
      type: "paint" as const,
      color: p.name,
      colorHex: v.colorHex ?? undefined,
      line: p.range?.name,
      finish: paintTypeToFinish(p.paintType, p.metallic),
      volume: v.volumeMl ?? undefined,
      productCode: v.code ?? undefined,
      status: p.status,
      owned: ownedBy.get(v.id) ?? 0,
    }];
  });

  return { items, brands };
}
```

- [ ] **Step 6: DB-backed route with legacy fallback**

Replace `src/app/api/catalog/paints/route.ts`:
```ts
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import type { CatalogBrand, CatalogItem, CatalogResponse } from "@/types/catalog.types";
import { searchCataloguePaints } from "@/data/catalogue.queries";
import { normaliseBrand } from "@/lib/catalogue/match";
// Bundled legacy list (Arcturus snapshot). Still used for brands Paintdex does not cover.
import paintsData from "@/data/catalog/paints.json";

export const dynamic = "force-dynamic";

const legacyPaints = (paintsData as CatalogItem[]).map((p) => ({ ...p, legacy: true }));

function filterLegacy(items: CatalogItem[], brand?: string, search?: string) {
  let out = items;
  if (brand) out = out.filter((p) => p.brand.toLowerCase() === brand.toLowerCase());
  if (search && search.length >= 2) {
    const s = search.toLowerCase();
    out = out.filter(
      (p) =>
        p.name.toLowerCase().includes(s) ||
        p.brand.toLowerCase().includes(s) ||
        (p.line && p.line.toLowerCase().includes(s)) ||
        (p.productCode && p.productCode.toLowerCase().includes(s)),
    );
  }
  return out;
}

function brandSummary(items: CatalogItem[]): CatalogBrand[] {
  const counts = new Map<string, number>();
  for (const p of items) counts.set(p.brand, (counts.get(p.brand) ?? 0) + 1);
  return [...counts].map(([name, itemCount]) => ({
    id: `legacy_${name.toLowerCase().replace(/[^a-z0-9]/g, "_")}`,
    name,
    type: "paint" as const,
    itemCount,
  }));
}

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const brand = req.nextUrl.searchParams.get("brand") ?? undefined;
  const search = req.nextUrl.searchParams.get("search") ?? undefined;

  const db = await searchCataloguePaints(session.user.id, { brand, search });
  if (!db) {
    const response: CatalogResponse = {
      items: filterLegacy(legacyPaints, brand, search),
      brands: brandSummary(legacyPaints).sort((a, b) => a.name.localeCompare(b.name)),
    };
    return NextResponse.json(response);
  }

  // Keep legacy coverage only for brands the catalogue does not have.
  const covered = new Set(db.brands.map((b) => normaliseBrand(b.name)));
  const uncovered = legacyPaints.filter((p) => !covered.has(normaliseBrand(p.brand)));
  const legacyItems = filterLegacy(uncovered, brand, search);

  const response: CatalogResponse = {
    items: [...db.items, ...legacyItems],
    brands: [...db.brands, ...brandSummary(uncovered)].sort((a, b) => a.name.localeCompare(b.name)),
  };
  return NextResponse.json(response);
}
```

- [ ] **Step 7: Catalog browser badges and attribution**

In `src/components/shared/catalog-browser.tsx`:
- import `PAINTDEX_ATTRIBUTION` from `@/lib/catalogue/attribution`.
- before the finish badge add:
  ```tsx
                  {item.owned != null && item.owned > 0 && (
                    <Badge className="shrink-0 text-xs">Owned{item.owned > 1 ? ` ×${item.owned}` : ""}</Badge>
                  )}
                  {item.status === "DISCONTINUED" && (
                    <Badge variant="outline" className="shrink-0 text-xs">Discontinued</Badge>
                  )}
  ```
- after `</CommandList>` add (paint only):
  ```tsx
      {type === "paint" && (
        <p className="border-t px-3 py-2 text-[10px] leading-snug text-muted-foreground">{PAINTDEX_ATTRIBUTION}</p>
      )}
  ```

- [ ] **Step 8: Persist the link from the paint form**

`src/schemas/paint.schema.ts` add:
```ts
  catalogueVariantId: z.string().max(64).optional().or(z.literal("")),
```

`src/app/(app)/paints/actions.ts`:
- import `{ resolveCatalogueVariantId } from "@/data/catalogue.queries"`.
- in `createPaint` and `updatePaint`, after `safeParse` succeeds (and, in update, after the ownership check):
  ```ts
  const variant = await resolveCatalogueVariantId(parsed.data.catalogueVariantId);
  if (!variant.ok) return { success: false, error: "Catalogue item not found" };
  ```
- add `catalogueVariantId: variant.id,` to both `data` objects. In `updatePaint`, also add `catalogueLinkDismissedAt: variant.id ? null : existing.catalogueLinkDismissedAt,`.

`src/app/(app)/paints/_components/paint-form.tsx`:
- `PaintFormProps.paint` gains `catalogueVariantId: string | null;`.
- `defaultValues` gains `catalogueVariantId: paint?.catalogueVariantId ?? "",`.
- `handleCatalogSelect` gains, as its first line: `form.setValue("catalogueVariantId", item.variantId ?? "");`
- render, just above the submit buttons:
  ```tsx
          {form.watch("catalogueVariantId") ? (
            <p className="text-xs text-muted-foreground">
              Linked to the paint catalogue.{" "}
              <button type="button" className="underline" onClick={() => form.setValue("catalogueVariantId", "")}>
                Unlink
              </button>
            </p>
          ) : null}
  ```
  (The file already disables `react-hooks/incompatible-library` for `form.watch`; add the same disable comment on this line.)
- Fix any TypeScript error where `PaintForm` receives `paint` (`paint-modal.tsx`/`paint-table.tsx`): the row type from `getPaints` already includes the new scalar columns.

- [ ] **Step 9: Run tests, type-check, lint**

Run: `npm test && npx tsc --noEmit && npx eslint src/lib/catalogue src/data/catalogue.queries.ts src/app/api/catalog src/components/shared/catalog-browser.tsx "src/app/(app)/paints"`
Expected: all pass; no new lint errors. Restore `tsconfig.tsbuildinfo` if changed.

- [ ] **Step 10: Commit**

```bash
git add src/lib/catalogue src/data/catalogue.queries.ts src/data/catalogue.queries.test.ts src/types/catalog.types.ts src/app/api/catalog/paints/route.ts src/components/shared/catalog-browser.tsx src/schemas/paint.schema.ts "src/app/(app)/paints"
git commit -m "feat(catalogue): serve paints from the catalogue and link owned paints"
```

---

### Task 11: Admin catalogue sync page

**Files:**
- Create: `src/app/(app)/catalogue/page.tsx`
- Create: `src/app/(app)/catalogue/actions.ts`
- Create: `src/app/(app)/catalogue/_components/catalogue-sync-panel.tsx`
- Modify: `src/data/catalogue.queries.ts` (add `getCatalogueSyncOverview`)
- Modify: `src/lib/constants.ts` (nav item), `src/components/layout/sidebar.tsx`, `src/components/layout/mobile-sidebar.tsx` (icon)
- Test: `src/app/(app)/catalogue/actions.test.ts`

**Interfaces:**
- Consumes: pg_notify contract from Task 9; `PAINTDEX_ATTRIBUTION`.
- Produces:
  ```ts
  export async function triggerCatalogueSync(input: { dryRun: boolean }): Promise<ActionResult>;
  export interface CatalogueSourceOverview { key: string; name: string; license: string; homepage: string | null; productCount: number; lastRun: { status: string; dryRun: boolean; trigger: string; startedAt: Date; finishedAt: Date | null; created: number; updated: number; unchanged: number; unlisted: number; skipped: number; errorMessage: string | null; upstreamRef: string | null } | null; lastSuccessAt: Date | null }
  export async function getCatalogueSyncOverview(): Promise<CatalogueSourceOverview[]>;
  ```

- [ ] **Step 1: Write the failing test**

`src/app/(app)/catalogue/actions.test.ts`:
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
    expect(await triggerCatalogueSync({ dryRun: false })).toEqual({ success: false, error: "Unauthorized" });
  });

  it("requires ADMIN", async () => {
    signedIn("user-1", "USER");
    expect(await triggerCatalogueSync({ dryRun: false })).toEqual({ success: false, error: "Admin access required" });
    expect(prismaMock.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("notifies the worker with a fixed payload", async () => {
    signedIn("admin-1", "ADMIN");
    const res = await triggerCatalogueSync({ dryRun: true });
    expect(res).toEqual({ success: true, data: undefined });
    expect(prismaMock.$executeRawUnsafe).toHaveBeenCalledWith(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey: "paintdex", dryRun: true }),
    );
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run "src/app/(app)/catalogue"` — Expected: FAIL (module missing).

- [ ] **Step 3: Implement `actions.ts`**

```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

export async function triggerCatalogueSync(input: { dryRun: boolean }): Promise<ActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  if (session.user.role !== "ADMIN") return { success: false, error: "Admin access required" };

  try {
    await prisma.$executeRawUnsafe(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey: "paintdex", dryRun: input?.dryRun === true }),
    );
    revalidatePath("/catalogue");
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: "Could not reach the worker" };
  }
}
```

- [ ] **Step 4: Add `getCatalogueSyncOverview` to `src/data/catalogue.queries.ts`**

```ts
export interface CatalogueSourceOverview {
  key: string;
  name: string;
  license: string;
  homepage: string | null;
  productCount: number;
  lastRun: {
    status: string; dryRun: boolean; trigger: string; startedAt: Date; finishedAt: Date | null;
    created: number; updated: number; unchanged: number; unlisted: number; skipped: number;
    errorMessage: string | null; upstreamRef: string | null;
  } | null;
  lastSuccessAt: Date | null;
}

export async function getCatalogueSyncOverview(): Promise<CatalogueSourceOverview[]> {
  const sources = await prisma.catalogueSource.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true, key: true, name: true, license: true, homepage: true,
      _count: { select: { records: { where: { missingSince: null } } } },
      runs: { orderBy: { startedAt: "desc" }, take: 1 },
    },
  });
  return Promise.all(
    sources.map(async (s) => {
      const lastSuccess = await prisma.catalogueSyncRun.findFirst({
        where: { sourceId: s.id, status: "SUCCEEDED", dryRun: false },
        orderBy: { startedAt: "desc" },
        select: { startedAt: true },
      });
      const r = s.runs[0];
      return {
        key: s.key, name: s.name, license: s.license, homepage: s.homepage,
        productCount: s._count.records,
        lastRun: r ? {
          status: r.status, dryRun: r.dryRun, trigger: r.trigger, startedAt: r.startedAt, finishedAt: r.finishedAt,
          created: r.created, updated: r.updated, unchanged: r.unchanged, unlisted: r.unlisted, skipped: r.skipped,
          errorMessage: r.errorMessage, upstreamRef: r.upstreamRef,
        } : null,
        lastSuccessAt: lastSuccess?.startedAt ?? null,
      };
    }),
  );
}
```

- [ ] **Step 5: Page and panel**

`src/app/(app)/catalogue/page.tsx`:
```tsx
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { getCatalogueSyncOverview } from "@/data/catalogue.queries";
import { PAINTDEX_ATTRIBUTION } from "@/lib/catalogue/attribution";
import { CatalogueSyncPanel } from "./_components/catalogue-sync-panel";

export const dynamic = "force-dynamic";

export default async function CataloguePage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  if (session.user.role !== "ADMIN") redirect("/dashboard");

  const sources = await getCatalogueSyncOverview();

  return (
    <div className="space-y-6">
      <PageHeader title="Catalogue" description="Shared product catalogue and its sync status" />
      <CatalogueSyncPanel sources={JSON.parse(JSON.stringify(sources))} />
      <p className="max-w-2xl text-xs text-muted-foreground">{PAINTDEX_ATTRIBUTION}</p>
    </div>
  );
}
```

`src/app/(app)/catalogue/_components/catalogue-sync-panel.tsx`:
```tsx
"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { triggerCatalogueSync } from "../actions";

interface Run {
  status: string; dryRun: boolean; trigger: string; startedAt: string; finishedAt: string | null;
  created: number; updated: number; unchanged: number; unlisted: number; skipped: number;
  errorMessage: string | null; upstreamRef: string | null;
}
interface Source {
  key: string; name: string; license: string; homepage: string | null;
  productCount: number; lastRun: Run | null; lastSuccessAt: string | null;
}

function fmt(d: string | null) {
  return d ? new Date(d).toLocaleString() : "never";
}

export function CatalogueSyncPanel({ sources }: { sources: Source[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function trigger(dryRun: boolean) {
    startTransition(async () => {
      const res = await triggerCatalogueSync({ dryRun });
      if (res.success) toast.success(dryRun ? "Dry run requested" : "Sync requested — refresh in a minute");
      else toast.error(res.error);
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Button onClick={() => trigger(false)} disabled={isPending}>Sync Paintdex now</Button>
        <Button variant="outline" onClick={() => trigger(true)} disabled={isPending}>Dry run</Button>
        <Button variant="ghost" onClick={() => router.refresh()}>
          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
        </Button>
      </div>

      {sources.length === 0 && (
        <p className="text-sm text-muted-foreground">No sync has run yet. The worker runs the first one within minutes of starting, or use “Sync Paintdex now”.</p>
      )}

      {sources.map((s) => (
        <Card key={s.key}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              {s.name}
              <Badge variant="outline">{s.license}</Badge>
              {s.lastRun && (
                <Badge variant={s.lastRun.status === "FAILED" ? "destructive" : "secondary"}>
                  {s.lastRun.status}{s.lastRun.dryRun ? " (dry run)" : ""}
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>{s.productCount.toLocaleString()} listed items · last successful sync: {fmt(s.lastSuccessAt)}</p>
            {s.lastRun && (
              <>
                <p className="text-muted-foreground">
                  Last run ({s.lastRun.trigger}) {fmt(s.lastRun.startedAt)}: {s.lastRun.created} new, {s.lastRun.updated} updated,{" "}
                  {s.lastRun.unchanged} unchanged, {s.lastRun.unlisted} unlisted, {s.lastRun.skipped} skipped
                </p>
                {s.lastRun.upstreamRef && <p className="text-xs text-muted-foreground">Upstream commit {s.lastRun.upstreamRef.slice(0, 10)}</p>}
                {s.lastRun.errorMessage && <p className="text-destructive">{s.lastRun.errorMessage}</p>}
              </>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
```
(Check `src/components/ui/card.tsx` exists; if not, use the bordered `div` pattern from `telegram/_components`.)

- [ ] **Step 6: Navigation**

`src/lib/constants.ts` — after the Invites item:
```ts
  { label: "Catalogue", href: "/catalogue", icon: "Library", adminOnly: true },
```
`sidebar.tsx` and `mobile-sidebar.tsx`: add `Library` to the `lucide-react` import and to the `icons` object.

- [ ] **Step 7: Run tests, type-check, lint**

Run: `npm test && npx tsc --noEmit && npx eslint "src/app/(app)/catalogue" src/components/layout src/lib/constants.ts src/data/catalogue.queries.ts`
Expected: pass; no new lint errors.

- [ ] **Step 8: Commit**

```bash
git add "src/app/(app)/catalogue" src/data/catalogue.queries.ts src/lib/constants.ts src/components/layout/sidebar.tsx src/components/layout/mobile-sidebar.tsx
git commit -m "feat(catalogue): admin page with sync status and manual trigger"
```

---

### Task 12: Paint match-review screen

**Files:**
- Modify: `src/lib/catalogue/match.ts` (add `suggestPaintMatches`)
- Modify: `src/data/catalogue.queries.ts` (add `getPaintLinkSuggestions`)
- Create: `src/app/(app)/paints/link/page.tsx`
- Create: `src/app/(app)/paints/link/actions.ts`
- Create: `src/app/(app)/paints/link/_components/link-review.tsx`
- Modify: `src/app/(app)/paints/_components/paint-table.tsx` (button to the review screen)
- Test: extend `src/lib/catalogue/match.test.ts`; create `src/app/(app)/paints/link/actions.test.ts`

**Interfaces:**
- Consumes: `normaliseBrand`, `normaliseName` (Task 10).
- Produces:
  ```ts
  export interface MatchCandidate { variantId: string; productName: string; brandName: string; rangeName: string | null; colorHex: string | null; confidence: "exact" | "name" }
  export interface PaintMatchSuggestion { paintId: string; paintName: string; paintBrand: string; paintColorHex: string; candidates: MatchCandidate[] }
  export function suggestPaintMatches(paints: { id: string; name: string; brand: string; colorHex: string }[], catalogue: Omit<MatchCandidate, "confidence">[]): PaintMatchSuggestion[];
  export async function getPaintLinkSuggestions(userId: string): Promise<PaintMatchSuggestion[]>;
  export async function linkPaintToVariant(paintId: string, variantId: string): Promise<ActionResult>;
  export async function dismissPaintLink(paintId: string): Promise<ActionResult>;
  ```

- [ ] **Step 1: Write the failing tests**

Append to `src/lib/catalogue/match.test.ts`:
```ts
import { suggestPaintMatches } from "./match";

const cat = [
  { variantId: "v-abaddon", productName: "Abaddon Black", brandName: "Warhammer", rangeName: "Base", colorHex: "#231F20" },
  { variantId: "v-black-ap", productName: "Matt Black", brandName: "Army Painter", rangeName: "Warpaints", colorHex: "#000000" },
  { variantId: "v-black-vj", productName: "Matt Black", brandName: "Vallejo", rangeName: "Model Color", colorHex: "#000000" },
];

describe("suggestPaintMatches", () => {
  it("finds an exact brand+name match through brand aliases", () => {
    const [s] = suggestPaintMatches([{ id: "p1", name: "Abaddon Black", brand: "Citadel", colorHex: "#000000" }], cat);
    expect(s.candidates).toEqual([expect.objectContaining({ variantId: "v-abaddon", confidence: "exact" })]);
  });

  it("puts exact matches before name-only matches", () => {
    const [s] = suggestPaintMatches([{ id: "p1", name: "Matt Black", brand: "The Army Painter", colorHex: "#000000" }], cat);
    expect(s.candidates.map((c) => [c.variantId, c.confidence])).toEqual([
      ["v-black-ap", "exact"],
      ["v-black-vj", "name"],
    ]);
  });

  it("omits paints with no candidates", () => {
    expect(suggestPaintMatches([{ id: "p1", name: "Homebrew Mix", brand: "Me", colorHex: "#123456" }], cat)).toEqual([]);
  });

  it("caps candidates at five per paint", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ variantId: `v${i}`, productName: "Black", brandName: `B${i}`, rangeName: null, colorHex: null }));
    const [s] = suggestPaintMatches([{ id: "p1", name: "Black", brand: "Other", colorHex: "#000000" }], many);
    expect(s.candidates).toHaveLength(5);
  });
});
```

`src/app/(app)/paints/link/actions.test.ts`:
```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { linkPaintToVariant, dismissPaintLink } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("linkPaintToVariant", () => {
  it("refuses another user's paint", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue(null);
    expect(await linkPaintToVariant("paint-x", "v1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.paint.findFirst).toHaveBeenCalledWith({ where: { id: "paint-x", userId: "user-1" }, select: { id: true } });
    expect(prismaMock.paint.update).not.toHaveBeenCalled();
  });

  it("refuses an unknown variant", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findUnique.mockResolvedValue(null);
    expect(await linkPaintToVariant("paint-1", "forged")).toEqual({ success: false, error: "Catalogue item not found" });
  });

  it("links only the catalogue column, never the paint's own fields", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    prismaMock.productVariant.findUnique.mockResolvedValue({ id: "v1" });
    expect(await linkPaintToVariant("paint-1", "v1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.paint.update).toHaveBeenCalledWith({
      where: { id: "paint-1" },
      data: { catalogueVariantId: "v1", catalogueLinkDismissedAt: null },
    });
  });
});

describe("dismissPaintLink", () => {
  it("records the dismissal for the owner's paint", async () => {
    signedIn("user-1");
    prismaMock.paint.findFirst.mockResolvedValue({ id: "paint-1" });
    await dismissPaintLink("paint-1");
    expect(prismaMock.paint.update.mock.calls[0][0]).toMatchObject({
      where: { id: "paint-1" },
      data: { catalogueLinkDismissedAt: expect.any(Date) },
    });
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test` — Expected: FAIL (`suggestPaintMatches` and actions missing).

- [ ] **Step 3: Implement `suggestPaintMatches`**

Append to `src/lib/catalogue/match.ts`:
```ts
export interface MatchCandidate {
  variantId: string;
  productName: string;
  brandName: string;
  rangeName: string | null;
  colorHex: string | null;
  confidence: "exact" | "name";
}

export interface PaintMatchSuggestion {
  paintId: string;
  paintName: string;
  paintBrand: string;
  paintColorHex: string;
  candidates: MatchCandidate[];
}

const MAX_CANDIDATES = 5;

/** Propose catalogue matches by normalised name; same (aliased) brand ranks first. Never auto-links. */
export function suggestPaintMatches(
  paints: { id: string; name: string; brand: string; colorHex: string }[],
  catalogue: Omit<MatchCandidate, "confidence">[],
): PaintMatchSuggestion[] {
  const byName = new Map<string, Omit<MatchCandidate, "confidence">[]>();
  for (const c of catalogue) {
    const key = normaliseName(c.productName);
    const list = byName.get(key);
    if (list) list.push(c);
    else byName.set(key, [c]);
  }

  const out: PaintMatchSuggestion[] = [];
  for (const p of paints) {
    const hits = byName.get(normaliseName(p.name)) ?? [];
    if (hits.length === 0) continue;
    const brand = normaliseBrand(p.brand);
    const candidates = hits
      .map((c) => ({ ...c, confidence: normaliseBrand(c.brandName) === brand ? ("exact" as const) : ("name" as const) }))
      .sort((a, b) => (a.confidence === b.confidence ? a.brandName.localeCompare(b.brandName) : a.confidence === "exact" ? -1 : 1))
      .slice(0, MAX_CANDIDATES);
    out.push({ paintId: p.id, paintName: p.name, paintBrand: p.brand, paintColorHex: p.colorHex, candidates });
  }
  return out;
}
```

- [ ] **Step 4: Add `getPaintLinkSuggestions` to `src/data/catalogue.queries.ts`**

```ts
import { suggestPaintMatches, type PaintMatchSuggestion } from "@/lib/catalogue/match";

export async function getPaintLinkSuggestions(userId: string): Promise<PaintMatchSuggestion[]> {
  const paints = await prisma.paint.findMany({
    where: { userId, archived: false, catalogueVariantId: null, catalogueLinkDismissedAt: null },
    select: { id: true, name: true, brand: true, colorHex: true },
    orderBy: [{ brand: "asc" }, { name: "asc" }],
    take: 500,
  });
  if (paints.length === 0) return [];

  const names = [...new Set(paints.map((p) => p.name))];
  const products = await prisma.catalogueProduct.findMany({
    where: { kind: "PAINT", status: { not: "UNLISTED" }, name: { in: names, mode: "insensitive" } },
    select: {
      name: true,
      brand: { select: { name: true } },
      range: { select: { name: true } },
      variants: { take: 1, select: { id: true, colorHex: true } },
    },
  });
  const catalogue = products.flatMap((p) =>
    p.variants[0]
      ? [{ variantId: p.variants[0].id, productName: p.name, brandName: p.brand.name, rangeName: p.range?.name ?? null, colorHex: p.variants[0].colorHex }]
      : [],
  );
  return suggestPaintMatches(paints, catalogue);
}
```
(Exact-name lookup in SQL, normalised comparison in `suggestPaintMatches`. Names differing only by punctuation are not found in this slice; noted as a follow-up.)

- [ ] **Step 5: Actions**

`src/app/(app)/paints/link/actions.ts`:
```ts
"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/types/api.types";

async function ownPaint(paintId: string) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" as const };
  const paint = await prisma.paint.findFirst({ where: { id: paintId, userId: session.user.id }, select: { id: true } });
  if (!paint) return { error: "Not found" as const };
  return { paint };
}

export async function linkPaintToVariant(paintId: string, variantId: string): Promise<ActionResult> {
  const owned = await ownPaint(paintId);
  if ("error" in owned) return { success: false, error: owned.error };
  const variant = await prisma.productVariant.findUnique({ where: { id: variantId }, select: { id: true } });
  if (!variant) return { success: false, error: "Catalogue item not found" };

  await prisma.paint.update({
    where: { id: paintId },
    data: { catalogueVariantId: variant.id, catalogueLinkDismissedAt: null },
  });
  revalidatePath("/paints/link");
  revalidatePath("/paints");
  return { success: true, data: undefined };
}

export async function dismissPaintLink(paintId: string): Promise<ActionResult> {
  const owned = await ownPaint(paintId);
  if ("error" in owned) return { success: false, error: owned.error };
  await prisma.paint.update({ where: { id: paintId }, data: { catalogueLinkDismissedAt: new Date() } });
  revalidatePath("/paints/link");
  return { success: true, data: undefined };
}
```

- [ ] **Step 6: Page and review component**

`src/app/(app)/paints/link/page.tsx`:
```tsx
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { getPaintLinkSuggestions } from "@/data/catalogue.queries";
import { LinkReview } from "./_components/link-review";

export const dynamic = "force-dynamic";

export default async function PaintLinkPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const suggestions = await getPaintLinkSuggestions(session.user.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Match paints to the catalogue"
        description="Confirm which catalogue paint each of your paints is. Nothing is linked until you choose. Your own names, colours and prices are never changed."
      />
      <LinkReview suggestions={suggestions} />
    </div>
  );
}
```

`src/app/(app)/paints/link/_components/link-review.tsx`:
```tsx
"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ColorSwatch } from "@/components/shared/color-swatch";
import type { PaintMatchSuggestion } from "@/lib/catalogue/match";
import { linkPaintToVariant, dismissPaintLink } from "../actions";

export function LinkReview({ suggestions }: { suggestions: PaintMatchSuggestion[] }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const [isPending, startTransition] = useTransition();
  const remaining = suggestions.filter((s) => !done.has(s.paintId));

  function finish(paintId: string) {
    setDone((d) => new Set(d).add(paintId));
  }

  function link(paintId: string, variantId: string) {
    startTransition(async () => {
      const res = await linkPaintToVariant(paintId, variantId);
      if (res.success) finish(paintId);
      else toast.error(res.error);
    });
  }

  function skip(paintId: string) {
    startTransition(async () => {
      const res = await dismissPaintLink(paintId);
      if (res.success) finish(paintId);
      else toast.error(res.error);
    });
  }

  if (remaining.length === 0) {
    return <p className="text-sm text-muted-foreground">No suggestions left. New paints you add from the catalogue are linked automatically.</p>;
  }

  return (
    <ul className="space-y-3">
      {remaining.map((s) => (
        <li key={s.paintId} className="rounded-lg border p-3">
          <div className="mb-2 flex items-center gap-2">
            <ColorSwatch hex={s.paintColorHex} size="md" />
            <span className="font-medium">{s.paintName}</span>
            <span className="text-sm text-muted-foreground">{s.paintBrand}</span>
            <Button variant="ghost" size="sm" className="ml-auto" disabled={isPending} onClick={() => skip(s.paintId)}>
              Skip
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {s.candidates.map((c) => (
              <Button key={c.variantId} variant="outline" size="sm" disabled={isPending} onClick={() => link(s.paintId, c.variantId)}>
                {c.colorHex && <ColorSwatch hex={c.colorHex} size="sm" className="mr-2" />}
                {c.brandName} · {c.rangeName ?? "—"} · {c.productName}
                {c.confidence === "exact" && <Badge className="ml-2 text-[10px]">same brand</Badge>}
              </Button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
```
(Check `ColorSwatch` supports `size="sm"`; if not, use `size="md"`.)

- [ ] **Step 7: Entry point from the paints table**

In `src/app/(app)/paints/_components/paint-table.tsx`, next to the existing "Add" button in the toolbar, add:
```tsx
<Button variant="outline" size="sm" asChild>
  <Link href="/paints/link">Match to catalogue</Link>
</Button>
```
(import `Link` from `next/link` if not already imported).

- [ ] **Step 8: Run tests, type-check, lint**

Run: `npm test && npx tsc --noEmit && npx eslint src/lib/catalogue src/data/catalogue.queries.ts "src/app/(app)/paints"`
Expected: pass; no new lint errors.

- [ ] **Step 9: Commit**

```bash
git add src/lib/catalogue src/data/catalogue.queries.ts "src/app/(app)/paints"
git commit -m "feat(catalogue): review screen to match existing paints to the catalogue"
```

---

### Task 13: End-to-end verification on the scratch DB, docs, cleanup

**Files:**
- Modify: `CLAUDE.md` (Architecture: catalogue module; Worker: `catalogue_sync`)
- Modify: `docs/catalogue/DECISIONS.md` (append "Status" section)

- [ ] **Step 1: Full test suites**

Run: `npm test && (cd worker && WORKER_TEMP_DIR=$(mktemp -d) npm test)`
Expected: all pass. Record counts.

- [ ] **Step 2: Type-check and lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: tsc clean. Lint: the 9 pre-existing errors in Telegram/STL/notification files may remain; **no** errors in files this plan touched. Restore `tsconfig.tsbuildinfo` if changed.

- [ ] **Step 3: Production build (no DB needed)**

Run: `AUTH_SECRET=local-build-only AUTH_TRUST_HOST=true NEXT_PUBLIC_APP_URL=http://localhost:3000 DATABASE_URL=$SCRATCH_DB npm run build`
Expected: build succeeds. Afterwards `git status` must show no tracked changes from the build (`.next/` is ignored).

- [ ] **Step 4: Click-through against the scratch DB**

```bash
DATABASE_URL=$SCRATCH_DB npm run db:seed        # creates local test data only
DATABASE_URL=$SCRATCH_DB AUTH_SECRET=local-dev-only AUTH_TRUST_HOST=true npm run dev -- -p 3100
```
In the browser at `http://localhost:3100` (seed credentials from `prisma/seed.ts`):
1. Login page shows no GitHub button.
2. Paints → Add → Browse catalogue: Paintdex brands (Warhammer, Army Painter, …) **and** legacy-only brands (Reaper, Mr. Hobby) appear; attribution line visible.
3. Pick a Paintdex paint → form shows "Linked to the paint catalogue", cost stays empty; save; reopen the browser → that paint shows "Owned".
4. Create a paint by hand named exactly like a catalogue paint (e.g. "Abaddon Black", brand "Citadel") → Paints → Match to catalogue → suggestion with "same brand" → Link → it disappears. Another → Skip → reload → stays gone.
5. As ADMIN: Catalogue page shows the Paintdex card with counts from Task 9. As USER: `/catalogue` redirects to the dashboard, nav item hidden.
6. Kickstarters: create one with `javascript:alert(1)` as link → validation error; with an https link → saved.
Stop the dev server. Record what was seen.

- [ ] **Step 5: Update CLAUDE.md**

Under "### Worker Pipeline" add:
```
### Catalogue Sync (worker/src/catalogue)
Daily (and on `pg_notify('catalogue_sync', '{"sourceKey":"paintdex","dryRun":false}')`) the worker downloads a pinned Paintdex commit, validates it, diffs it against `catalogue_source_records` and applies the result in one transaction under the advisory lock `catalogue:paintdex`. It never deletes catalogue rows (missing → UNLISTED) and never writes inventory tables. Manual run: `cd worker && DATABASE_URL=… npx tsx src/catalogue/cli.ts [--dry-run]`.
```
Under "### Key Patterns" add:
```
- **Catalogue vs inventory** — `Catalogue*`/`ProductVariant` tables are global and only written by the worker. Inventory rows (`Paint`, …) may point at a variant via `catalogueVariantId`; catalogue price is never copied into `cost`.
```

- [ ] **Step 6: Append status to DECISIONS.md**

```markdown
## Status

- 2026-12-09: P0 + paint slice implemented on `feat/catalogue-v2` (see `docs/superpowers/plans/2026-12-09-catalogue-p0-paint-slice.md`). Not merged. Next gate: owner runs `docs/catalogue/MIGRATION-RUNBOOK.md`, reviews, then decides on merge.
```

- [ ] **Step 7: Remove the scratch database**

Run: `docker rm -f ds-scratch-pg`

- [ ] **Step 8: Commit**

```bash
git add CLAUDE.md docs/catalogue/DECISIONS.md
git commit -m "docs: describe catalogue sync and record slice status"
```

- [ ] **Step 9: Stop**

Do not push, open a PR or merge. Report test counts, sync numbers from Task 9 Step 10, the click-through results and any deviations to the owner.

---

## Known follow-ups (out of this slice)

- Fuzzy name matching (punctuation/"Matt" vs "Matte") for the review screen.
- Filament (Open Filament Database) importer — P2.
- Retire the live Shopify filament/resin fetch — P2.
- Range progress, wishlist, showcase/share links, price tracking — P3/P4 per DECISIONS.md.
- Pre-existing lint errors (9) and the worker `/tmp/zips` test-environment dependency.
