import { describe, it, expect, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { applyFilamentImport } from "./apply.js";
import { normaliseOfdSpool, type NormalisedSpool } from "./normalise.js";
import { parseOfdDump } from "./schema.js";
import { ofdDump } from "./fixture.js";
import type { ImportPlan } from "../plan.js";

const spool = normaliseOfdSpool(parseOfdDump(ofdDump()).spools[0]);
const now = new Date("2026-12-10T12:00:00Z");
const OLD = "66666666-6666-4666-8666-666666666666";
const emptyPlan: ImportPlan<NormalisedSpool> = { create: [], update: [], unchanged: [], missing: [] };

/** Only the methods the importer may call. There is deliberately no delete method. */
function txMock() {
  return {
    catalogueBrand: { upsert: vi.fn(async (_args: unknown) => ({ id: "brand-1" })) },
    productRange: { upsert: vi.fn(async (_args: unknown) => ({ id: "range-1" })) },
    catalogueProduct: {
      create: vi.fn(async (_args: unknown) => ({ id: "prod-1", variants: [{ id: "var-1" }] })),
      update: vi.fn(async (_args: unknown) => ({})),
      updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
    },
    productVariant: {
      update: vi.fn(async (_args: unknown) => ({})),
      updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
    },
    sourceRecord: {
      create: vi.fn(async (_args: unknown) => ({})),
      update: vi.fn(async (_args: unknown) => ({ variantId: "var-1", variant: { productId: "prod-1" } })),
      updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
      findMany: vi.fn(async (_args: unknown): Promise<Array<{ variantId: string; variant: { productId: string } }>> => []),
    },
  };
}
const asTx = (tx: ReturnType<typeof txMock>) => tx as unknown as Prisma.TransactionClient;

describe("applyFilamentImport", () => {
  it("creates a FILAMENT product with spool data, never a price, and leaves a shared brand's name alone", async () => {
    const tx = txMock();
    const counts = await applyFilamentImport(asTx(tx), { sourceId: "src-ofd", plan: { ...emptyPlan, create: [spool] }, renames: [], now });
    expect(counts).toEqual({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
    expect(tx.catalogueBrand.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: "prusament" }, update: {} }));
    expect(tx.productRange.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { brandId_kind_slug: { brandId: "brand-1", kind: "FILAMENT", slug: "prusament-pla-2a2a2a2a" } },
        update: { name: "Prusament PLA", line: "PLA", format: null, discontinued: false },
      }),
    );
    const data = (tx.catalogueProduct.create.mock.calls[0][0] as { data: Record<string, unknown> & { variants: { create: Record<string, unknown> } } }).data;
    expect(data).toMatchObject({ kind: "FILAMENT", name: "Galaxy Black", material: "PLA", rangeId: "range-1", brandId: "brand-1" });
    expect(data.variants.create).toEqual({
      label: "1 kg · 1.75 mm",
      code: "PRM-PLA-GB-1000",
      gtin: "8594173675193",
      colorHex: "#3D3E3D",
      netWeightG: 1000,
      emptySpoolWeightG: 186,
      diameterMm: 1.75,
      status: "ACTIVE",
      colourComputedFrom: "#3D3E3D",
      colourFamily: "grey",
      lightnessBand: "dark",
      oklabL: expect.closeTo(0.362532, 4),
      oklabA: expect.closeTo(-0.001782, 4),
      oklabB: expect.closeTo(0.001223, 4),
      oklchC: expect.closeTo(0.002161, 4),
      oklchH: expect.closeTo(145.530794, 4),
    });
    expect(JSON.stringify(tx.catalogueProduct.create.mock.calls)).not.toMatch(/price|cost/i);
    expect(JSON.stringify(tx.sourceRecord.create.mock.calls)).not.toMatch(/price|cost/i);
    expect(tx.sourceRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ sourceId: "src-ofd", externalId: spool.externalId, variantId: "var-1", lastSeenAt: now }),
    });
  });

  it("renames moved records before updating them", async () => {
    const tx = txMock();
    await applyFilamentImport(asTx(tx), {
      sourceId: "src-ofd",
      plan: { ...emptyPlan, update: [spool] },
      renames: [{ from: OLD, to: spool.externalId }],
      now,
    });
    const [rename, update] = tx.sourceRecord.update.mock.calls.map((c) => c[0]);
    expect(rename).toEqual({
      where: { sourceId_externalId: { sourceId: "src-ofd", externalId: OLD } },
      data: { externalId: spool.externalId },
    });
    expect(update).toMatchObject({ where: { sourceId_externalId: { sourceId: "src-ofd", externalId: spool.externalId } } });
    expect(JSON.stringify(tx.sourceRecord.update.mock.calls)).not.toMatch(/price|cost/i);
    expect(tx.productVariant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "var-1" },
        data: expect.objectContaining({ netWeightG: 1000, status: "ACTIVE", colourComputedFrom: "#3D3E3D", colourFamily: "grey" }),
      }),
    );
  });

  it("splits large id lists into chunks of at most 5000", async () => {
    const tx = txMock();
    const unchanged = Array.from({ length: 12_001 }, (_, i) => `u-${i}`);
    await applyFilamentImport(asTx(tx), { sourceId: "src-ofd", plan: { ...emptyPlan, unchanged }, renames: [], now });
    const sizes = tx.sourceRecord.updateMany.mock.calls.map(
      (c) => (c[0] as { where: { externalId: { in: string[] } } }).where.externalId.in.length,
    );
    expect(sizes).toEqual([5000, 5000, 2001]);
  });

  it("marks missing spools UNLISTED and deletes nothing", async () => {
    const tx = txMock();
    tx.sourceRecord.findMany.mockResolvedValueOnce([{ variantId: "var-9", variant: { productId: "prod-9" } }]);
    const counts = await applyFilamentImport(asTx(tx), { sourceId: "src-ofd", plan: { ...emptyPlan, missing: ["gone"] }, renames: [], now });
    expect(counts.unlisted).toBe(1);
    expect(tx.sourceRecord.updateMany).toHaveBeenCalledWith({ where: { sourceId: "src-ofd", externalId: { in: ["gone"] } }, data: { missingSince: now } });
    expect(tx.productVariant.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["var-9"] } }, data: { status: "UNLISTED" } });
    expect(tx.catalogueProduct.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["prod-9"] } }, data: { status: "UNLISTED" } });
  });
});
