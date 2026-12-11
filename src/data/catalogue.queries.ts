import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { CatalogBrand, CatalogItem, CatalogSize } from "@/types/catalog.types";
import { paintTypeToFinish } from "@/lib/catalogue/paint-type";
import { toAppMaterial } from "@/lib/catalogue/ofd-material";
import { suggestPaintMatches, type PaintMatchSuggestion } from "@/lib/catalogue/match";
import { suggestFilamentMatches, type FilamentMatchSuggestion } from "@/lib/catalogue/filament-match";

/**
 * Resolves a submitted catalogue variant id to a real, same-kind variant.
 * A variant that has gone UNLISTED upstream may not be newly linked, but an
 * existing link to it (unchanged by this submission) stays allowed so a
 * record doesn't lose its link just because the catalogue removed the item.
 */
export async function resolveCatalogueVariantId(
  input: string | undefined,
  kind: "PAINT" | "FILAMENT" = "PAINT",
  existingId?: string | null,
): Promise<{ ok: true; id: string | null } | { ok: false }> {
  if (!input) return { ok: true, id: null };
  const v = await prisma.productVariant.findFirst({
    where: { id: input, product: { kind } },
    select: { id: true, status: true, product: { select: { status: true } } },
  });
  if (!v) return { ok: false };
  if (v.status === "UNLISTED" && input !== existingId) return { ok: false };
  if (v.product.status === "UNLISTED" && input !== existingId) return { ok: false };
  return { ok: true, id: v.id };
}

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

interface VariantOwnerDelegate {
  groupBy(args: {
    by: ["catalogueVariantId"];
    where: { userId: string; archived: boolean; catalogueVariantId: { in: string[] } };
    _count: { _all: true };
  }): Promise<{ catalogueVariantId: string | null; _count: { _all: number } }[]>;
}

/** How many non-archived inventory rows the viewer has linked to each catalogue variant. */
async function ownedCounts(model: VariantOwnerDelegate, userId: string, variantIds: string[]): Promise<Map<string, number>> {
  if (!variantIds.length) return new Map();
  const owned = await model.groupBy({
    by: ["catalogueVariantId"],
    where: { userId, archived: false, catalogueVariantId: { in: variantIds } },
    _count: { _all: true },
  });
  return new Map(owned.map((o) => [o.catalogueVariantId as string, o._count._all]));
}

/** Returns null while the catalogue holds no paints (callers fall back to the bundled list). */
export async function searchCataloguePaints(
  userId: string,
  opts: { brand?: string; search?: string; limit?: number },
): Promise<{ items: CatalogItem[]; brands: CatalogBrand[]; total: number } | null> {
  if ((await prisma.catalogueProduct.count({ where: { kind: "PAINT" } })) === 0) return null;

  const where: Prisma.CatalogueProductWhereInput = { kind: "PAINT", status: { not: "UNLISTED" } };
  if (opts.brand) where.brand = { name: { equals: opts.brand, mode: "insensitive" } };
  if (opts.search && opts.search.length >= 2) {
    const s = opts.search;
    where.OR = [
      { name: { contains: s, mode: "insensitive" } },
      { brand: { name: { contains: s, mode: "insensitive" } } },
      { range: { name: { contains: s, mode: "insensitive" } } },
      { variants: { some: { code: { contains: s, mode: "insensitive" }, status: { not: "UNLISTED" } } } },
    ];
  }

  const [products, brands, total] = await Promise.all([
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
    catalogueBrandSummary("PAINT", "paint"),
    prisma.catalogueProduct.count({ where }),
  ]);

  const variantIds = products.map((p) => p.variants[0]?.id).filter((id): id is string => !!id);
  const ownedBy = await ownedCounts(prisma.paint, userId, variantIds);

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
      line: p.range?.name?.slice(0, 64),
      finish: paintTypeToFinish(p.paintType, p.metallic),
      volume: v.volumeMl ?? undefined,
      productCode: v.code ?? undefined,
      status: p.status,
      owned: ownedBy.get(v.id) ?? 0,
    }];
  });

  return { items, brands, total };
}

/** A filament colour: OFD lists every spool size as its own product, so a colour is (brand, line, product name). */
const colourKey = (brandId: string, rangeId: string | null, name: string) => JSON.stringify([brandId, rangeId, name]);

function bySpoolSize(a: CatalogSize, b: CatalogSize): number {
  return (
    (a.weight ?? Infinity) - (b.weight ?? Infinity) ||
    (a.diameter ?? Infinity) - (b.diameter ?? Infinity) ||
    (a.label ?? "").localeCompare(b.label ?? "")
  );
}

