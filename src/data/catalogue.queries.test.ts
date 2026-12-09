import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { resolveCatalogueVariantId, searchCataloguePaints } from "./catalogue.queries";

beforeEach(() => vi.clearAllMocks());

describe("resolveCatalogueVariantId", () => {
  it("treats empty input as no link", async () => {
    expect(await resolveCatalogueVariantId("")).toEqual({ ok: true, id: null });
    expect(await resolveCatalogueVariantId(undefined)).toEqual({ ok: true, id: null });
  });
  it("accepts an existing variant", async () => {
    prismaMock.productVariant.findUnique.mockResolvedValue({ id: "v1" });
    expect(await resolveCatalogueVariantId("v1")).toEqual({ ok: true, id: "v1" });
  });
  it("rejects an unknown variant", async () => {
    prismaMock.productVariant.findUnique.mockResolvedValue(null);
    expect(await resolveCatalogueVariantId("forged")).toEqual({ ok: false });
  });
});

describe("searchCataloguePaints", () => {
  it("returns null when the catalogue has no paints yet", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValue(0);
    expect(await searchCataloguePaints("user-1", {})).toBeNull();
  });

  it("maps products to catalogue items with owned counts", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValue(1);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      {
        id: "p1", name: "Abaddon Black", status: "ACTIVE", paintType: "opaque", metallic: false,
        brand: { name: "Warhammer" }, range: { name: "Base" },
        variants: [{ id: "v1", code: null, colorHex: "#231F20", volumeMl: null }],
      },
    ]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([{ brandId: "b1", _count: { _all: 1 } }]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1", name: "Warhammer" }]);
    prismaMock.paint.groupBy.mockResolvedValue([{ catalogueVariantId: "v1", _count: { _all: 2 } }]);

    const res = await searchCataloguePaints("user-1", { search: "abaddon" });
    expect(res!.items[0]).toMatchObject({
      id: "v1", variantId: "v1", name: "Abaddon Black", brand: "Warhammer", line: "Base",
      color: "Abaddon Black", colorHex: "#231F20", finish: "Matte", owned: 2, status: "ACTIVE", type: "paint",
    });
    expect(res!.brands).toEqual([{ id: "b1", name: "Warhammer", type: "paint", itemCount: 1 }]);
    expect(prismaMock.paint.groupBy.mock.calls[0][0].where).toMatchObject({ userId: "user-1", archived: false });
  });
});
