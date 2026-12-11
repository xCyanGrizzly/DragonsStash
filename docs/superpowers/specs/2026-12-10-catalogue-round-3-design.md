# Catalogue Round 3 — Design

Date: 2026-12-10. Branch: `feat/catalogue-v2` (not merged; rounds 1 and 2 already on it).
Authority: `docs/catalogue/SPEC.md` (original spec, recovered), `docs/catalogue/DECISIONS.md`, and this document. Where they disagree, this document wins for round 3.

## Intent

The owner wants one larger release instead of merging round 2 alone. Round 3 builds every remaining approved item on the same branch, is tested end-to-end in the sandbox, and only then goes through the migration runbook and merge. The catalogue, wishlist and inventory side may be reworked freely; the Telegram/STL/Kickstarter side must not change.

### Owner answers (2026-12-10)

| Topic | Answer |
|---|---|
| Price tracking (D9) | **Skipped this round.** No offers, price history, URL import or server-side fetching of user-supplied URLs. |
| Colour intelligence | **Everything, including user-defined colour goals.** |
| Share links | **Remove.** No public URLs. The in-app showcase and logged-in gift reservations stay (D2/D4). |
| Resin | **Manual entry only.** Retire the live Shopify resin fetch; explicit units. |
| Usage safety, round-2 follow-ups | In scope (design approved). |
| Spoolman / printer integration | Out (D8). |
| Telegram notifications | Out (would touch the bot). |

### Success criteria

1. Spec acceptance items A08 (colour), A13 (usage), A14 (resin units), A15 (manual entry) are covered by tests; A09–A11 are explicitly deferred with price tracking.
2. `git diff b33824f --stat` over the protected paths (below) is empty (`b33824f` is the round-3 start; rounds 1–2 already made approved changes there).
3. App and worker test suites pass; `tsc` clean; lint has no errors.
4. A sandbox rebuilt from `main`'s migrations + seed upgrades to this branch with every pre-existing row fingerprint unchanged, and every feature below is exercised in a browser.

## Protected paths (hard rule for every task)

No file under these paths may change:

- `bot/**`
- `worker/src/**` except `worker/src/catalogue/**`
- `src/app/(app)/telegram/**`, `src/app/(app)/stls/**`, `src/app/(app)/kickstarters/**`
- `src/app/api/{telegram,packages,groups,ingestion,notifications,uploads,zips}/**`
- `src/lib/telegram/**`
- Existing Prisma models for Telegram, packages and Kickstarters (no column, index or relation changes)

The final review runs `git diff b33824f --stat -- <these paths>` and requires empty output, plus the full worker suite.

The dead root `middleware.ts` is **not** activated this round: activating it could redirect the bot's API-key routes. It stays a separate follow-up task.

---

## 1. Colour intelligence

### 1.1 Colour library

`src/lib/colour/` (pure, no I/O), mirrored in `worker/src/catalogue/colour.ts`. Both carry the same golden test vectors; the reviewer checks the two copies agree.

