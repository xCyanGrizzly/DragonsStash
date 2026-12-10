import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  addCatalogueWishlistItem, createWishlistItem, updateWishlistItem, deleteWishlistItem, setWishlistItemPurchased,
} from "./actions";

const valid = { kind: "PAINT", name: "Dragon Red", brand: "Vallejo", url: "https://example.com/dragon-red", quantity: 2, priority: "HIGH", note: "x" };

beforeEach(() => vi.clearAllMocks());

describe("createWishlistItem", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createWishlistItem(valid)).toEqual({ success: false, error: "Unauthorized" });
  });

  it("rejects a javascript: URL", async () => {
    signedIn("user-1");
    expect(await createWishlistItem({ ...valid, url: "javascript:alert(1)" })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.wishlistItem.create).not.toHaveBeenCalled();
  });

  it("rejects out-of-range quantity and oversized names", async () => {
    signedIn("user-1");
    expect((await createWishlistItem({ ...valid, quantity: 0 })).success).toBe(false);
    expect((await createWishlistItem({ ...valid, name: "x".repeat(161) })).success).toBe(false);
    expect(prismaMock.wishlistItem.create).not.toHaveBeenCalled();
  });

  it("stores the item for the session user and never fetches the URL", async () => {
    signedIn("user-1");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    prismaMock.wishlistItem.create.mockResolvedValue({ id: "w1" });
    expect(await createWishlistItem({ ...valid, userId: "someone-else" })).toEqual({ success: true, data: { id: "w1" } });
    expect(prismaMock.wishlistItem.create.mock.calls[0][0].data).toEqual({
      userId: "user-1", kind: "PAINT", catalogueVariantId: null, name: "Dragon Red", brand: "Vallejo",
      url: "https://example.com/dragon-red", quantity: 2, priority: "HIGH", note: "x",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("addCatalogueWishlistItem", () => {
  it("refuses unknown, unlisted or non-paint/filament variants", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue(null);
    expect(await addCatalogueWishlistItem("forged")).toEqual({ success: false, error: "Catalogue item not found" });
    expect(prismaMock.productVariant.findFirst.mock.calls[0][0].where).toEqual({
      id: "forged", status: { not: "UNLISTED" },
      product: { kind: { in: ["PAINT", "FILAMENT"] }, status: { not: "UNLISTED" } },
    });
    expect(prismaMock.wishlistItem.create).not.toHaveBeenCalled();
  });

  it("refuses a variant that is already on the open wishlist", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v1", label: null, product: { kind: "PAINT", name: "Abaddon Black", brand: { name: "Warhammer" }, range: { name: "Base" } },
    });
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ id: "w0" });
    expect(await addCatalogueWishlistItem("v1")).toEqual({ success: false, error: "Already on your wishlist" });
    expect(prismaMock.wishlistItem.findFirst.mock.calls[0][0].where).toEqual({ userId: "user-1", catalogueVariantId: "v1", purchasedAt: null });
  });

  it("names a filament after its line, colour and spool", async () => {
    signedIn("user-1");
    prismaMock.productVariant.findFirst.mockResolvedValue({
      id: "v2", label: "1 kg · 1.75 mm",
      product: { kind: "FILAMENT", name: "Black", brand: { name: "Bambu Lab" }, range: { name: "PLA Basic" } },
    });
    prismaMock.wishlistItem.findFirst.mockResolvedValue(null);
    prismaMock.wishlistItem.create.mockResolvedValue({ id: "w2" });
    expect(await addCatalogueWishlistItem("v2")).toEqual({ success: true, data: { id: "w2" } });
    expect(prismaMock.wishlistItem.create.mock.calls[0][0].data).toEqual({
      userId: "user-1", kind: "FILAMENT", catalogueVariantId: "v2", name: "PLA Basic Black (1 kg · 1.75 mm)", brand: "Bambu Lab",
    });
  });
});

describe("updateWishlistItem", () => {
  it("refuses another user's item without writing", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.findFirst.mockResolvedValue(null);
    expect(await updateWishlistItem("w-other", valid)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.wishlistItem.findFirst.mock.calls[0][0].where).toEqual({ id: "w-other", userId: "user-1" });
    expect(prismaMock.wishlistItem.updateMany).not.toHaveBeenCalled();
  });

  it("writes with an ownership-scoped where and keeps the kind of a linked item", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ catalogueVariantId: "v1" });
    prismaMock.wishlistItem.updateMany.mockResolvedValue({ count: 1 });
    expect(await updateWishlistItem("w1", { ...valid, kind: "SUPPLY" })).toEqual({ success: true, data: undefined });
    const args = prismaMock.wishlistItem.updateMany.mock.calls[0][0];
    expect(args.where).toEqual({ id: "w1", userId: "user-1" });
    expect(args.data).not.toHaveProperty("kind");
    expect(args.data).not.toHaveProperty("catalogueVariantId");
    expect(args.data).not.toHaveProperty("userId");
  });
});

describe("deleteWishlistItem", () => {
  it("deletes only the session user's item and reports a miss", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.deleteMany.mockResolvedValue({ count: 0 });
    expect(await deleteWishlistItem("w-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.wishlistItem.deleteMany).toHaveBeenCalledWith({ where: { id: "w-other", userId: "user-1" } });
  });
});

describe("setWishlistItemPurchased", () => {
  it("sets and clears purchasedAt on the user's own item only", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.updateMany.mockResolvedValue({ count: 1 });
    await setWishlistItemPurchased("w1", true);
    const set = prismaMock.wishlistItem.updateMany.mock.calls[0][0];
    expect(set.where).toEqual({ id: "w1", userId: "user-1" });
    expect(set.data.purchasedAt).toBeInstanceOf(Date);
    await setWishlistItemPurchased("w1", false);
    expect(prismaMock.wishlistItem.updateMany.mock.calls[1][0].data).toEqual({ purchasedAt: null });
  });

  it("reports a miss and never touches inventory", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.updateMany.mockResolvedValue({ count: 0 });
    expect(await setWishlistItemPurchased("w-other", true)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.paint.create).not.toHaveBeenCalled();
    expect(prismaMock.filament.create).not.toHaveBeenCalled();
    // R2-8: pin the real behaviour — the where/data actually sent to Prisma for this miss.
    expect(prismaMock.wishlistItem.updateMany).toHaveBeenCalledWith({
      where: { id: "w-other", userId: "user-1" },
      data: { purchasedAt: expect.any(Date) },
    });
  });
});