/**
 * OFD sometimes lists the same spool size twice (two products or variants with the same
 * label/weight/diameter). Merge those into one: the owned variant wins when there is one
 * (so an owned duplicate never still offers "Add to wishlist"), otherwise the lowest id;
 * `owned` is summed across the group first.
 */
function dedupeSizes(sizes: CatalogSize[]): CatalogSize[] {
  const groups = new Map<string, CatalogSize[]>();
  for (const s of sizes) {
    const key = JSON.stringify([s.label, s.weight, s.diameter]);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.values()].map((group) => {
    if (group.length === 1) return group[0];
    const owned = group.reduce((n, s) => n + s.owned, 0);
    const kept = group.find((s) => s.owned > 0) ?? group.reduce((a, b) => (a.variantId < b.variantId ? a : b));
    return { ...kept, owned };
  });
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
    prisma.catalogueProduct.findMany({ where, orderBy, take: limit * 4, select: { brandId: true, rangeId: true, name: true } }),
    prisma.catalogueProduct.groupBy({ by: ["brandId", "rangeId", "name"], where: base }),
    opts.brand || words.length ? prisma.catalogueProduct.groupBy({ by: ["brandId", "rangeId", "name"], where }) : null,
  ]);

  const brandCounts = new Map<string, number>();
  for (const c of colours) brandCounts.set(c.brandId, (brandCounts.get(c.brandId) ?? 0) + 1);
  const brands = await brandChips(brandCounts, "filament");
  const total = (filteredColours ?? colours).length;

  const picked: { brandId: string; rangeId: string | null; name: string }[] = [];
  const seen = new Set<string>();
  for (const row of window) {
    const key = colourKey(row.brandId, row.rangeId, row.name);
    if (seen.has(key)) continue;
    if (picked.length === limit) break;
    seen.add(key);
    picked.push(row);
  }
  if (picked.length === 0) return { items: [], brands, total };

  const products = await prisma.catalogueProduct.findMany({
    where: { ...base, OR: picked.map((c) => ({ brandId: c.brandId, rangeId: c.rangeId, name: c.name })) },
    orderBy,
    select: {
      name: true, status: true, material: true, brandId: true, rangeId: true,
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
    const key = colourKey(p.brandId, p.rangeId, p.name);
    byColour.set(key, [...(byColour.get(key) ?? []), p]);
  }

  // Inventory widths: Filament.brand VARCHAR(64), color VARCHAR(64); itemForSize cuts the name to 128.
  const items = picked.flatMap((c): CatalogItem[] => {
    const members = byColour.get(colourKey(c.brandId, c.rangeId, c.name)) ?? [];
    const sizes = dedupeSizes(
      members.flatMap((p) => p.variants.map((v): CatalogSize => ({
        variantId: v.id,
        label: v.label,
        weight: v.netWeightG ?? undefined,
        diameter: v.diameterMm ?? undefined,
        emptySpoolWeight: v.emptySpoolWeightG ?? undefined,
        productCode: v.code ?? undefined,
        owned: ownedBy.get(v.id) ?? 0,
        status: p.status === "DISCONTINUED" || v.status === "DISCONTINUED" ? "DISCONTINUED" : "ACTIVE",
      }))),
    ).sort(bySpoolSize);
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

export async function getPaintLinkSuggestions(userId: string): Promise<PaintMatchSuggestion[]> {
  const paints = await prisma.paint.findMany({
    where: { userId, archived: false, catalogueVariantId: null, catalogueLinkDismissedAt: null },
    select: { id: true, name: true, brand: true, colorHex: true },
    orderBy: [{ brand: "asc" }, { name: "asc" }],
    take: 500,
  });
  if (paints.length === 0) return [];

  const products = await prisma.catalogueProduct.findMany({
    where: { kind: "PAINT", status: { not: "UNLISTED" } },
    select: {
      name: true,
      brand: { select: { name: true } },
      range: { select: { name: true } },
      variants: {
        where: { status: { not: "UNLISTED" } },
        orderBy: { id: "asc" },
        take: 1,
        select: { id: true, colorHex: true },
      },
    },
  });
  const catalogue = products.flatMap((p) =>
    p.variants[0]
      ? [{ variantId: p.variants[0].id, productName: p.name, brandName: p.brand.name, rangeName: p.range?.name ?? null, colorHex: p.variants[0].colorHex }]
      : [],
  );
  return suggestPaintMatches(paints, catalogue);
}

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
