import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { resolveCatalogueVariantId, searchCataloguePaints, getPaintLinkSuggestions } from "./catalogue.queries";

beforeEach(() => vi.clearAllMocks());

describe("resolveCatalogueVariantId", () => {
  it("treats empty input as no link", async () => {
    expect(await resolveCatalogueVariantId("")).toEqual({ ok: true, id: null });
    expect(await resolveCatalogueVariantId(undefined)).toEqual({ ok: true, id: null });
  });
  it("accepts an existing variant", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    expect(await resolveCatalogueVariantId("v1")).toEqual({ ok: true, id: "v1" });
  });
  it("rejects an unknown variant", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await resolveCatalogueVariantId("forged")).toEqual({ ok: false });
  });
  it("only resolves variants belonging to a PAINT product", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1" });
    await resolveCatalogueVariantId("v1");
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toMatchObject({
      id: "v1",
      product: { kind: "PAINT" },
    });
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

  it("selects a listed variant, not just the first by insertion order", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValue(1);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);
    prismaMock.paint.groupBy.mockResolvedValue([]);

    await searchCataloguePaints("user-1", {});
    const select = prismaMock.catalogueProduct.findMany.mock.calls[0][0].select;
    expect(select.variants).toEqual({
      where: { status: { not: "UNLISTED" } },
      orderBy: { id: "asc" },
      take: 1,
      select: { id: true, code: true, colorHex: true, volumeMl: true },
    });
  });

  it("never matches a product through an UNLISTED variant's code", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValue(1);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);

    await searchCataloguePaints("user-1", { search: "72.001" });
    const where = prismaMock.catalogueProduct.findMany.mock.calls[0][0].where;
    expect(where.OR).toContainEqual({
      variants: { some: { code: { contains: "72.001", mode: "insensitive" }, status: { not: "UNLISTED" } } },
    });
  });

  it("returns the total number of matches, not just the page size", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValueOnce(5403).mockResolvedValueOnce(812);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);

    const res = await searchCataloguePaints("user-1", { search: "red" });
    expect(res!.total).toBe(812);
    expect(prismaMock.catalogueProduct.count.mock.calls[1][0].where).toEqual(
      prismaMock.catalogueProduct.findMany.mock.calls[0][0].where,
    );
  });
});

describe("getPaintLinkSuggestions", () => {
  it("returns no suggestions without querying the catalogue when the user has no candidate paints", async () => {
    prismaMock.paint.findMany.mockResolvedValue([]);
    const res = await getPaintLinkSuggestions("user-1");
    expect(res).toEqual([]);
    expect(prismaMock.catalogueProduct.findMany).not.toHaveBeenCalled();
  });

  it("loads all paint products and lets the matcher do the normalised matching", async () => {
    prismaMock.paint.findMany.mockResolvedValue([
      { id: "pt1", name: "Abaddon Black", brand: "Warhammer", colorHex: "#231F20" },
    ]);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      {
        name: "Abaddon Black",
        brand: { name: "Warhammer" },
        range: { name: "Base" },
        variants: [{ id: "v1", colorHex: "#231F20" }],
      },
    ]);

    await getPaintLinkSuggestions("user-1");

    expect(prismaMock.paint.findMany.mock.calls[0][0].where).toEqual({
      userId: "user-1",
      archived: false,
      catalogueVariantId: null,
      catalogueLinkDismissedAt: null,
    });
    const productWhere = prismaMock.catalogueProduct.findMany.mock.calls[0][0].where;
    expect(productWhere).toEqual({ kind: "PAINT", status: { not: "UNLISTED" } });
    expect(productWhere.name).toBeUndefined();
  });
});
