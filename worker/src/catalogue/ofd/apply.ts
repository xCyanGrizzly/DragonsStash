import type { Prisma } from "@prisma/client";
import type { ApplyCounts } from "../apply.js";
import type { ImportPlan } from "../plan.js";
import type { NormalisedSpool, Rename } from "./normalise.js";

/** Keeps every `IN (…)` list far below PostgreSQL's 65535 bind-parameter limit. */
const CHUNK = 5_000;

function chunk<T>(xs: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
}

function statusOf(s: NormalisedSpool) {
  return s.discontinued ? ("DISCONTINUED" as const) : ("ACTIVE" as const);
}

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
    await tx.sourceRecord.create({
      data: {
        sourceId,
        externalId: s.externalId,
        variantId: product.variants[0].id,
        contentHash: s.contentHash,
        payload: s as unknown as Prisma.InputJsonValue,
        lastSeenAt: now,
      },
    });
  }

  for (const s of plan.update) {
    const record = await tx.sourceRecord.update({
      where: { sourceId_externalId: { sourceId, externalId: s.externalId } },
      data: { contentHash: s.contentHash, payload: s as unknown as Prisma.InputJsonValue, lastSeenAt: now, missingSince: null },
      select: { variantId: true, variant: { select: { productId: true } } },
    });
    await tx.productVariant.update({ where: { id: record.variantId }, data: variantData(s) });
    await tx.catalogueProduct.update({ where: { id: record.variant.productId }, data: productData(s) });
  }

  for (const ids of chunk(plan.unchanged)) {
    await tx.sourceRecord.updateMany({ where: { sourceId, externalId: { in: ids } }, data: { lastSeenAt: now } });
  }

  for (const ids of chunk(plan.missing)) {
    const records = await tx.sourceRecord.findMany({
      where: { sourceId, externalId: { in: ids } },
      select: { variantId: true, variant: { select: { productId: true } } },
    });
    await tx.sourceRecord.updateMany({ where: { sourceId, externalId: { in: ids } }, data: { missingSince: now } });
    await tx.productVariant.updateMany({ where: { id: { in: records.map((r) => r.variantId) } }, data: { status: "UNLISTED" } });
    await tx.catalogueProduct.updateMany({
      where: { id: { in: records.map((r) => r.variant.productId) } },
      data: { status: "UNLISTED" },
    });
  }

  return { created: plan.create.length, updated: plan.update.length, unchanged: plan.unchanged.length, unlisted: plan.missing.length };
}