- `hexToOklab(hex) → {L, a, b}` and `oklabToOklch → {L, C, h}` (Björn Ottosson's OKLab, sRGB D65).
- `deltaE(a, b)` = Euclidean distance in OKLab.
- Match bands: **close** ≤ 0.03, **near** ≤ 0.06, **loose** ≤ 0.10. Beyond 0.10 is not a match.
- `colourFamily(oklch)`: neutrals when `C < 0.04` (`black` L < 0.30, `white` L ≥ 0.85, else `grey`); otherwise one of `red`, `orange`, `brown`, `yellow`, `green`, `teal`, `blue`, `purple`, `pink` by hue, with `brown` = orange/red hues at L < 0.55. Exact hue bounds are fixed in the plan with test vectors.
- `lightnessBand(L)`: `dark` < 0.45 ≤ `mid` < 0.70 ≤ `light`.
- `specialtyClass`:
  - Catalogue product: `metallic = true` → `METALLIC`; `paintType` in contrast/wash/glaze/ink → `TRANSLUCENT`; `technical` → `TECHNICAL`; `varnish`/`medium` → `NONE`; opaque/primer/null → `OPAQUE`.
  - Owned paint: the linked variant's product class if linked; otherwise from `finish`: Metallic → `METALLIC`; Wash/Contrast/Ink → `TRANSLUCENT`; Varnish → `NONE`; everything else → `OPAQUE`.
- Matching never crosses specialty classes. `NONE` never matches. A paint without a hex is "colour unknown" and is never matched or counted.

### 1.2 Storage (hybrid)

- `product_variants` gains nullable `oklabL`, `oklabA`, `oklabB`, `oklchC`, `oklchH` (Float), `colourFamily` (VarChar 16), `lightnessBand` (VarChar 8), `colourComputedFrom` (VarChar 7, the hex the values came from).
- The worker computes these inside the Paintdex and OFD apply transactions whenever a variant's hex is set or changed, and after each successful sync fills any variant whose `colourComputedFrom` differs from its `colorHex` (covers the first deploy; no separate backfill script). It writes only catalogue tables.
- Owned `Paint` rows get **no** new columns; their colour values are computed in the app when a page loads.

### 1.3 Similar paints

- Entry points: a "Similar" action on each row of the paints table and on each catalogue row (explorer and picker).
- Returns up to 8 owned paints and up to 8 catalogue paints within ΔE ≤ 0.10 of the source, same specialty class, nearest first, each labelled close/near/loose. Catalogue candidates are pre-filtered in SQL by an OKLab box (±0.10 on each axis), then ranked exactly in the app. UNLISTED variants are excluded; DISCONTINUED ones are shown with a badge.

### 1.4 Paint explorer — `/paints/explore`

Server-paginated browse of catalogue paints (`kind = PAINT`; UNLISTED variants hidden unless the "include unlisted" toggle is on, which it is not by default). Filters: brand, range, paint type, specialty class, colour family, lightness band, ownership (`owned` / `missing` / `wishlisted`), "new in followed ranges". Sort: name, or hue then lightness. Rows show swatch, name, brand/range, badges (Owned ×n, Wishlisted, Discontinued, New), "Similar" and "Add to wishlist". Owned = an owned, non-archived paint linked to the variant.

### 1.5 Gaps in my collection — `/paints/gaps`

- Cells = colour family × lightness band (neutrals: black/grey/white × band where it applies).
- A cell is a **gap** when the owner has no owned paint of the selected specialty class (default `OPAQUE`) in it and the catalogue has at least one ACTIVE paint in it within the current filters.
- Each gap shows an explanation ("No light blue. Nearest owned: Ultramarine, ΔE 0.14") and up to 5 suggested catalogue paints from the cell's centre, honouring filters for preferred brands and paint types.
- Gaps and individual suggestions are dismissible; dismissals persist and can be reset.

### 1.6 Colour goals — `/paints/goals`

- A goal has a name (≤ 80), optional note (≤ 500), optional preferred brands (catalogue brand IDs), and 1–5 targets.
- A target has a label (≤ 40, e.g. "shadow"), a hex, a tolerance band (close / near / loose, default near) and a specialty class (default `OPAQUE`), ordered by position.
- The goal page shows, per target: covered by owned paint X (ΔE) **or** not covered, with up to 5 catalogue suggestions within tolerance and preferences, each with "Add to wishlist" and dismiss.
- Limits: 50 goals per user. Goals are private to the owner; they never appear in the showcase.
- This is how triads are done: no official triad import (no licensed source).

### 1.7 Rules

- Every suggestion's only action is explicit ("Add to wishlist", which goes through the existing wishlist create path with the variant prefilled). Nothing is ever added automatically.
- The UI states that swatches are approximate screen colours.
- All reads are scoped to the session user; mutations use `updateMany`/`deleteMany where {id, userId}`.

### 1.8 New tables

- `colour_goals` (id, userId, name, note, preferredBrandIds String[], createdAt, updatedAt)
- `colour_goal_targets` (id, goalId → cascade, label, hex, tolerance, specialtyClass, position)
- `colour_suggestion_dismissals` (id, userId, key VarChar 160, createdAt; unique (userId, key)). Keys: `gap:<family>:<band>:<class>` and `suggest:<contextKey>:<variantId>`.

---

## 2. Remove share links

Round 2 has not shipped, so the removal edits round-2 code instead of layering a removal on top.

- Delete `src/app/share/**`, share-token generate/revoke/regenerate actions and their UI, token hashing helpers that only serve sharing, the `/share` exception in `src/lib/auth.config.ts`, and the `noindex` header rule in `next.config.ts`, with their tests.
- Edit the unshipped migration `20261210122000_showcase` so it no longer creates `shareTokenHash`, `shareCreatedAt` or their index; remove them from `schema.prisma`.
- Keep the in-app showcase (`/showcase`, `/showcase/[userId]`) and logged-in gift reservations unchanged.
- Update `CLAUDE.md` and `DECISIONS.md` (D3 now: in-app only; share link deferred).
- The sandbox database is rebuilt (the edited migration changes its checksum).

## 3. Resin — manual entry only

- Delete `src/app/api/catalog/resins/**`, `src/lib/catalog/shopify.ts`, `src/lib/catalog/cache.ts` (and tests), and the `resin` type from the catalogue browser and resin form.
- `Resin` gains `unit AmountUnit @default(ML)` (new enum `ML | G`), `openedAt DateTime?`, `expiresAt DateTime?`, `batch VarChar(64)?`. Existing rows become ML. Column names `bottleSize`/`usedML` stay (renaming is not additive); the UI labels amounts by `unit`.
- No conversion between ml and g anywhere. Resin usage logs record the resin's own unit.
- Table and form show the unit, opened date, expiry and batch; an "Expired" / "Expires within 30 days" badge.

## 4. Usage safety (A13)

- `UsageLog` gains `idempotencyKey VarChar(64)?` with unique `(userId, idempotencyKey)` (old rows stay null), and `itemName VarChar(128)?`.
- Every usage form generates `crypto.randomUUID()` once per dialog open and sends it. The usage schema accepts it as an optional UUID. In the existing transaction, a unique violation on that key means "already applied": the action returns success without a second deduction. Applies to the four item actions and the `/usage` page actions.
- Item foreign keys (`filamentId`, `resinId`, `paintId`, `supplyId`) change from `onDelete: Cascade` to `SetNull`. The user relation keeps Cascade.
- New logs store `itemName`; the migration backfills `itemName` for existing rows from the linked item.
- The usage history shows `itemName` with "(deleted)" when the item link is null.

## 5. Round-2 follow-ups

1. **Filament match-review** — `/filaments/link`, same pattern as `/paints/link`: suggestions by normalised brand + material + colour name, equal diameter, equal net weight when both are known; confirm or skip; never silent. `Filament` gains `catalogueLinkDismissedAt DateTime?`. UNLISTED variants/products are refused.
2. **Filament lines on `/ranges`** — OFD product lines (`ProductRange kind = FILAMENT`) get progress and follow like paint ranges. Progress counts distinct products (colours) owned, not spools or sizes.
3. **Colour-first filament picker** — one row per OFD product (colour); if it has more than one spool size, a second step picks the size; one size selects directly.
4. **Housekeeping** — tests for the apply-lock wait/timeout/reject paths (and stamp `now` after the lock is acquired); a test for the product-UNLISTED branch of `resolveCatalogueVariantId`; a test for the 64-character line slice; remove duplicate tests in `paints/link`; Paintdex fetch reuses `worker/src/catalogue/http.ts`; fix the 9 pre-existing lint errors (all outside protected paths, or skipped and listed if one is inside).

## 6. Migrations

All new migrations are additive, except the `UsageLog` foreign-key swap (drop and re-add constraints; no data loss) and the edit to the unshipped showcase migration. Order: resin fields → usage fields + FK swap + backfill → filament dismissal → colour columns → colour goal tables. The runbook gains the new migration names and a check that `UsageLog` row counts are unchanged.

## 7. Testing

- Unit tests (vitest, mocked Prisma) for each server action and query, including user scoping.
- Colour golden vectors: known hex → OKLab within 1e-4; family/band for a fixed palette; cross-class matching refused; unknown hex excluded.
- Usage: same key twice → one log, one deduction; deleting an item keeps its logs with `itemName`.
- Resin: g-unit resin logs usage in g; no ml/g conversion path exists.
- Sandbox rehearsal (section "Success criteria" item 4), then browser walkthrough of: explorer filters, similar paints, gaps + dismiss, a goal with three targets, add-to-wishlist from a suggestion, resin in grams with expiry, a double-submitted usage entry, deleting an item with history, filament match-review, filament range follow, the colour-first picker, and `/share/anything` returning 404.

## Out of scope

Price tracking, offers, price history, URL import and any server-side fetching of user URLs (D9, deferred); public share links and guest reservations; Spoolman/printer integration (D8); Telegram notifications; activating the root middleware; an EU resin storefront adapter.
