import type { Prisma } from "@prisma/client";
import type { ImportPlan } from "./plan.js";
import type { NormalisedPaint } from "./normalise.js";
import type { PaintdexRange } from "./paintdex/schema.js";
import { slugify } from "./normalise.js";
import { computeVariantColour } from "./colour.js";
import { type ApplyCounts, countsOf, markMissing, recordCreated, recordUpdated, statusOf, touchUnchanged } from "./source-records.js";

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
      where: { brandId_kind_slug: { brandId, kind: "PAINT", slug: r.slug } },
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
        variants: { create: { code: p.code, colorHex: p.colorHex, status: statusOf(p), ...computeVariantColour(p.colorHex) } },
      },
      include: { variants: { select: { id: true } } },
    });
    await recordCreated(tx, sourceId, p, product.variants[0].id, now);
  }

  for (const p of plan.update) {
    const { variantId, productId } = await recordUpdated(tx, sourceId, p, now);
    await tx.productVariant.update({
      where: { id: variantId },
      data: { code: p.code, colorHex: p.colorHex, status: statusOf(p), ...computeVariantColour(p.colorHex) },
    });
    await tx.catalogueProduct.update({
      where: { id: productId },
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

  await touchUnchanged(tx, sourceId, plan.unchanged, now);
  await markMissing(tx, sourceId, plan.missing, now);

  return countsOf(plan);
}
