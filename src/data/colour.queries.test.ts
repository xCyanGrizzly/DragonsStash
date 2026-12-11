import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";
import { hexToOklab } from "@/lib/colour/oklab";
import { colourFamily, lightnessBand } from "@/lib/colour/classify";
import { oklabToOklch } from "@/lib/colour/oklab";
import { NONE_TYPES, SPECIALTY_CLASSES, TECHNICAL_TYPE, TRANSLUCENT_TYPES, catalogueSpecialtyClass } from "@/lib/colour/specialty";
import type { Prisma } from "@prisma/client";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { effectiveLab, getColourGaps, getColourGoals, getExplorerOptions, getPaintExplorer, getSimilarPaints, oklabBoxWhere, specialtyWhere, toCataloguePaintSummary, type CataloguePaintRowData } from "./colour.queries";
import type { ExplorerFilters } from "@/schemas/paint-explorer.schema";

beforeEach(() => vi.clearAllMocks());

function paint(id: string, hex: string, finish = "Matte", extra: Record<string, unknown> = {}) {
  return { id, name: `Paint ${id}`, brand: "Citadel", colorHex: hex, finish, catalogueVariantId: null, catalogueVariant: null, ...extra };
}

/** `colourComputedFrom` defaults to the current hex (the common, non-stale case). */
function variant(id: string, hex: string, product: Record<string, unknown> = {}, status = "ACTIVE", colourComputedFrom: string | null = hex) {
  const lab = hexToOklab(hex)!;
  return {
    id, colorHex: hex, status, oklabL: lab.L, oklabA: lab.a, oklabB: lab.b, colourComputedFrom,
    product: {
      name: `Cat ${id}`, status: "ACTIVE", paintType: "opaque", metallic: false,
      brand: { name: "Vallejo" }, range: { name: "Model Color" }, ...product,
    },
  };
}

/** Evaluates a `specialtyWhere` result against a plain product, matching Prisma/SQL semantics (NOT IN never matches NULL). */
function matchesWhere(where: Prisma.CatalogueProductWhereInput, product: { paintType: string | null; metallic: boolean }): boolean {
  for (const key of Object.keys(where)) {
    if (key !== "metallic" && key !== "paintType" && key !== "OR") throw new Error(`unhandled where key: ${key}`);
  }
  if (where.metallic !== undefined && where.metallic !== product.metallic) return false;
  if ("paintType" in where && !matchesCondition(where.paintType, product.paintType)) return false;
  if (where.OR) {
    const conds = where.OR as Prisma.CatalogueProductWhereInput[];
    if (!conds.some((c) => matchesWhere(c, product))) return false;
  }
  return true;
}

function matchesCondition(cond: unknown, value: string | null): boolean {
  if (cond === undefined) return true;
  if (cond === null) return value === null;
  if (typeof cond === "string") return value === cond;
  const c = cond as { in?: readonly string[]; notIn?: readonly string[] };
  if (c.in) return value !== null && c.in.includes(value);
  if (c.notIn) return value !== null && !c.notIn.includes(value);
  throw new Error(`unhandled condition: ${JSON.stringify(cond)}`);
}

describe("specialtyWhere", () => {
  it("maps each class onto product columns and keeps a null paint type opaque", () => {
    expect(specialtyWhere("METALLIC")).toEqual({ metallic: true });
    expect(specialtyWhere("TRANSLUCENT")).toEqual({ metallic: false, paintType: { in: ["contrast", "wash", "glaze", "ink"] } });
    expect(specialtyWhere("TECHNICAL")).toEqual({ metallic: false, paintType: "technical" });
    expect(specialtyWhere("NONE")).toEqual({ metallic: false, paintType: { in: ["varnish", "medium"] } });
    expect(specialtyWhere("OPAQUE")).toEqual({
      metallic: false,
      OR: [{ paintType: null }, { paintType: { notIn: ["contrast", "wash", "glaze", "ink", "technical", "varnish", "medium"] } }],
    });
  });

  const paintTypes = [null, "", ...TRANSLUCENT_TYPES, ...NONE_TYPES, TECHNICAL_TYPE, "opaque", "primer"];
  it.each(paintTypes.flatMap((paintType) => [true, false].map((metallic) => [paintType, metallic] as const)))(
    "agrees with catalogueSpecialtyClass for paintType=%s metallic=%s",
    (paintType, metallic) => {
      const product = { paintType, metallic };
      const cls = catalogueSpecialtyClass(product);
      expect(SPECIALTY_CLASSES.filter((c) => matchesWhere(specialtyWhere(c), product))).toEqual([cls]);
    },
  );
});

