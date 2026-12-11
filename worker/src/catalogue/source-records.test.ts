import { describe, it, expect, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { countsOf, markMissing, recordCreated, recordUpdated, statusOf, touchUnchanged } from "./source-records.js";
import type { ImportPlan } from "./plan.js";

const now = new Date("2026-12-10T12:00:00Z");

function txMock() {
  return {
    productVariant: { updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })) },
    catalogueProduct: { updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })) },
    sourceRecord: {
      create: vi.fn(async (_args: unknown) => ({})),
      update: vi.fn(async (_args: unknown) => ({ variantId: "var-1", variant: { productId: "prod-1" } })),
      updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
      findMany: vi.fn(async (_args: unknown): Promise<Array<{ variantId: string; variant: { productId: string } }>> => []),
    },
  };
}
const asTx = (tx: ReturnType<typeof txMock>) => tx as unknown as Prisma.TransactionClient;

describe("statusOf", () => {
  it("is ACTIVE when not discontinued", () => expect(statusOf({ discontinued: false })).toBe("ACTIVE"));
  it("is DISCONTINUED when discontinued", () => expect(statusOf({ discontinued: true })).toBe("DISCONTINUED"));
});

describe("countsOf", () => {
  it("counts each bucket of a plan", () => {
    const plan: ImportPlan<unknown> = { create: [1], update: [1, 2], unchanged: ["a", "b", "c"], missing: [] };
    expect(countsOf(plan)).toEqual({ created: 1, updated: 2, unchanged: 3, unlisted: 0 });
  });
});

describe("recordCreated", () => {
  it("creates a source record for the new variant, storing the item as payload", async () => {
    const tx = txMock();
    const item = { externalId: "ext-1", contentHash: "hash-1", color: "red" };
    await recordCreated(asTx(tx), "src-1", item, "var-9", now);
    expect(tx.sourceRecord.create).toHaveBeenCalledWith({
      data: { sourceId: "src-1", externalId: "ext-1", variantId: "var-9", contentHash: "hash-1", payload: item, lastSeenAt: now },
    });
  });
});

describe("recordUpdated", () => {
  it("updates the source record and returns the variant/product ids", async () => {
    const tx = txMock();
    const item = { externalId: "ext-1", contentHash: "hash-2", color: "blue" };
    const result = await recordUpdated(asTx(tx), "src-1", item, now);
    expect(tx.sourceRecord.update).toHaveBeenCalledWith({
      where: { sourceId_externalId: { sourceId: "src-1", externalId: "ext-1" } },
      data: { contentHash: "hash-2", payload: item, lastSeenAt: now, missingSince: null },
      select: { variantId: true, variant: { select: { productId: true } } },
    });
    expect(result).toEqual({ variantId: "var-1", productId: "prod-1" });
  });
});

describe("touchUnchanged", () => {
  it("does nothing for an empty list", async () => {
    const tx = txMock();
    await touchUnchanged(asTx(tx), "src-1", [], now);
    expect(tx.sourceRecord.updateMany).not.toHaveBeenCalled();
  });

  it("splits large id lists into chunks of at most 5000", async () => {
    const tx = txMock();
    const ids = Array.from({ length: 12_001 }, (_, i) => `u-${i}`);
    await touchUnchanged(asTx(tx), "src-1", ids, now);
    const sizes = tx.sourceRecord.updateMany.mock.calls.map((c) => (c[0] as { where: { externalId: { in: string[] } } }).where.externalId.in.length);
    expect(sizes).toEqual([5000, 5000, 2001]);
    expect(tx.sourceRecord.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ sourceId: "src-1" }), data: { lastSeenAt: now } }),
    );
  });
});

describe("markMissing", () => {
  it("does nothing for an empty list", async () => {
    const tx = txMock();
    await markMissing(asTx(tx), "src-1", [], now);
    expect(tx.sourceRecord.findMany).not.toHaveBeenCalled();
  });

  it("unlists the held variants and products but deletes nothing", async () => {
    const tx = txMock();
    tx.sourceRecord.findMany.mockResolvedValueOnce([{ variantId: "var-9", variant: { productId: "prod-9" } }]);
    await markMissing(asTx(tx), "src-1", ["gone"], now);
    expect(tx.sourceRecord.updateMany).toHaveBeenCalledWith({ where: { sourceId: "src-1", externalId: { in: ["gone"] } }, data: { missingSince: now } });
    expect(tx.productVariant.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["var-9"] } }, data: { status: "UNLISTED" } });
    expect(tx.catalogueProduct.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["prod-9"] } }, data: { status: "UNLISTED" } });
  });

  it("splits large id lists into chunks of at most 5000", async () => {
    const tx = txMock();
    const ids = Array.from({ length: 10_001 }, (_, i) => `m-${i}`);
    await markMissing(asTx(tx), "src-1", ids, now);
    const sizes = tx.sourceRecord.findMany.mock.calls.map((c) => (c[0] as { where: { externalId: { in: string[] } } }).where.externalId.in.length);
    expect(sizes).toEqual([5000, 5000, 1]);
  });
});
