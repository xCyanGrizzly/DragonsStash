import { describe, it, expect, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { applyPaintImport } from "./apply.js";
import { normalisePaintdexPaint, type NormalisedPaint } from "./normalise.js";
import type { ImportPlan } from "./plan.js";

const paint = normalisePaintdexPaint(
  { id: "army-painter-abomination-gore", name: "Abomination Gore", brand: "Army Painter", range: "Warpaints", type: "opaque", hex: "#A32F26", code: "WP1401", discontinued: false, metallic: false },
  new Map([["Army Painter|Warpaints", "warpaints"]]),
);
const now = new Date("2026-12-10T12:00:00Z");
const emptyPlan: ImportPlan<NormalisedPaint> = { create: [], update: [], unchanged: [], missing: [] };

/** Only the methods the importer may call; there is deliberately no delete and no inventory model. */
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

const colourOfA32F26 = {
  colourComputedFrom: "#A32F26",
  colourFamily: "brown",
  lightnessBand: "mid",
  oklabL: expect.closeTo(0.481604, 4),
  oklabA: expect.closeTo(0.134885, 4),
  oklabB: expect.closeTo(0.073519, 4),
  oklchC: expect.closeTo(0.153619, 4),
  oklchH: expect.closeTo(28.59261, 4),
};

describe("applyPaintImport colour columns", () => {
  it("computes the colour columns when a variant is created", async () => {
    const tx = txMock();
    await applyPaintImport(asTx(tx), { sourceId: "src-pd", plan: { ...emptyPlan, create: [paint] }, ranges: [], now });
    const data = (tx.catalogueProduct.create.mock.calls[0][0] as { data: { variants: { create: Record<string, unknown> } } }).data;
    expect(data.variants.create).toEqual({ code: "WP1401", colorHex: "#A32F26", status: "ACTIVE", ...colourOfA32F26 });
  });

  it("recomputes them in the same write that changes the hex", async () => {
    const tx = txMock();
    await applyPaintImport(asTx(tx), { sourceId: "src-pd", plan: { ...emptyPlan, update: [paint] }, ranges: [], now });
    expect(tx.productVariant.update).toHaveBeenCalledWith({
      where: { id: "var-1" },
      data: { code: "WP1401", colorHex: "#A32F26", status: "ACTIVE", ...colourOfA32F26 },
    });
  });

  it("does not rewrite unchanged variants", async () => {
    const tx = txMock();
    await applyPaintImport(asTx(tx), { sourceId: "src-pd", plan: { ...emptyPlan, unchanged: ["army-painter-abomination-gore"] }, ranges: [], now });
    expect(tx.productVariant.update).not.toHaveBeenCalled();
  });
});
