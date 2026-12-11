import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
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
import { gapContext, gapKey, suggestionKey, targetContext } from "@/lib/colour/dismissal-keys";
import type { GapFilters } from "@/schemas/colour-gaps.schema";
import { MAX_GOALS, parseGoalClass, parseTolerance } from "@/schemas/colour-goal.schema";
import {
  NONE_TYPES,
  TECHNICAL_TYPE,
  TRANSLUCENT_TYPES,
  catalogueSpecialtyClass,
  paintSpecialtyClass,
  type SpecialtyClass,
} from "@/lib/colour/specialty";
import { nearestColour, rankColourMatches } from "@/lib/colour/match";
import { isNewRelease, NEW_RELEASE_WINDOW_DAYS } from "@/lib/catalogue/new-release";
import { sourceBaselines } from "@/data/range-progress.queries";
import { EXPLORER_PER_PAGE, type ExplorerFilters } from "@/schemas/paint-explorer.schema";
import type {
  CataloguePaintSummary,
  ColourGap,
  ColourGapsResult,
  ColourGoalView,
  GoalSuggestion,
  GoalTargetView,
  ExplorerOptions,
  ExplorerResult,
  ExplorerRow,
  OwnedPaintColour,
  SimilarCataloguePaint,
  SimilarOwnedPaint,
  SimilarPaintsResult,
} from "@/types/colour.types";

export const LISTED = { not: "UNLISTED" as const };
export const SIMILAR_LIMIT = 8;
const ID_MAX = 64;
/**
 * Cap on catalogue rows read from one OKLab box (the whole paint catalogue is ~5,400 rows).
 * A safety valve, not a correctness bound: today's boxes are far below it. Tasks 8-10 reuse
 * this shape and should keep the same cap rather than removing it.
 */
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

/**
 * The variant's OKLab for ranking: the stored worker columns when they were computed from the
 * current `colorHex`, otherwise recomputed from `colorHex` directly. A manual hex edit (or a
 * worker fill that hasn't run yet) leaves `colourComputedFrom` behind `colorHex`, and ranking
 * must never use that stale stored colour. Tasks 8-10 reuse this.
 */
export function effectiveLab(v: {
  colorHex: string | null;
  colourComputedFrom: string | null;
  oklabL: number | null;
  oklabA: number | null;
  oklabB: number | null;
}): Oklab | null {
  if (v.colourComputedFrom === v.colorHex) {
    const stored = storedLab(v);
    if (stored) return stored;
  }
  return hexToOklab(v.colorHex);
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
  colourComputedFrom: true,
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
    unlisted: v.status === "UNLISTED" || v.product.status === "UNLISTED",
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
    variants.map((v) => ({ item: v, lab: effectiveLab(v), specialtyClass: catalogueSpecialtyClass(v.product) })),
    { limit: SIMILAR_LIMIT },
  ).map((m) => ({ ...toCataloguePaintSummary(m.item, counts), deltaE: m.deltaE, band: m.band }));

  return { source: head, owned: ownedMatches, catalogue: catalogueMatches };
}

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

  // Count first so an out-of-range page (filters narrowed since the link was made, or a
  // hand-edited ?page=) can be clamped to the last real page before it's used to compute `skip`.
  const total = await prisma.productVariant.count({ where });
  const pageCount = Math.ceil(total / EXPLORER_PER_PAGE);
  const page = pageCount > 0 ? Math.min(f.page, pageCount) : 1;

  const variants = await prisma.productVariant.findMany({
    where,
    orderBy,
    skip: (page - 1) * EXPLORER_PER_PAGE,
    take: EXPLORER_PER_PAGE,
    select: EXPLORER_SELECT,
  });

  const rows: ExplorerRow[] = variants.map((v) => {
    const rec = v.sourceRecords[0];
    return {
      ...toCataloguePaintSummary(v, owned),
      wishlisted: wishlisted.has(v.id),
      isNew: rec ? isNewRelease(rec.firstSeenAt, baselines.get(rec.sourceId) ?? null, now) : false,
    };
  });
  return { rows, total, page, pageCount };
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
    prisma.colourSuggestionDismissal.findMany({
      where: { userId },
      select: { key: true },
      orderBy: { id: "asc" },
      take: DISMISSAL_TAKE,
    }),
    prisma.productVariant.findMany({
      where: {
        status: "ACTIVE",
        oklabL: { not: null },
        colourFamily: { not: null },
        lightnessBand: { not: null },
        product: { kind: "PAINT", status: "ACTIVE", AND: productAnd },
      },
      select: GAP_VARIANT_SELECT,
      orderBy: { id: "asc" },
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
    const lab = effectiveLab(v);
    if (!lab) continue;
    const k = cellKey(cellOfLab(lab));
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
    prisma.colourSuggestionDismissal.findMany({
      where: { userId },
      select: { key: true },
      orderBy: { id: "asc" },
      take: DISMISSAL_TAKE,
    }),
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
        orderBy: { id: "asc" },
        take: GOAL_TAKE,
      })
    : [];
  const candidates = variants.map((v) => ({ item: v, lab: effectiveLab(v), specialtyClass: catalogueSpecialtyClass(v.product) }));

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
