import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getRangeProgress, getRangeDetail, getNewInFollowedRanges, getAllPaintRanges } from "./range-progress.queries";

beforeEach(() => vi.clearAllMocks());

describe("getRangeProgress", () => {
  it("returns nothing without querying ranges when the user owns no linked paints and follows nothing", async () => {
    prismaMock.paint.findMany.mockResolvedValue([]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([]);
    expect(await getRangeProgress("user-1")).toEqual([]);
    expect(prismaMock.productRange.findMany).not.toHaveBeenCalled();
  });

  it("counts distinct owned listed variants per range against listed products", async () => {
    prismaMock.paint.findMany.mockResolvedValue([{ catalogueVariantId: "v1" }, { catalogueVariantId: "v1" }, { catalogueVariantId: "v2" }]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r2" }]);
    prismaMock.productVariant.findMany.mockResolvedValue([{ product: { rangeId: "r1" } }, { product: { rangeId: "r1" } }]);
    prismaMock.productRange.findMany.mockResolvedValue([
      { id: "r1", name: "Base", discontinued: false, brand: { name: "Warhammer" } },
      { id: "r2", name: "Air", discontinued: false, brand: { name: "Vallejo" } },
    ]);
    prismaMock.catalogueProduct.groupBy.mockResolvedValue([{ rangeId: "r1", _count: { _all: 40 } }, { rangeId: "r2", _count: { _all: 200 } }]);

    expect(await getRangeProgress("user-1")).toEqual([
      { rangeId: "r2", rangeName: "Air", brandName: "Vallejo", discontinued: false, owned: 0, total: 200, followed: true },
      { rangeId: "r1", rangeName: "Base", brandName: "Warhammer", discontinued: false, owned: 2, total: 40, followed: false },
    ]);
    expect(prismaMock.paint.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1", archived: false, catalogueVariantId: { not: null } });
    expect(prismaMock.productVariant.findMany.mock.calls[0][0].where).toMatchObject({
      id: { in: ["v1", "v2"] }, status: { not: "UNLISTED" }, product: { kind: "PAINT", status: { not: "UNLISTED" } },
    });
    expect(prismaMock.productRange.findMany.mock.calls[0][0].where).toMatchObject({ kind: "PAINT" });
    expect(prismaMock.catalogueProduct.groupBy.mock.calls[0][0].where).toMatchObject({ kind: "PAINT", status: { not: "UNLISTED" } });
  });
});

describe("getRangeDetail", () => {
  it("returns null for a non-paint or unknown range", async () => {
    prismaMock.productRange.findFirst.mockResolvedValue(null);
    expect(await getRangeDetail("user-1", "r-x")).toBeNull();
    expect(prismaMock.productRange.findFirst.mock.calls[0][0].where).toEqual({ id: "r-x", kind: "PAINT" });
  });

  it("rejects an oversized id without querying", async () => {
    expect(await getRangeDetail("user-1", "x".repeat(65))).toBeNull();
    expect(prismaMock.productRange.findFirst).not.toHaveBeenCalled();
  });

  it("marks owned and new items", async () => {
    const now = new Date("2026-12-20T00:00:00Z");
    prismaMock.productRange.findFirst.mockResolvedValue({ id: "r1", name: "Base", discontinued: false, brand: { name: "Warhammer" } });
    prismaMock.catalogueProduct.findMany.mockResolvedValue([
      { name: "Abaddon Black", variants: [{ id: "v1", code: null, colorHex: "#231F20", status: "ACTIVE", sourceRecords: [{ sourceId: "s1", firstSeenAt: new Date("2026-12-10T08:08:35Z") }] }] },
      { name: "New Red", variants: [{ id: "v9", code: "X1", colorHex: "#FF0000", status: "ACTIVE", sourceRecords: [{ sourceId: "s1", firstSeenAt: new Date("2026-12-18T00:00:00Z") }] }] },
    ]);
    prismaMock.paint.findMany.mockResolvedValue([{ catalogueVariantId: "v1" }]);
    prismaMock.rangeFollow.findFirst.mockResolvedValue({ id: "f1" });
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([{ sourceId: "s1", _min: { finishedAt: new Date("2026-12-10T08:08:40Z") } }]);

    const detail = await getRangeDetail("user-1", "r1", now);
    expect(detail).toMatchObject({ rangeId: "r1", followed: true, owned: 1, total: 2 });
    expect(detail!.items).toEqual([
      { variantId: "v1", name: "Abaddon Black", code: null, colorHex: "#231F20", status: "ACTIVE", owned: true, isNew: false },
      { variantId: "v9", name: "New Red", code: "X1", colorHex: "#FF0000", status: "ACTIVE", owned: false, isNew: true },
    ]);
    expect(prismaMock.catalogueSyncRun.groupBy.mock.calls[0][0].where).toEqual({ status: "SUCCEEDED", dryRun: false });
  });
});

describe("getNewInFollowedRanges", () => {
  it("returns nothing when the user follows no ranges", async () => {
    prismaMock.rangeFollow.findMany.mockResolvedValue([]);
    expect(await getNewInFollowedRanges("user-1")).toEqual([]);
    expect(prismaMock.sourceRecord.findMany).not.toHaveBeenCalled();
  });

  it("returns nothing when no source has completed a real import yet (no baseline to filter by)", async () => {
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r1" }]);
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([]);
    expect(await getNewInFollowedRanges("user-1")).toEqual([]);
    expect(prismaMock.sourceRecord.findMany).not.toHaveBeenCalled();
  });

  it("applies the per-source baseline filter in the query itself, before take", async () => {
    const now = new Date("2026-12-20T00:00:00Z");
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r1" }]);
    prismaMock.paint.findMany.mockResolvedValue([]);
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([{ sourceId: "s1", _min: { finishedAt: new Date("2026-12-10T08:08:40Z") } }]);
    const variant = (id: string, name: string) => ({
      id, colorHex: "#000000", product: { name, range: { id: "r1", name: "Base", brand: { name: "Warhammer" } } },
    });
    // The initial-import record is excluded by the query's own `where`, not by
    // post-filtering in JS, so the mock only returns what a correct query would.
    prismaMock.sourceRecord.findMany.mockResolvedValue([
      { sourceId: "s1", firstSeenAt: new Date("2026-12-18T00:00:00Z"), variant: variant("v9", "New Red") },
    ]);

    const res = await getNewInFollowedRanges("user-1", now);
    expect(res.map((r) => r.variantId)).toEqual(["v9"]);
    expect(prismaMock.sourceRecord.findMany.mock.calls[0][0].where).toEqual({
      OR: [{
        sourceId: "s1",
        firstSeenAt: { gt: new Date("2026-12-10T08:08:40Z"), gte: new Date("2026-11-20T00:00:00Z"), lte: now },
      }],
      missingSince: null,
      variant: { status: { not: "UNLISTED" }, product: { kind: "PAINT", status: { not: "UNLISTED" }, rangeId: { in: ["r1"] } } },
    });
  });

  it("collapses one variant matched by more than one source's record into a single entry, keeping the earliest sighting", async () => {
    const now = new Date("2026-12-20T00:00:00Z");
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r1" }]);
    prismaMock.paint.findMany.mockResolvedValue([]);
    prismaMock.catalogueSyncRun.groupBy.mockResolvedValue([
      { sourceId: "s1", _min: { finishedAt: new Date("2026-12-01T00:00:00Z") } },
      { sourceId: "s2", _min: { finishedAt: new Date("2026-12-01T00:00:00Z") } },
    ]);
    const variant = (id: string, name: string) => ({
      id, colorHex: "#000000", product: { name, range: { id: "r1", name: "Base", brand: { name: "Warhammer" } } },
    });
    prismaMock.sourceRecord.findMany.mockResolvedValue([
      { sourceId: "s2", firstSeenAt: new Date("2026-12-18T00:00:00Z"), variant: variant("v9", "New Red") },
      { sourceId: "s1", firstSeenAt: new Date("2026-12-15T00:00:00Z"), variant: variant("v9", "New Red") },
    ]);

    const res = await getNewInFollowedRanges("user-1", now);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ variantId: "v9", firstSeenAt: new Date("2026-12-15T00:00:00Z") });
  });
});

describe("getAllPaintRanges", () => {
  it("lists every listed PAINT range with its follow state, regardless of ownership", async () => {
    prismaMock.productRange.findMany.mockResolvedValue([
      { id: "r1", name: "Base", discontinued: false, brand: { name: "Warhammer" } },
      { id: "r2", name: "Air", discontinued: true, brand: { name: "Vallejo" } },
    ]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([{ rangeId: "r2" }]);

    expect(await getAllPaintRanges("user-1")).toEqual([
      { rangeId: "r1", rangeName: "Base", brandName: "Warhammer", discontinued: false, followed: false },
      { rangeId: "r2", rangeName: "Air", brandName: "Vallejo", discontinued: true, followed: true },
    ]);
    expect(prismaMock.productRange.findMany.mock.calls[0][0].where).toEqual({
      kind: "PAINT",
      products: { some: { status: { not: "UNLISTED" } } },
    });
    expect(prismaMock.rangeFollow.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1" });
  });

  it("returns an empty list when nothing is listed", async () => {
    prismaMock.productRange.findMany.mockResolvedValue([]);
    prismaMock.rangeFollow.findMany.mockResolvedValue([]);
    expect(await getAllPaintRanges("user-1")).toEqual([]);
  });
});
