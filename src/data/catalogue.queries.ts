import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { CatalogBrand, CatalogItem } from "@/types/catalog.types";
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
