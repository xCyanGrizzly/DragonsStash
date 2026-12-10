import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getWishlist } from "./wishlist.queries";

beforeEach(() => vi.clearAllMocks());

const row = {
  id: "w1", kind: "PAINT", catalogueVariantId: "v1", name: "Abaddon Black", brand: "Warhammer", url: null,
  quantity: 2, priority: "HIGH", note: "for the dragon", purchasedAt: null, createdAt: new Date("2026-12-10T00:00:00Z"),
  catalogueVariant: { colorHex: "#231F20", status: "ACTIVE" },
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
    }]);
  });

  it("maps a free-text item without a catalogue variant", async () => {
    prismaMock.wishlistItem.findMany.mockResolvedValue([{ ...row, kind: null, catalogueVariantId: null, catalogueVariant: null }]);
    const [e] = await getWishlist("user-1");
    expect(e).toMatchObject({ kind: null, colorHex: null, catalogueStatus: null });
  });
});
