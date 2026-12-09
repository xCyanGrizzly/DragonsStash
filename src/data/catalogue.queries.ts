import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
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
