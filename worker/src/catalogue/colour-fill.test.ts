import { describe, it, expect, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {}, pool: {} }));

import { fillVariantColours } from "./colour-fill.js";

function clientMock(batches: Array<Array<{ id: string; colorHex: string | null }>>) {
  const queryRaw = vi.fn();
  for (const b of batches) queryRaw.mockResolvedValueOnce(b);
  queryRaw.mockResolvedValue([]);
  return {
    $queryRaw: queryRaw,
    productVariant: { updateMany: vi.fn(async (_args: unknown) => ({ count: 1 })) },
  };
}
type Client = Parameters<typeof fillVariantColours>[0];

describe("fillVariantColours", () => {
  it("only selects variants whose hex differs from the hex their colour came from", async () => {
    const client = clientMock([]);
    expect(await fillVariantColours(client as unknown as Client)).toBe(0);
    const sql = (client.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join("?");
    expect(sql).toContain('"colorHex" IS DISTINCT FROM "colourComputedFrom"');
    expect(sql).toContain('FROM "product_variants"');
    expect(sql).toMatch(/ORDER BY "id"/);
    expect(client.productVariant.updateMany).not.toHaveBeenCalled();
  });

  it("writes the computed columns guarded on the hex it read, batch after batch", async () => {
    const client = clientMock([
      [{ id: "a", colorHex: "#FF0000" }, { id: "b", colorHex: null }],
      [{ id: "c", colorHex: "#0D407F" }],
    ]);
    expect(await fillVariantColours(client as unknown as Client, { batchSize: 2 })).toBe(3);
    expect(client.productVariant.updateMany).toHaveBeenCalledTimes(3);
    expect(client.productVariant.updateMany.mock.calls[0][0]).toEqual({
      where: { id: "a", colorHex: "#FF0000" },
      data: expect.objectContaining({ colourComputedFrom: "#FF0000", colourFamily: "red", lightnessBand: "mid" }),
    });
    expect(client.productVariant.updateMany.mock.calls[1][0]).toEqual({
      where: { id: "b", colorHex: null },
      data: expect.objectContaining({ colourComputedFrom: null, colourFamily: null, oklabL: null }),
    });
    // Second query continues after the last id of the first batch (keyset cursor).
    expect(client.$queryRaw.mock.calls[1]).toContain("b");
    // A short batch ends the loop.
    expect(client.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it("counts only rows that were actually updated (a hex changed under it is left for next time)", async () => {
    const client = clientMock([[{ id: "a", colorHex: "#FF0000" }]]);
    client.productVariant.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await fillVariantColours(client as unknown as Client)).toBe(0);
  });
});