describe("getSimilarPaints", () => {
  it("restricts catalogue candidates to the source's class and an OKLab box", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(paint("p1", "#B0B0C0", "Metallic"));
    prismaMock.paint.findMany.mockResolvedValue([]);
    prismaMock.productVariant.findMany.mockResolvedValue([
      variant("v-metal", "#B4B4C4", { metallic: true }),
      // Same colour, wrong class: dropped by the exact check even if the database returned it.
      variant("v-flat", "#B0B0C0"),
    ]);

    const res = await getSimilarPaints("user-1", { paintId: "p1" });

    const where = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    const lab = hexToOklab("#B0B0C0")!;
    expect(where.oklabL.gte).toBeCloseTo(lab.L - 0.1, 10);
    expect(where.oklabL.lte).toBeCloseTo(lab.L + 0.1, 10);
    expect(where.oklabA.gte).toBeCloseTo(lab.a - 0.1, 10);
    expect(where.oklabA.lte).toBeCloseTo(lab.a + 0.1, 10);
    expect(where.oklabB.gte).toBeCloseTo(lab.b - 0.1, 10);
    expect(where.oklabB.lte).toBeCloseTo(lab.b + 0.1, 10);
    expect(where).toMatchObject({
      status: { not: "UNLISTED" },
      product: { kind: "PAINT", status: { not: "UNLISTED" }, AND: [{ metallic: true }] },
    });
    expect(res!.source.specialtyClass).toBe("METALLIC");
    expect(res!.catalogue.map((c) => c.variantId)).toEqual(["v-metal"]);
    expect(res!.catalogue[0].band).toBe("close");
  });

  it("returns nothing for a NONE or hex-less source", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(paint("p1", "#DDDDDD", "Varnish"));
    expect(await getSimilarPaints("user-1", { paintId: "p1" })).toEqual({
      source: { name: "Paint p1", brandName: "Citadel", colorHex: "#DDDDDD", specialtyClass: "NONE" },
      owned: [],
      catalogue: [],
    });

    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v1", colorHex: null, product: { name: "Mystery", paintType: "opaque", metallic: false, brand: { name: "X" } },
    });
    expect(await getSimilarPaints("user-1", { variantId: "v1" })).toMatchObject({ owned: [], catalogue: [] });

    expect(prismaMock.paint.findMany).not.toHaveBeenCalled();
    expect(prismaMock.productVariant.findMany).not.toHaveBeenCalled();
  });

  it("only reads the session user's paint", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(null);
    expect(await getSimilarPaints("user-1", { paintId: "p-other" })).toBeNull();
    expect(prismaMock.paint.findFirst.mock.calls[0][0].where).toEqual({ id: "p-other", userId: "user-1" });
  });

  it("refuses an UNLISTED or non-paint variant and an oversized id", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await getSimilarPaints("user-1", { variantId: "v9" })).toBeNull();
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({
      id: "v9", status: { not: "UNLISTED" }, product: { kind: "PAINT", status: { not: "UNLISTED" } },
    });
    expect(await getSimilarPaints("user-1", { variantId: "x".repeat(65) })).toBeNull();
    expect(prismaMock.productVariant.findFirst).toHaveBeenCalledTimes(1);
  });

  it("ranks the user's other non-archived paints of the same class, nearest first, capped at 8", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(paint("src", "#C00000"));
    prismaMock.paint.findMany.mockResolvedValue([
      paint("src", "#C00000"),
      paint("metal", "#C00000", "Metallic"),
      paint("far", "#00C000"),
      ...Array.from({ length: 10 }, (_, i) => paint(`n${i}`, `#C${i}0000`)),
    ]);
    prismaMock.productVariant.findMany.mockResolvedValue([]);

    const res = await getSimilarPaints("user-1", { paintId: "src" });

    expect(prismaMock.paint.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1", archived: false });
    expect(res!.owned.map((o) => o.id)).toEqual(["n0", "n1", "n2", "n3", "n4", "n5", "n6", "n7"]);
    expect(res!.owned[0]).toMatchObject({ deltaE: 0, band: "close" });
  });

  it("marks owned and discontinued catalogue matches and skips the source's own variant", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v-src", colorHex: "#2050A0", product: { name: "Blue", paintType: null, metallic: false, brand: { name: "Vallejo" } },
    });
    prismaMock.paint.findMany.mockResolvedValue([
      paint("p1", "#2050A0", "Matte", { catalogueVariantId: "v-own" }),
      paint("p2", "#2050A0", "Matte", { catalogueVariantId: "v-own" }),
    ]);
    prismaMock.productVariant.findMany.mockResolvedValue([
      variant("v-own", "#2252A2"),
      variant("v-old", "#2454A4", { status: "DISCONTINUED" }),
    ]);

    const res = await getSimilarPaints("user-1", { variantId: "v-src" });

    const where = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    expect(where.id).toEqual({ not: "v-src" });
    expect(where.product.AND).toEqual([specialtyWhere("OPAQUE")]);
    expect(res!.catalogue.map((c) => [c.variantId, c.owned, c.discontinued])).toEqual([["v-own", 2, false], ["v-old", 0, true]]);
    expect(res!.owned.map((o) => o.id)).toEqual(["p1", "p2"]);
  });

  it("excludes a paint source's own linked catalogue variant from the catalogue candidate query", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(paint("p1", "#2050A0", "Matte", { catalogueVariantId: "v-own" }));
    prismaMock.paint.findMany.mockResolvedValue([]);
    prismaMock.productVariant.findMany.mockResolvedValue([variant("v-own", "#2050A0")]);

    await getSimilarPaints("user-1", { paintId: "p1" });

    const where = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    expect(where.id).toEqual({ not: "v-own" });
  });

  it("badges a DISCONTINUED variant whose product is still ACTIVE", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v-src", colorHex: "#2050A0", product: { name: "Blue", paintType: null, metallic: false, brand: { name: "Vallejo" } },
    });
    prismaMock.paint.findMany.mockResolvedValue([]);
    prismaMock.productVariant.findMany.mockResolvedValue([variant("v-disc", "#2050A0", {}, "DISCONTINUED")]);

    const res = await getSimilarPaints("user-1", { variantId: "v-src" });

    expect(res!.catalogue).toMatchObject([{ variantId: "v-disc", discontinued: true }]);
  });

  it("returns nothing for a NONE variant source and runs no candidate queries", async () => {
    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v1", colorHex: "#445566", product: { name: "Varnish", paintType: "varnish", metallic: false, brand: { name: "X" } },
    });

    const res = await getSimilarPaints("user-1", { variantId: "v1" });

    expect(res).toEqual({
      source: { name: "Varnish", brandName: "X", colorHex: "#445566", specialtyClass: "NONE" },
      owned: [],
      catalogue: [],
    });
    expect(prismaMock.paint.findMany).not.toHaveBeenCalled();
    expect(prismaMock.productVariant.findMany).not.toHaveBeenCalled();
  });

  it("ranks a catalogue candidate on its current hex, not a stale stored OKLab", async () => {
    prismaMock.paint.findFirst.mockResolvedValue(paint("p1", "#2050A0"));
    prismaMock.paint.findMany.mockResolvedValue([]);
    const staleLab = hexToOklab("#204F9F")!;
    prismaMock.productVariant.findMany.mockResolvedValue([
      {
        id: "v-stale",
        colorHex: "#2050A0",
        status: "ACTIVE",
        oklabL: staleLab.L,
        oklabA: staleLab.a,
        oklabB: staleLab.b,
        colourComputedFrom: "#204F9F",
        product: { name: "Stale", status: "ACTIVE", paintType: null, metallic: false, brand: { name: "X" }, range: null },
      },
    ]);

    const res = await getSimilarPaints("user-1", { paintId: "p1" });

    // The source and the candidate share the same current hex, so the exact-ranked ΔE must be 0 —
    // it would be a small but non-zero value if the stale stored columns were used instead.
    expect(res!.catalogue[0]).toMatchObject({ variantId: "v-stale", band: "close" });
    expect(res!.catalogue[0].deltaE).toBeCloseTo(0, 10);
  });
});

