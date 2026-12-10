import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";
import { revalidatePath } from "next/cache";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { reserveWishlistItem, cancelReservation } from "./reservation-actions";

beforeEach(() => vi.clearAllMocks());

describe("reserveWishlistItem", () => {
  it("requires sign-in (share-link visitors cannot reserve)", async () => {
    signedOut();
    expect(await reserveWishlistItem("w1")).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.giftReservation.create).not.toHaveBeenCalled();
  });

  it("only finds open items on enabled showcases", async () => {
    signedIn("user-2");
    prismaMock.wishlistItem.findFirst.mockResolvedValue(null);
    expect(await reserveWishlistItem("w1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.wishlistItem.findFirst.mock.calls[0][0].where).toEqual({
      id: "w1", purchasedAt: null, user: { showcase: { is: { enabled: true } } },
    });
    expect(prismaMock.giftReservation.create).not.toHaveBeenCalled();
  });

  it("refuses to reserve your own item", async () => {
    signedIn("user-1");
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ id: "w1", userId: "user-1" });
    expect(await reserveWishlistItem("w1")).toEqual({ success: false, error: "You cannot reserve your own wishlist item" });
    expect(prismaMock.giftReservation.create).not.toHaveBeenCalled();
  });

  it("records the session user as reserver", async () => {
    signedIn("user-2");
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ id: "w1", userId: "user-1" });
    prismaMock.giftReservation.create.mockResolvedValue({ id: "g1" });
    expect(await reserveWishlistItem("w1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.giftReservation.create.mock.calls[0][0].data).toEqual({ wishlistItemId: "w1", reserverId: "user-2" });
  });

  it("reports a reservation race as 'Already reserved'", async () => {
    signedIn("user-2");
    prismaMock.wishlistItem.findFirst.mockResolvedValue({ id: "w1", userId: "user-1" });
    prismaMock.giftReservation.create.mockRejectedValue(Object.assign(new Error("Unique constraint"), { code: "P2002" }));
    expect(await reserveWishlistItem("w1")).toEqual({ success: false, error: "Already reserved" });
  });
});

describe("cancelReservation", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await cancelReservation("w1")).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.giftReservation.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes only the session user's own reservation", async () => {
    signedIn("user-3");
    prismaMock.giftReservation.deleteMany.mockResolvedValue({ count: 0 });
    expect(await cancelReservation("w1")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.giftReservation.deleteMany).toHaveBeenCalledWith({ where: { wishlistItemId: "w1", reserverId: "user-3" } });
  });

  it("succeeds when the reservation belonged to the session user", async () => {
    signedIn("user-2");
    prismaMock.giftReservation.deleteMany.mockResolvedValue({ count: 1 });
    expect(await cancelReservation("w1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.giftReservation.deleteMany).toHaveBeenCalledWith({ where: { wishlistItemId: "w1", reserverId: "user-2" } });
    expect(revalidatePath).toHaveBeenCalledWith("/showcase", "layout");
  });

  it("does not delete another user's reservation (not-own)", async () => {
    signedIn("user-3");
    // deleteMany is already scoped by reserverId, so a non-owner never matches any row.
    prismaMock.giftReservation.deleteMany.mockResolvedValue({ count: 0 });
    expect(await cancelReservation("w2")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.giftReservation.deleteMany).toHaveBeenCalledWith({ where: { wishlistItemId: "w2", reserverId: "user-3" } });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
