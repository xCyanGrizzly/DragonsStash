import type { Prisma } from "@prisma/client";
import { type ApplyCounts, countsOf, markMissing, recordCreated, recordUpdated, statusOf, touchUnchanged } from "../source-records.js";
import type { ImportPlan } from "../plan.js";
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

async function ensureBrandsAndRanges(tx: Prisma.TransactionClient, spools: NormalisedSpool[]) {
  const brandIds = new Map<string, string>();
  for (const s of spools) {
    if (brandIds.has(s.brandSlug)) continue;
    // update: {} — a brand another source already created keeps the name that source gave it.
    const b = await tx.catalogueBrand.upsert({
      where: { slug: s.brandSlug },
      create: { slug: s.brandSlug, name: s.brandName },
      update: {},
      select: { id: true },
    });
    brandIds.set(s.brandSlug, b.id);
  }

  const rangeIds = new Map<string, string>();
  for (const s of spools) {
    const key = `${s.brandSlug}|${s.rangeSlug}`;
    if (rangeIds.has(key)) continue;
    const brandId = brandIds.get(s.brandSlug)!;
    const data = { name: s.rangeName, line: s.material, format: null, discontinued: s.rangeDiscontinued };
    const r = await tx.productRange.upsert({
      where: { brandId_kind_slug: { brandId, kind: "FILAMENT", slug: s.rangeSlug } },
      create: { brandId, kind: "FILAMENT", slug: s.rangeSlug, ...data },
      update: data,
      select: { id: true },
    });
    rangeIds.set(key, r.id);
  }
  return { brandIds, rangeIds };
}

/**
 * Apply a planned OFD import inside one transaction. Writes catalogue tables
 * only — never inventory, wishlist or price data — and deletes nothing:
 * spools missing upstream become UNLISTED. Moved spools are renamed first so
 * the plan's updates find their records under the new uuid.
 */
export async function applyFilamentImport(
  tx: Prisma.TransactionClient,
  args: { sourceId: string; plan: ImportPlan<NormalisedSpool>; renames: Rename[]; now: Date },
): Promise<ApplyCounts> {
  const { sourceId, plan, renames, now } = args;

  for (const r of renames) {
    await tx.sourceRecord.update({
      where: { sourceId_externalId: { sourceId, externalId: r.from } },
      data: { externalId: r.to },
    });
  }

  const { brandIds, rangeIds } = await ensureBrandsAndRanges(tx, [...plan.create, ...plan.update]);
  const productData = (s: NormalisedSpool) => ({
    brandId: brandIds.get(s.brandSlug)!,
    rangeId: rangeIds.get(`${s.brandSlug}|${s.rangeSlug}`) ?? null,
    name: s.name,
    status: statusOf(s),
    material: s.material,
  });

  for (const s of plan.create) {
    const product = await tx.catalogueProduct.create({
      data: { kind: "FILAMENT", ...productData(s), variants: { create: variantData(s) } },
      include: { variants: { select: { id: true } } },
    });
    await recordCreated(tx, sourceId, s, product.variants[0].id, now);
  }

  for (const s of plan.update) {
    const { variantId, productId } = await recordUpdated(tx, sourceId, s, now);
    await tx.productVariant.update({ where: { id: variantId }, data: variantData(s) });
    await tx.catalogueProduct.update({ where: { id: productId }, data: productData(s) });
  }

  await touchUnchanged(tx, sourceId, plan.unchanged, now);
  await markMissing(tx, sourceId, plan.missing, now);

  return countsOf(plan);
}