describe("effectiveLab", () => {
  it("uses the stored OKLab when colourComputedFrom matches the current hex", () => {
    const lab = hexToOklab("#112233")!;
    expect(
      effectiveLab({ colorHex: "#112233", colourComputedFrom: "#112233", oklabL: lab.L, oklabA: lab.a, oklabB: lab.b }),
    ).toEqual(lab);
  });

  it("recomputes from the current hex when colourComputedFrom is stale or missing", () => {
    const lab = hexToOklab("#112233")!;
    expect(
      effectiveLab({ colorHex: "#112233", colourComputedFrom: "#000000", oklabL: 0.9, oklabA: 0.9, oklabB: 0.9 }),
    ).toEqual(lab);
    expect(
      effectiveLab({ colorHex: "#112233", colourComputedFrom: null, oklabL: null, oklabA: null, oklabB: null }),
    ).toEqual(lab);
  });

  it("returns null when the current hex is invalid and there's no fresh fallback", () => {
    expect(effectiveLab({ colorHex: null, colourComputedFrom: null, oklabL: null, oklabA: null, oklabB: null })).toBeNull();
  });
});

describe("toCataloguePaintSummary", () => {
  it("flags unlisted when either the variant or the product is UNLISTED, so the row can hide its Similar link", () => {
    const v = (id: string, product: Record<string, unknown> = {}, status = "ACTIVE") =>
      variant(id, "#2050A0", product, status) as CataloguePaintRowData;
    expect(toCataloguePaintSummary(v("v1", {}, "UNLISTED"), new Map())).toMatchObject({ unlisted: true });
    expect(toCataloguePaintSummary(v("v2", { status: "UNLISTED" }), new Map())).toMatchObject({ unlisted: true });
    expect(toCataloguePaintSummary(v("v3"), new Map())).toMatchObject({ unlisted: false });
  });
});

