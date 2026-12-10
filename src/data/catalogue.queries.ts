import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { CatalogBrand, CatalogItem } from "@/types/catalog.types";
import { paintTypeToFinish } from "@/lib/catalogue/paint-type";
import { suggestPaintMatches, type PaintMatchSuggestion } from "@/lib/catalogue/match";

export async function resolveCatalogueVariantId(
  input: string | undefined,
): Promise<{ ok: true; id: string | null } | { ok: false }> {
  if (!input) return { ok: true, id: null };
  const v = await prisma.productVariant.findFirst({ where: { id: input, product: { kind: "PAINT" } }, select: { id: true } });
  return v ? { ok: true, id: v.id } : { ok: false };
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
