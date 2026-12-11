import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import {
  resolveCatalogueVariantId, searchCataloguePaints, searchCatalogueFilaments, getPaintLinkSuggestions, getFilamentLinkSuggestions,
} from "./catalogue.queries";

beforeEach(() => vi.clearAllMocks());

describe("resolveCatalogueVariantId", () => {
  it("treats empty input as no link", async () => {
    expect(await resolveCatalogueVariantId("")).toEqual({ ok: true, id: null });
    expect(await resolveCatalogueVariantId(undefined)).toEqual({ ok: true, id: null });
  });
  it("accepts an existing variant", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1", status: "ACTIVE", product: { status: "ACTIVE" } });
    expect(await resolveCatalogueVariantId("v1")).toEqual({ ok: true, id: "v1" });
  });
  it("rejects an unknown variant", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await resolveCatalogueVariantId("forged")).toEqual({ ok: false });
  });
  it("only resolves variants belonging to a PAINT product", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1", status: "ACTIVE", product: { status: "ACTIVE" } });
    await resolveCatalogueVariantId("v1");
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toMatchObject({
      id: "v1",
      product: { kind: "PAINT" },
    });
  });
  it("resolves filament variants only when asked for FILAMENT", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v9", status: "ACTIVE", product: { status: "ACTIVE" } });
    expect(await resolveCatalogueVariantId("v9", "FILAMENT")).toEqual({ ok: true, id: "v9" });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({ id: "v9", product: { kind: "FILAMENT" } });
  });
  it("refuses to newly link an UNLISTED variant", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1", status: "UNLISTED" });
    expect(await resolveCatalogueVariantId("v1")).toEqual({ ok: false });
  });
  it("keeps an unchanged link to a variant that has since gone UNLISTED", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1", status: "UNLISTED", product: { status: "ACTIVE" } });
    expect(await resolveCatalogueVariantId("v1", "PAINT", "v1")).toEqual({ ok: true, id: "v1" });
  });
  it("still refuses an UNLISTED variant when switching from a different existing link", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v2", status: "UNLISTED" });
    expect(await resolveCatalogueVariantId("v2", "PAINT", "v1")).toEqual({ ok: false });
  });
  it("refuses a variant whose product has gone UNLISTED, unless it is the unchanged link", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({ id: "v1", status: "ACTIVE", product: { status: "UNLISTED" } });
    expect(await resolveCatalogueVariantId("v1")).toEqual({ ok: false });
    expect(await resolveCatalogueVariantId("v1", "PAINT", "v2")).toEqual({ ok: false });
    expect(await resolveCatalogueVariantId("v1", "PAINT", "v1")).toEqual({ ok: true, id: "v1" });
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

  it("cuts the catalogue line to 64 characters, the Paint.line column width", async () => {
    prismaMock.catalogueProduct.count.mockResolvedValue(1);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      {
        id: "p1", name: "Abaddon Black", status: "ACTIVE", paintType: "opaque", metallic: false,
        brand: { name: "Warhammer" }, range: { name: "x".repeat(100) },
        variants: [{ id: "v1", code: null, colorHex: "#231F20", volumeMl: null }],
      },
    ]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);
    prismaMock.paint.groupBy.mockResolvedValue([]);
    const res = await searchCataloguePaints("user-1", {});
    expect(res!.items[0].line).toBe("x".repeat(64));
  });
});