describe("getPaintExplorer", () => {
  const base: ExplorerFilters = { fresh: false, includeUnlisted: false, sort: "name", page: 1 };

  function mockExplorer(opts: {
    paints?: unknown[]; wishes?: unknown[]; follows?: unknown[]; runs?: unknown[]; variants?: unknown[]; total?: number;
  } = {}) {
    prismaMock.paint.findMany.mockResolvedValue(opts.paints ?? []);
    prismaMock.wishlistItem.findMany.mockResolvedValue(opts.wishes ?? []);
    prismaMock.rangeFollow.findMany.mockResolvedValue(opts.follows ?? []);
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue(opts.runs ?? []);
    prismaMock.productVariant.findMany.mockResolvedValue(opts.variants ?? []);
    prismaMock.productVariant.count.mockResolvedValue(opts.total ?? 0);
  }

  it("hides UNLISTED unless asked and filters colour on the stored columns", async () => {
    mockExplorer();
    await getPaintExplorer("user-1", { ...base, family: "blue", band: "light", specialty: "METALLIC", brandId: "b1" });
    const where = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      status: { not: "UNLISTED" },
      colourFamily: "blue",
      lightnessBand: "light",
      product: { kind: "PAINT", status: { not: "UNLISTED" }, AND: [{ brandId: "b1" }, { metallic: true }] },
    });
    expect(prismaMock.productVariant.count.mock.calls[0][0]).toEqual({ where });

    vi.clearAllMocks();
    mockExplorer();
    await getPaintExplorer("user-1", { ...base, includeUnlisted: true });
    const all = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    expect(all.status).toBeUndefined();
    expect(all.product.status).toBeUndefined();
  });

  it("filters by ownership from the session user's linked paints and open wishlist items", async () => {
    mockExplorer({ paints: [{ catalogueVariantId: "v1" }], wishes: [{ catalogueVariantId: "v2" }] });
    await getPaintExplorer("user-1", { ...base, ownership: "owned" });
    await getPaintExplorer("user-1", { ...base, ownership: "missing" });
    await getPaintExplorer("user-1", { ...base, ownership: "wishlisted" });
    expect(prismaMock.productVariant.findMany.mock.calls.map((c) => c[0].where.AND)).toEqual([
      [{ id: { in: ["v1"] } }],
      [{ id: { notIn: ["v1"] } }],
      [{ id: { in: ["v2"] } }],
    ]);
    expect(prismaMock.paint.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1", archived: false, catalogueVariantId: { not: null } });
    expect(prismaMock.wishlistItem.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1", purchasedAt: null, catalogueVariantId: { not: null } });
  });

  it("returns an empty page without reading variants when 'new in followed ranges' has nothing to show", async () => {
    mockExplorer({ follows: [], runs: [{ sourceId: "s1", _min: { finishedAt: new Date("2026-12-01T00:00:00Z") } }] });
    expect(await getPaintExplorer("user-1", { ...base, fresh: true })).toEqual({ rows: [], total: 0, page: 1, pageCount: 0 });
    expect(prismaMock.productVariant.findMany).not.toHaveBeenCalled();
  });

  it("limits 'new in followed ranges' to followed ranges and post-baseline records", async () => {
    const now = new Date("2026-12-20T00:00:00Z");
    const baseline = new Date("2026-12-01T00:00:00Z");
    mockExplorer({ follows: [{ rangeId: "r1" }], runs: [{ sourceId: "s1", _min: { finishedAt: baseline } }] });
    await getPaintExplorer("user-1", { ...base, fresh: true }, now);
    const where = prismaMock.productVariant.findMany.mock.calls[0][0].where;
    expect(where.product.AND).toContainEqual({ rangeId: { in: ["r1"] } });
    expect(where.AND).toContainEqual({
      sourceRecords: {
        some: {
          missingSince: null,
          OR: [{ sourceId: "s1", firstSeenAt: { gt: baseline, gte: new Date("2026-11-20T00:00:00Z"), lte: now } }],
        },
      },
    });
  });

  it("sorts by hue then lightness and pages 48 at a time", async () => {
    mockExplorer({ total: 100 });
    const res = await getPaintExplorer("user-1", { ...base, sort: "hue", page: 2 });
    const args = prismaMock.productVariant.findMany.mock.calls[0][0];
    expect(args.orderBy).toEqual([{ oklchH: { sort: "asc", nulls: "last" } }, { oklabL: "asc" }, { id: "asc" }]);
    expect(args.skip).toBe(48);
    expect(args.take).toBe(48);
    expect(res).toMatchObject({ total: 100, page: 2, pageCount: 3 });
  });

  it("clamps an out-of-range page to the last page", async () => {
    mockExplorer({ total: 50 });
    const res = await getPaintExplorer("user-1", { ...base, page: 5 });
    const args = prismaMock.productVariant.findMany.mock.calls[0][0];
    expect(args.skip).toBe(48); // (2-1)*48, pageCount = ceil(50/48) = 2
    expect(res).toMatchObject({ total: 50, page: 2, pageCount: 2 });
  });

  it("maps rows with owned, wishlisted, new and unlisted flags", async () => {
    const now = new Date("2026-12-20T00:00:00Z");
    mockExplorer({
      paints: [{ catalogueVariantId: "v1" }, { catalogueVariantId: "v1" }],
      wishes: [{ catalogueVariantId: "v1" }],
      runs: [{ sourceId: "s1", _min: { finishedAt: new Date("2026-12-01T00:00:00Z") } }],
      variants: [{ ...variant("v1", "#2050A0", {}, "UNLISTED"), sourceRecords: [{ sourceId: "s1", firstSeenAt: new Date("2026-12-18T00:00:00Z") }] }],
      total: 1,
    });
    const res = await getPaintExplorer("user-1", { ...base, includeUnlisted: true }, now);
    expect(res.rows).toEqual([{
      variantId: "v1", name: "Cat v1", brandName: "Vallejo", rangeName: "Model Color", colorHex: "#2050A0",
      discontinued: false, owned: 2, wishlisted: true, isNew: true, unlisted: true,
    }]);
  });
});

