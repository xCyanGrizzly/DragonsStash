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