describe("searchCatalogueFilaments", () => {
  function spool(id: string, name: string, variant: Record<string, unknown>) {
    return {
      id, name, status: "ACTIVE", material: "PA11-CF", brandId: "b1", rangeId: "r1",
      brand: { name: "Prusament" }, range: { name: "Prusament PA11 CF" },
      variants: [{ code: null, colorHex: "#1A1A1A", diameterMm: 1.75, emptySpoolWeightG: 193, status: "ACTIVE", ...variant }],
    };
  }
  const kg = spool("p1", "Galaxy Black", { id: "v1", label: "1 kg · 1.75 mm", code: "PRM-1", netWeightG: 1000 });
  const twoKg = spool("p2", "Galaxy Black", { id: "v2", label: "2 kg · 1.75 mm", netWeightG: 2000 });
  const halfKg = spool("p3", "Galaxy Black", { id: "v3", label: "0.5 kg · 1.75 mm", netWeightG: 500 });
  const jet = spool("p4", "Jet Black", { id: "v4", label: "1 kg · 1.75 mm", netWeightG: 1000 });
  const rowOf = (p: { brandId: string; rangeId: string | null; name: string }) => ({ brandId: p.brandId, rangeId: p.rangeId, name: p.name });

  /** `window` answers the colour-window query, `products` the size query; colour groups follow the window. */
  function mockCatalogue(window: { brandId: string; rangeId: string | null; name: string }[], products: unknown[]) {
    prismaMock.catalogueProduct.findMany.mockImplementation((args: { select: { variants?: unknown } }) =>
      Promise.resolve(args.select.variants ? products : window),
    );
    const groups = [...new Map(window.map((w) => [JSON.stringify(w), w])).values()];
    prismaMock.catalogueProduct.groupBy.mockResolvedValue(groups);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1", name: "Prusament" }]);
    prismaMock.filament.groupBy.mockResolvedValue([]);
  }
  /** The groupBy call order is fixed: colours (base, always called) first, filteredColours (if any) second. */
  const filteredGroupBy = () => prismaMock.catalogueProduct.groupBy.mock.calls[1]?.[0];

  it("returns an empty result, not null, before the first OFD sync", async () => {
    mockCatalogue([], []);
    expect(await searchCatalogueFilaments("user-1", {})).toEqual({ items: [], brands: [], total: 0 });
    expect(prismaMock.catalogueProduct.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.catalogueProduct.findMany.mock.calls[0][0].where).toEqual({ kind: "FILAMENT", status: { not: "UNLISTED" } });
  });

  it("returns one row per colour with its sizes by weight, summed ownership and no price", async () => {
    mockCatalogue([kg, twoKg, halfKg].map(rowOf), [twoKg, kg, halfKg]);
    prismaMock.filament.groupBy.mockResolvedValue([{ catalogueVariantId: "v1", _count: { _all: 2 } }]);
    const res = await searchCatalogueFilaments("user-1", {});
    expect(res.items).toEqual([{
      id: "v3", name: "Prusament PA11 CF Galaxy Black", brand: "Prusament", type: "filament",
      color: "Galaxy Black", colorHex: "#1A1A1A", material: "Nylon", line: "Prusament PA11 CF",
      status: "ACTIVE", owned: 2,
      sizes: [
        { variantId: "v3", label: "0.5 kg · 1.75 mm", weight: 500, diameter: 1.75, emptySpoolWeight: 193, owned: 0, status: "ACTIVE" },
        { variantId: "v1", label: "1 kg · 1.75 mm", weight: 1000, diameter: 1.75, emptySpoolWeight: 193, productCode: "PRM-1", owned: 2, status: "ACTIVE" },
        { variantId: "v2", label: "2 kg · 1.75 mm", weight: 2000, diameter: 1.75, emptySpoolWeight: 193, owned: 0, status: "ACTIVE" },
      ],
    }]);
    expect(res.brands).toEqual([{ id: "b1", name: "Prusament", type: "filament", itemCount: 1 }]);
    expect(res.total).toBe(1);
    expect(prismaMock.catalogueProduct.findMany.mock.calls[1][0].where).toEqual({
      kind: "FILAMENT", status: { not: "UNLISTED" }, OR: [{ brandId: "b1", rangeId: "r1", name: "Galaxy Black" }],
    });
    expect(prismaMock.filament.groupBy.mock.calls[0][0].where).toEqual({
      userId: "user-1", archived: false, catalogueVariantId: { in: ["v2", "v1", "v3"] },
    });
  });

  it("stops at the colour limit but loads every size of the last colour", async () => {
    mockCatalogue([kg, twoKg, jet].map(rowOf), [kg, twoKg]);
    const res = await searchCatalogueFilaments("user-1", { limit: 1 });
    const windowArgs = prismaMock.catalogueProduct.findMany.mock.calls[0][0];
    expect(windowArgs.take).toBe(4);
    expect(windowArgs.select).toEqual({ brandId: true, rangeId: true, name: true });
    const sizeQueryArgs = prismaMock.catalogueProduct.findMany.mock.calls[1][0];
    expect(sizeQueryArgs.where.OR).toEqual([{ brandId: "b1", rangeId: "r1", name: "Galaxy Black" }]);
    expect(sizeQueryArgs.take).toBeUndefined();
    expect(res.items.map((i) => i.sizes?.map((s) => s.variantId))).toEqual([["v1", "v2"]]);
    expect(res.total).toBe(2);
    expect(filteredGroupBy()).toBeUndefined();
  });

  it("counts filtered colours, and marks a colour discontinued only when every size is", async () => {
    mockCatalogue([kg, twoKg, jet].map(rowOf), [{ ...kg, status: "DISCONTINUED" }, twoKg, { ...jet, status: "DISCONTINUED" }]);
    let groupByCalls = 0;
    prismaMock.catalogueProduct.groupBy.mockImplementation(() =>
      Promise.resolve(groupByCalls++ === 0
        ? ["A", "B", "C", "D", "E"].map((name) => ({ brandId: "b1", rangeId: "r1", name }))
        : [{ brandId: "b1", rangeId: "r1", name: "Galaxy Black" }, { brandId: "b1", rangeId: "r1", name: "Jet Black" }]),
    );
    const res = await searchCatalogueFilaments("user-1", { brand: "prusament" });
    expect(res.items.map((i) => [i.color, i.status])).toEqual([["Galaxy Black", "ACTIVE"], ["Jet Black", "DISCONTINUED"]]);
    expect(res.items[0].sizes?.map((s) => s.status)).toEqual(["DISCONTINUED", "ACTIVE"]);
    expect(res.total).toBe(2);
    expect(res.brands[0].itemCount).toBe(5);
    expect(filteredGroupBy()?.where).toEqual(prismaMock.catalogueProduct.findMany.mock.calls[0][0].where);
    expect(filteredGroupBy()?.where.brand).toEqual({ name: { equals: "prusament", mode: "insensitive" } });
  });

  it("keeps colours from different brands separate when both have a null rangeId and the same name", async () => {
    const polymakerBlack = { ...spool("pb", "Black", { id: "vb", label: "1 kg · 1.75 mm", netWeightG: 1000 }), brandId: "b2", rangeId: null, brand: { name: "Polymaker" }, range: null };
    const prusamentBlack = { ...spool("pa", "Black", { id: "va", label: "1 kg · 1.75 mm", netWeightG: 1000 }), rangeId: null, range: null };
    mockCatalogue([prusamentBlack, polymakerBlack].map(rowOf), [prusamentBlack, polymakerBlack]);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1", name: "Prusament" }, { id: "b2", name: "Polymaker" }]);
    const res = await searchCatalogueFilaments("user-1", {});
    expect(res.items).toHaveLength(2);
    expect(res.items.map((i) => [i.brand, i.color])).toEqual([["Prusament", "Black"], ["Polymaker", "Black"]]);
    expect(res.total).toBe(2);
  });

  it("dedupes identical spool sizes, keeping the owned variant and summing owned across the duplicates", async () => {
    const dup1 = spool("p5", "Galaxy Black", { id: "v5", label: "1 kg · 1.75 mm", netWeightG: 1000 });
    const dup2 = spool("p6", "Galaxy Black", { id: "v6", label: "1 kg · 1.75 mm", netWeightG: 1000 });
    mockCatalogue([dup1, dup2].map(rowOf), [dup1, dup2]);
    prismaMock.filament.groupBy.mockResolvedValue([{ catalogueVariantId: "v6", _count: { _all: 1 } }]);

    const res = await searchCatalogueFilaments("user-1", {});

    expect(res.items).toHaveLength(1);
    expect(res.items[0].sizes).toEqual([
      { variantId: "v6", label: "1 kg · 1.75 mm", weight: 1000, diameter: 1.75, emptySpoolWeight: 193, owned: 1, status: "ACTIVE" },
    ]);
    expect(res.items[0].owned).toBe(1);
  });

  it("keeps the lowest id when neither of two identical sizes is owned", async () => {
    const dup1 = spool("p5", "Galaxy Black", { id: "v5", label: "1 kg · 1.75 mm", netWeightG: 1000 });
    const dup2 = spool("p6", "Galaxy Black", { id: "v6", label: "1 kg · 1.75 mm", netWeightG: 1000 });
    mockCatalogue([dup2, dup1].map(rowOf), [dup2, dup1]);

    const res = await searchCatalogueFilaments("user-1", {});

    expect(res.items[0].sizes).toEqual([
      { variantId: "v5", label: "1 kg · 1.75 mm", weight: 1000, diameter: 1.75, emptySpoolWeight: 193, owned: 0, status: "ACTIVE" },
    ]);
  });

  it("requires every search word (2+ chars, max 5) to match a name, material, brand, range or listed code/GTIN", async () => {
    mockCatalogue([], []);
    await searchCatalogueFilaments("user-1", { search: "prusament  galaxy x" });
    const where = prismaMock.catalogueProduct.findMany.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(2);
    expect(where.AND[1].OR).toContainEqual({ name: { contains: "galaxy", mode: "insensitive" } });
    expect(where.AND[1].OR).toContainEqual({
      variants: { some: { status: { not: "UNLISTED" }, OR: [{ code: { contains: "galaxy", mode: "insensitive" } }, { gtin: "galaxy" }] } },
    });
    expect(filteredGroupBy()).toEqual({ by: ["brandId", "rangeId", "name"], where });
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

describe("getFilamentLinkSuggestions", () => {
  it("does not query the catalogue when the user has no candidate filaments", async () => {
    prismaMock.filament.findMany.mockResolvedValue([]);
    expect(await getFilamentLinkSuggestions("user-1")).toEqual([]);
    expect(prismaMock.catalogueProduct.findMany).not.toHaveBeenCalled();
  });

  it("only reads the user's unlinked, undismissed filaments and listed FILAMENT spools", async () => {
    prismaMock.filament.findMany.mockResolvedValue([
      { id: "f1", name: "Galaxy Black", brand: "Prusament", material: "PLA", color: "Galaxy Black", colorHex: "#1C1C1C", diameter: 1.75, spoolWeight: 1000 },
    ]);
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      {
        name: "Galaxy Black", material: "PLA", brand: { name: "Prusament" }, range: { name: "PLA" },
        variants: [{ id: "v1", label: "1 kg · 1.75 mm", colorHex: "#1E1E1E", diameterMm: 1.75, netWeightG: 1000 }],
      },
    ]);
    const res = await getFilamentLinkSuggestions("user-1");
    expect(prismaMock.filament.findMany.mock.calls[0][0].where).toEqual({
      userId: "user-1", archived: false, catalogueVariantId: null, catalogueLinkDismissedAt: null,
    });
    expect(prismaMock.catalogueProduct.findMany.mock.calls[0][0].where).toEqual({ kind: "FILAMENT", status: { not: "UNLISTED" } });
    expect(prismaMock.catalogueProduct.findMany.mock.calls[0][0].select.variants.where).toEqual({ status: { not: "UNLISTED" } });
    expect(res[0].candidates.map((c) => c.variantId)).toEqual(["v1"]);
  });
});
