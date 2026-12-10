import type { Prisma } from "@prisma/client";
import type { ImportPlan } from "./plan.js";

/** Keeps every `IN (…)` list far below PostgreSQL's 65535 bind-parameter limit. */
const CHUNK = 5_000;

function chunk<T>(xs: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
}

export interface ApplyCounts {
  created: number;
  updated: number;
  unchanged: number;
  unlisted: number;
}

export function countsOf<T>(plan: ImportPlan<T>): ApplyCounts {
  return { created: plan.create.length, updated: plan.update.length, unchanged: plan.unchanged.length, unlisted: plan.missing.length };
}

export function statusOf(item: { discontinued: boolean }): "ACTIVE" | "DISCONTINUED" {
  return item.discontinued ? "DISCONTINUED" : "ACTIVE";
}

/** Creates the source record that pins a freshly-created variant to its upstream item. */
export async function recordCreated(
  tx: Prisma.TransactionClient,
  sourceId: string,
  item: { externalId: string; contentHash: string },
  variantId: string,
  now: Date,
): Promise<void> {
  await tx.sourceRecord.create({
    data: {
      sourceId,
      externalId: item.externalId,
      variantId,
      contentHash: item.contentHash,
      payload: item as unknown as Prisma.InputJsonValue,
      lastSeenAt: now,
    },
  });
}

/** Updates the source record for a changed item and returns the variant/product it points at. */
export async function recordUpdated(
  tx: Prisma.TransactionClient,
  sourceId: string,
  item: { externalId: string; contentHash: string },
  now: Date,
): Promise<{ variantId: string; productId: string }> {
  const record = await tx.sourceRecord.update({
    where: { sourceId_externalId: { sourceId, externalId: item.externalId } },
    data: { contentHash: item.contentHash, payload: item as unknown as Prisma.InputJsonValue, lastSeenAt: now, missingSince: null },
    select: { variantId: true, variant: { select: { productId: true } } },
  });
  return { variantId: record.variantId, productId: record.variant.productId };
}

/** Touches `lastSeenAt` on records that matched upstream unchanged, chunked for the `IN` list. */
export async function touchUnchanged(tx: Prisma.TransactionClient, sourceId: string, ids: string[], now: Date): Promise<void> {
  for (const chunkIds of chunk(ids)) {
    await tx.sourceRecord.updateMany({ where: { sourceId, externalId: { in: chunkIds } }, data: { lastSeenAt: now } });
  }
}

/**
 * Marks records missing upstream as UNLISTED, along with the variants and
 * products they point at. Never deletes anything. Chunked for the `IN` list.
 */
export async function markMissing(tx: Prisma.TransactionClient, sourceId: string, ids: string[], now: Date): Promise<void> {
  for (const chunkIds of chunk(ids)) {
    const records = await tx.sourceRecord.findMany({
      where: { sourceId, externalId: { in: chunkIds } },
      select: { variantId: true, variant: { select: { productId: true } } },
    });
    await tx.sourceRecord.updateMany({ where: { sourceId, externalId: { in: chunkIds } }, data: { missingSince: now } });
    await tx.productVariant.updateMany({ where: { id: { in: records.map((r) => r.variantId) } }, data: { status: "UNLISTED" } });
    await tx.catalogueProduct.updateMany({
      where: { id: { in: records.map((r) => r.variant.productId) } },
      data: { status: "UNLISTED" },
    });
  }
}