describe("getExplorerOptions", () => {
  it("lists listed-PAINT brands, and a brand's PAINT ranges only when a brand id is given", async () => {
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1", name: "Vallejo" }]);
    prismaMock.productRange.findMany.mockResolvedValue([{ id: "r1", name: "Model Color" }]);

    expect(await getExplorerOptions("b1")).toEqual({
      brands: [{ id: "b1", name: "Vallejo" }],
      ranges: [{ id: "r1", name: "Model Color" }],
    });
    expect(prismaMock.catalogueBrand.findMany.mock.calls[0][0]).toMatchObject({
      where: { products: { some: { kind: "PAINT", status: { not: "UNLISTED" } } } },
    });
    expect(prismaMock.productRange.findMany.mock.calls[0][0]).toMatchObject({
      where: { brandId: "b1", kind: "PAINT" },
    });

    vi.clearAllMocks();
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);
    expect(await getExplorerOptions()).toEqual({ brands: [], ranges: [] });
    expect(prismaMock.productRange.findMany).not.toHaveBeenCalled();
  });
});

describe("getColourGaps", () => {
  const opaque = { specialty: "OPAQUE" as const, brandIds: [], paintTypes: [] };

  /** A catalogue variant with the family and band the worker would store. */
  function gapVariant(id: string, hex: string, product: Record<string, unknown> = {}) {
    const lab = hexToOklab(hex)!;
    return { ...variant(id, hex, product), colourFamily: colourFamily(oklabToOklch(lab)), lightnessBand: lightnessBand(lab.L) };
  }

  function mockGaps(opts: { paints?: unknown[]; wishes?: unknown[]; dismissed?: string[]; variants?: unknown[] }) {
    prismaMock.paint.findMany.mockResolvedValue(opts.paints ?? []);
    prismaMock.wishlistItem.findMany.mockResolvedValue(opts.wishes ?? []);
    prismaMock.colourSuggestionDismissal.findMany.mockResolvedValue((opts.dismissed ?? []).map((key) => ({ key })));
    prismaMock.productVariant.findMany.mockResolvedValue(opts.variants ?? []);
  }

  it("reports a gap only where nothing owned of the class sits and the catalogue has an ACTIVE paint", async () => {
    mockGaps({
      paints: [paint("p1", "#2050A0")],
      variants: [gapVariant("v-dark", "#1E4E9E"), gapVariant("v-light", "#9CC3F0"), gapVariant("v-white", "#F2F2F2")],
    });

    const res = await getColourGaps("user-1", opaque);

    expect(res.gaps.map((g) => g.key)).toEqual(["gap:blue:light:OPAQUE", "gap:white:light:OPAQUE"]);
    expect(res.gaps[0]).toMatchObject({
      label: "light blue",
      explanation: "No light blue. Nearest owned: Paint p1, ΔE 0.38",
      catalogueCount: 1,
    });
    expect(res).toMatchObject({ specialty: "OPAQUE", ownedCount: 1, unknownCount: 0, dismissedCount: 0 });
  });

  it("ignores owned paints of another class or with an unknown colour", async () => {
    mockGaps({
      paints: [paint("m", "#9CC3F0", "Metallic"), paint("u", "not-a-hex")],
      variants: [gapVariant("v-light", "#9CC3F0")],
    });

    const res = await getColourGaps("user-1", opaque);

    expect(res.gaps.map((g) => g.key)).toEqual(["gap:blue:light:OPAQUE"]);
    expect(res.gaps[0].explanation).toBe("No light blue. You own no opaque paints with a known colour yet.");
    expect(res).toMatchObject({ ownedCount: 0, unknownCount: 1 });
  });

  it("reads ACTIVE catalogue paints with the class, brand and type filters, and only the session user's dismissals", async () => {
    mockGaps({});
    await getColourGaps("user-1", { specialty: "OPAQUE", brandIds: ["b1"], paintTypes: ["opaque"] });
    expect(prismaMock.productVariant.findMany.mock.calls[0][0].where).toEqual({
      status: "ACTIVE",
      oklabL: { not: null },
      colourFamily: { not: null },
      lightnessBand: { not: null },
      product: {
        kind: "PAINT",
        status: "ACTIVE",
        AND: [specialtyWhere("OPAQUE"), { brandId: { in: ["b1"] } }, { paintType: { in: ["opaque"] } }],
      },
    });
    expect(prismaMock.colourSuggestionDismissal.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1" });
  });

  it("suggests the five paints nearest the cell centre, skipping owned and dismissed ones", async () => {
    mockGaps({
      paints: [paint("p1", "#2050A0", "Matte", { catalogueVariantId: "v-a" })],
      wishes: [{ catalogueVariantId: "v-d" }],
      dismissed: ["suggest:gap-blue-light-OPAQUE:v-c"],
      variants: [
        gapVariant("v-g", "#7FAEE0"),
        gapVariant("v-a", "#9CC3F0"),
        gapVariant("v-f", "#88B4E6"),
        gapVariant("v-b", "#A8CCF2"),
        gapVariant("v-c", "#94BEEC"),
        gapVariant("v-e", "#8FB8E8"),
        gapVariant("v-d", "#B0D0F4"),
      ],
    });

    const [gap] = (await getColourGaps("user-1", opaque)).gaps;

    expect(gap.key).toBe("gap:blue:light:OPAQUE");
    expect(gap.catalogueCount).toBe(7);
    expect(gap.suggestions.map((s) => s.variantId)).toEqual(["v-b", "v-d", "v-e", "v-f", "v-g"]);
    expect(gap.suggestions[1]).toMatchObject({ wishlisted: true, dismissKey: "suggest:gap-blue-light-OPAQUE:v-d" });
  });

  it("hides a dismissed gap and counts it", async () => {
    mockGaps({ dismissed: ["gap:blue:light:OPAQUE"], variants: [gapVariant("v-light", "#9CC3F0")] });
    const res = await getColourGaps("user-1", opaque);
    expect(res.gaps).toEqual([]);
    expect(res.dismissedCount).toBe(1);
  });

  it("places a stale row in the cell of its current hex, not the stored family/band of the old one", async () => {
    // Worker stored family/band for this old hex (near-black); colourComputedFrom still points at
    // it, but colorHex has since moved to a near-white hex the worker hasn't re-classified yet.
    const oldHex = "#202020";
    const newHex = "#F5F5F5";
    const oldLab = hexToOklab(oldHex)!;
    const staleRow = {
      ...variant("v-stale", oldHex),
      colorHex: newHex,
      colourFamily: colourFamily(oklabToOklch(oldLab)),
      lightnessBand: lightnessBand(oldLab.L),
    };
    mockGaps({ variants: [staleRow] });

    const res = await getColourGaps("user-1", opaque);

    expect(res.gaps.map((g) => g.key)).toEqual(["gap:white:light:OPAQUE"]);
    expect(res.gaps[0].suggestions.map((s) => s.variantId)).toEqual(["v-stale"]);
  });
});

describe("getColourGoals", () => {
  function goal(targets: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
    return { id: "g1", name: "Blues", note: null, preferredBrandIds: [], targets, ...extra };
  }
  function target(id: string, hex: string, extra: Record<string, unknown> = {}) {
    return { id, label: `T ${id}`, hex, tolerance: "near", specialtyClass: "OPAQUE", position: 0, ...extra };
  }
  function mockGoals(opts: { goals: unknown[]; paints?: unknown[]; dismissed?: string[]; variants?: unknown[] }) {
    prismaMock.colourGoal.findMany.mockResolvedValue(opts.goals);
    prismaMock.paint.findMany.mockResolvedValue(opts.paints ?? []);
    prismaMock.wishlistItem.findMany.mockResolvedValue([]);
    prismaMock.colourSuggestionDismissal.findMany.mockResolvedValue((opts.dismissed ?? []).map((key) => ({ key })));
    prismaMock.productVariant.findMany.mockResolvedValue(opts.variants ?? []);
  }

  it("reads only the session user's goals and stops when there are none", async () => {
    mockGoals({ goals: [] });
    expect(await getColourGoals("user-1")).toEqual([]);
    expect(prismaMock.colourGoal.findMany.mock.calls[0][0]).toMatchObject({ where: { userId: "user-1" }, take: 50 });
    expect(prismaMock.paint.findMany).not.toHaveBeenCalled();
  });

  it("marks a target covered by the nearest owned paint within its tolerance and reads no catalogue", async () => {
    mockGoals({
      goals: [goal([target("t1", "#1E4E9E", { tolerance: "close" }), target("t2", "#1E4E9E", { tolerance: "bogus", specialtyClass: "NONE" })])],
      paints: [paint("p1", "#2050A0"), paint("p2", "#2050A0", "Metallic")],
    });

    const [g] = await getColourGoals("user-1");

    expect(g.targets[0]).toMatchObject({ tolerance: "close", specialtyClass: "OPAQUE", suggestions: [] });
    expect(g.targets[0].covered).toMatchObject({ paintId: "p1", name: "Paint p1", match: { band: "close" } });
    expect(g.targets[0].covered!.match.deltaE).toBeCloseTo(0.0066, 3);
    // Unknown stored values read back as near / OPAQUE.
    expect(g.targets[1]).toMatchObject({ tolerance: "near", specialtyClass: "OPAQUE", covered: { paintId: "p1" } });
    expect(prismaMock.productVariant.findMany).not.toHaveBeenCalled();
  });

  it("suggests ACTIVE same-class paints within tolerance from preferred brands, skipping owned and dismissed ones", async () => {
    const b1 = (extra: Record<string, unknown> = {}) => ({ brandId: "b1", ...extra });
    mockGoals({
      goals: [goal([target("t1", "#9CC3F0")], { preferredBrandIds: ["b1"] })],
      paints: [paint("p1", "#C00000", "Matte", { catalogueVariantId: "v-f" })],
      dismissed: ["suggest:target-t1:v-g"],
      variants: [
        variant("v-a", "#94BEEC", b1()),
        variant("v-b", "#A8CCF2", b1()),
        variant("v-c", "#B0D0F4", { brandId: "b2" }),
        variant("v-d", "#8FB8E8", b1({ metallic: true })),
        variant("v-e", "#7FAEE0", b1()),
        variant("v-f", "#9DC4F1", b1()),
        variant("v-g", "#98C0EE", b1()),
        variant("v-h", "#88B4E6", b1()),
        variant("v-i", "#A0C6F0", b1()),
      ],
    });

    const [g] = await getColourGoals("user-1");

    expect(prismaMock.productVariant.findMany.mock.calls[0][0].where).toEqual({
      status: "ACTIVE",
      product: { kind: "PAINT", status: "ACTIVE" },
      OR: [oklabBoxWhere(hexToOklab("#9CC3F0")!, 0.06)],
    });
    const t = g.targets[0];
    expect(t.covered).toBeNull();
    expect(t.suggestions.map((s) => s.variantId)).toEqual(["v-i", "v-a", "v-b", "v-h"]);
    expect(t.suggestions[0]).toMatchObject({ match: { band: "close" }, dismissKey: "suggest:target-t1:v-i", wishlisted: false });
    expect(t.suggestions[3].match.band).toBe("near");
    expect(t.dismissedCount).toBe(1);
  });

  it("ranks a stale catalogue row by its current hex, not a stale stored OKLab", async () => {
    const b1 = (extra: Record<string, unknown> = {}) => ({ brandId: "b1", ...extra });
    // Stored OKLab (computed from "#98C0EE", itself within tolerance of the target, see the
    // test above) is stale: the row's current hex has since moved outside the tolerance.
    const staleFar = { ...variant("v-stale-far", "#98C0EE", b1()), colorHex: "#FF0000" };
    // Stored OKLab (computed from "#FF0000", far outside the tolerance) is stale the other way:
    // the row's current hex ("#A0C6F0", within tolerance, see the test above) now matches.
    const staleNear = { ...variant("v-stale-near", "#FF0000", b1()), colorHex: "#A0C6F0" };
    mockGoals({
      goals: [goal([target("t1", "#9CC3F0")])],
      variants: [staleFar, staleNear],
    });

    const [g] = await getColourGoals("user-1");

    const ids = g.targets[0].suggestions.map((s) => s.variantId);
    expect(ids).not.toContain("v-stale-far");
    expect(ids).toContain("v-stale-near");
    const near = g.targets[0].suggestions.find((s) => s.variantId === "v-stale-near")!;
    expect(near.match.band).toBe("close");
  });

  it("caps the suggestion list at 5, nearest first", async () => {
    const b1 = (extra: Record<string, unknown> = {}) => ({ brandId: "b1", ...extra });
    mockGoals({
      goals: [goal([target("t1", "#9CC3F0")])],
      variants: [
        variant("v-a", "#94BEEC", b1()),
        variant("v-b", "#A8CCF2", b1()),
        variant("v-f", "#9DC4F1", b1()),
        variant("v-g", "#98C0EE", b1()),
        variant("v-h", "#88B4E6", b1()),
        variant("v-i", "#A0C6F0", b1()),
      ],
    });

    const [g] = await getColourGoals("user-1");

    const t = g.targets[0];
    expect(t.suggestions).toHaveLength(5);
    expect(t.dismissedCount).toBe(0);
    const deltas = t.suggestions.map((s) => s.match.deltaE);
    expect(deltas).toEqual([...deltas].sort((a, b) => a - b));
  });
});
