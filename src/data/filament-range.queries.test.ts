import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getAllFilamentRanges, getFilamentRangeDetail, getFilamentRangeProgress } from "./filament-range.queries";

beforeEach(() => vi.clearAllMocks());

const range = (id: string, name: string, brand = "Prusament") => ({ id, name, discontinued: false, brand: { name: brand } });

describe("getFilamentRangeProgress", () => {
  it("returns nothing without owned links or follows", async () => {
    prismaMock.filament.findMany.mockResolvedValue([]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([]);
    expect(await getFilamentRangeProgress("user-1")).toEqual([]);
    expect(prismaMock.filament.findMany.mock.calls[0][0].where).toEqual({
      userId: "user-1",
      archived: false,
      catalogueVariantId: { not: null },
    });
    expect(prismaMock.productRange.findMany).not.toHaveBeenCalled();
  });

  it("counts distinct colours, not spools or sizes", async () => {
    prismaMock.filament.findMany.mockResolvedValue([
      { catalogueVariantId: "v-1kg" },
      { catalogueVariantId: "v-250g" },
      { catalogueVariantId: "v-jet" },
    ]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r2" }]);
    prismaMock.productVariant.findMany.mockResolvedValue([
      { product: { rangeId: "r1", name: "Galaxy Black" } },
      { product: { rangeId: "r1", name: "Galaxy Black" } },
      { product: { rangeId: "r1", name: "Jet Black" } },
    ]);
    prismaMock.productRange.findMany.mockResolvedValue([range("r2", "PETG"), range("r1", "PLA")]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([
      { rangeId: "r1", name: "Galaxy Black" },
      { rangeId: "r1", name: "Jet Black" },
      { rangeId: "r1", name: "Lipstick Red" },
      { rangeId: "r2", name: "Signal White" },
    ]);

    const res = await getFilamentRangeProgress("user-1");

    expect(prismaMock.productVariant.findMany.mock.calls[0][0].where).toEqual({
      id: { in: ["v-1kg", "v-250g", "v-jet"] },
      status: { not: "UNLISTED" },
      product: { kind: "FILAMENT", status: { not: "UNLISTED" }, rangeId: { not: null } },
    });
    expect(prismaMock.productRange.findMany.mock.calls[0][0].where).toEqual({ id: { in: ["r1", "r2"] }, kind: "FILAMENT" });
    expect(prismaMock.catalogueProduct.groupBy.mock.calls[0][0]).toEqual({
      by: ["rangeId", "name"],
      where: { kind: "FILAMENT", rangeId: { in: ["r1", "r2"] }, status: { not: "UNLISTED" } },
    });
    expect(res).toEqual([
      { rangeId: "r2", rangeName: "PETG", brandName: "Prusament", discontinued: false, owned: 0, total: 1, followed: true },
      { rangeId: "r1", rangeName: "PLA", brandName: "Prusament", discontinued: false, owned: 2, total: 3, followed: false },
    ]);
  });
});

describe("getAllFilamentRanges", () => {
  it("lists filament lines with a listed product and marks the user's follows", async () => {
    prismaMock.productRange.findMany.mockResolvedValue([range("r1", "PLA")]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r1" }]);
    expect(await getAllFilamentRanges("user-1")).toEqual([
      { rangeId: "r1", rangeName: "PLA", brandName: "Prusament", discontinued: false, followed: true },
    ]);
    expect(prismaMock.productRange.findMany.mock.calls[0][0].where).toEqual({
      kind: "FILAMENT",
      products: { some: { status: { not: "UNLISTED" } } },
    });
    expect(prismaMock.rangeFollow.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1" });
  });
});

describe("getFilamentRangeDetail", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const old = { sourceId: "ofd", firstSeenAt: new Date("2026-10-01T00:00:00Z") };
  const recent = { sourceId: "ofd", firstSeenAt: new Date("2026-12-05T00:00:00Z") };
  const size = (id: string, label: string, netWeightG: number, rec = old, status = "ACTIVE") => ({
    id, label, netWeightG, colorHex: "#111111", status, sourceRecords: [rec],
  });

  it("refuses a malformed id or a range that is not a filament line", async () => {
    expect(await getFilamentRangeDetail("user-1", "x".repeat(65))).toBeNull();
    expect(prismaMock.productRange.findFirst).not.toHaveBeenCalled();
    prismaMock.productRange.findFirst.mockResolvedValue(null);
    expect(await getFilamentRangeDetail("user-1", "r-paint")).toBeNull();
    expect(prismaMock.productRange.findFirst.mock.calls[0][0].where).toEqual({ id: "r-paint", kind: "FILAMENT" });
  });

  it("groups spool sizes under one colour and counts colours", async () => {
    prismaMock.productRange.findFirst.mockResolvedValue(range("r1", "PLA"));
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      { name: "Galaxy Black", status: "ACTIVE", variants: [size("v-1kg", "1 kg · 1.75 mm", 1000)] },
      { name: "Galaxy Black", status: "ACTIVE", variants: [size("v-250g", "250 g · 1.75 mm", 250)] },
      { name: "Lipstick Red", status: "ACTIVE", variants: [size("v-red", "1 kg · 1.75 mm", 1000, recent)] },
      { name: "Old Grey", status: "DISCONTINUED", variants: [size("v-grey", "1 kg · 1.75 mm", 1000)] },
    ]);
    prismaMock.filament.findMany.mockResolvedValue([{ catalogueVariantId: "v-250g" }]);
    prismaMock.rangeFollow.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([{ sourceId: "ofd", _min: { finishedAt: new Date("2026-11-01T00:00:00Z") } }]);

    const res = await getFilamentRangeDetail("user-1", "r1", now);

    expect(prismaMock.catalogueProduct.findMany.mock.calls[0][0].where).toEqual({
      rangeId: "r1",
      kind: "FILAMENT",
      status: { not: "UNLISTED" },
    });
    expect(prismaMock.rangeFollow.findFirst.mock.calls[0][0].where).toEqual({ userId: "user-1", rangeId: "r1" });
    expect(res).toMatchObject({ rangeId: "r1", followed: true, owned: 1, total: 3 });
    expect(res!.colours.map((c) => [c.name, c.owned, c.isNew, c.discontinued])).toEqual([
      ["Galaxy Black", true, false, false],
      ["Lipstick Red", false, true, false],
      ["Old Grey", false, false, true],
    ]);
    expect(res!.colours[0].sizes).toEqual([
      { variantId: "v-250g", label: "250 g · 1.75 mm", discontinued: false, owned: true },
      { variantId: "v-1kg", label: "1 kg · 1.75 mm", discontinued: false, owned: false },
    ]);
  });

  it("dedupes identical spool sizes within a colour, keeping the owned variant", async () => {
    prismaMock.productRange.findFirst.mockResolvedValue(range("r1", "PLA"));
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      { name: "Galaxy Black", status: "ACTIVE", variants: [size("v-dup1", "1 kg · 1.75 mm", 1000)] },
      { name: "Galaxy Black", status: "ACTIVE", variants: [size("v-dup2", "1 kg · 1.75 mm", 1000)] },
    ]);
    prismaMock.filament.findMany.mockResolvedValue([{ catalogueVariantId: "v-dup2" }]);
    prismaMock.rangeFollow.findFirst.mockResolvedValue(null);
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([{ sourceId: "ofd", _min: { finishedAt: new Date("2026-11-01T00:00:00Z") } }]);

    const res = await getFilamentRangeDetail("user-1", "r1", now);

    expect(res!.colours).toHaveLength(1);
    expect(res!.colours[0].sizes).toEqual([
      { variantId: "v-dup2", label: "1 kg · 1.75 mm", discontinued: false, owned: true },
    ]);
  });

  it("keeps a colour not discontinued when at least one of its sizes still is", async () => {
    prismaMock.productRange.findFirst.mockResolvedValue(range("r1", "PLA"));
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      { name: "Two Tone", status: "ACTIVE", variants: [size("v-a", "1 kg · 1.75 mm", 1000, old, "DISCONTINUED")] },
      { name: "Two Tone", status: "ACTIVE", variants: [size("v-b", "250 g · 1.75 mm", 250, old, "ACTIVE")] },
    ]);
    prismaMock.filament.findMany.mockResolvedValue([]);
    prismaMock.rangeFollow.findFirst.mockResolvedValue(null);
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([{ sourceId: "ofd", _min: { finishedAt: new Date("2026-11-01T00:00:00Z") } }]);

    const res = await getFilamentRangeDetail("user-1", "r1", now);

    expect(res!.colours).toEqual([expect.objectContaining({ name: "Two Tone", discontinued: false })]);
  });

  it("decides new from the colour's earliest source record, not its most recent", async () => {
    prismaMock.productRange.findFirst.mockResolvedValue(range("r1", "PLA"));
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      { name: "Mixed Age", status: "ACTIVE", variants: [size("v-old", "1 kg · 1.75 mm", 1000, old)] },
      { name: "Mixed Age", status: "ACTIVE", variants: [size("v-new", "250 g · 1.75 mm", 250, recent)] },
    ]);
    prismaMock.filament.findMany.mockResolvedValue([]);
    prismaMock.rangeFollow.findFirst.mockResolvedValue(null);
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([{ sourceId: "ofd", _min: { finishedAt: new Date("2026-11-01T00:00:00Z") } }]);

    const res = await getFilamentRangeDetail("user-1", "r1", now);

    expect(res!.colours).toEqual([expect.objectContaining({ name: "Mixed Age", isNew: false })]);
  });
});
