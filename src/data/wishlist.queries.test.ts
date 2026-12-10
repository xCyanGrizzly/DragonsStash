import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getWishlist } from "./wishlist.queries";

beforeEach(() => vi.clearAllMocks());

const row = {
  id: "w1", kind: "PAINT", catalogueVariantId: "v1", name: "Abaddon Black", brand: "Warhammer", url: null,
  quantity: 2, priority: "HIGH", note: "for the dragon", purchasedAt: null, createdAt: new Date("2026-12-10T00:00:00Z"),
  catalogueVariant: {
    colorHex: "#231F20", status: "ACTIVE", netWeightG: null, diameterMm: null, emptySpoolWeightG: null, volumeMl: 17,
    product: { name: "Abaddon Black", material: null, range: { name: "Base" } },
  },
};

describe("getWishlist", () => {
  it("returns only the user's items, open ones first", async () => {
    prismaMock.wishlistItem.findMany.mockResolvedValue([row]);
    const res = await getWishlist("user-1");
    const args = prismaMock.wishlistItem.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ userId: "user-1" });
    expect(args.orderBy).toEqual([{ purchasedAt: { sort: "asc", nulls: "first" } }, { priority: "desc" }, { createdAt: "desc" }]);
    expect(res).toEqual([{
      id: "w1", kind: "PAINT", catalogueVariantId: "v1", name: "Abaddon Black", brand: "Warhammer", url: null,
      quantity: 2, priority: "HIGH", note: "for the dragon", purchasedAt: null, createdAt: row.createdAt,
      colorHex: "#231F20", catalogueStatus: "ACTIVE", reserved: false,
      catalogueProductName: "Abaddon Black", material: null, diameter: null, spoolWeight: null, emptySpoolWeight: null,
      line: "Base", volume: 17,
    }]);
  });

  it("maps a free-text item without a catalogue variant", async () => {
    prismaMock.wishlistItem.findMany.mockResolvedValue([{ ...row, kind: null, catalogueVariantId: null, catalogueVariant: null }]);
    const [e] = await getWishlist("user-1");
    expect(e).toMatchObject({
      kind: null, colorHex: null, catalogueStatus: null,
      catalogueProductName: null, material: null, diameter: null, spoolWeight: null, emptySpoolWeight: null, line: null, volume: null,
    });
  });

  it("carries the linked filament spool's material, diameter and weights", async () => {
    const filamentRow = {
      ...row, kind: "FILAMENT",
      catalogueVariant: {
        colorHex: "#111111", status: "ACTIVE", netWeightG: 750, diameterMm: 2.85, emptySpoolWeightG: 220, volumeMl: null,
        product: { name: "Galaxy Black", material: "PETG-CF", range: null },
      },
    };
    prismaMock.wishlistItem.findMany.mockResolvedValue([filamentRow]);
    const [e] = await getWishlist("user-1");
    expect(e).toMatchObject({
      catalogueProductName: "Galaxy Black", material: "PETG-CF", diameter: 2.85, spoolWeight: 750, emptySpoolWeight: 220, line: null,
    });
  });

  it("marks reserved items without ever selecting who reserved them", async () => {
    prismaMock.wishlistItem.findMany.mockResolvedValue([{ ...row, reservation: { id: "g1", reserverId: "user-2" } }]);
    const [e] = await getWishlist("user-1");
    expect(prismaMock.wishlistItem.findMany.mock.calls[0][0].select.reservation).toEqual({ select: { id: true } });
    expect(e.reserved).toBe(true);
    expect(JSON.stringify(e)).not.toContain("user-2");
    expect(JSON.stringify(e)).not.toContain("g1");
  });
});
