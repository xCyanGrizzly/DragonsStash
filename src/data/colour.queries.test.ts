import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";
import { hexToOklab } from "@/lib/colour/oklab";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getSimilarPaints, specialtyWhere } from "./colour.queries";

beforeEach(() => vi.clearAllMocks());

function paint(id: string, hex: string, finish = "Matte", extra: Record<string, unknown> = {}) {
  return { id, name: `Paint ${id}`, brand: "Citadel", colorHex: hex, finish, catalogueVariantId: null, catalogueVariant: null, ...extra };
}

function variant(id: string, hex: string, product: Record<string, unknown> = {}, status = "ACTIVE") {
  const lab = hexToOklab(hex)!;
  return {
    id, colorHex: hex, status, oklabL: lab.L, oklabA: lab.a, oklabB: lab.b,
    product: {
      name: `Cat ${id}`, status: "ACTIVE", paintType: "opaque", metallic: false,
      brand: { name: "Vallejo" }, range: { name: "Model Color" }, ...product,
    },
  };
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
});
