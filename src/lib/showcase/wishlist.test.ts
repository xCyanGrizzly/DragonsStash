import { describe, it, expect } from "vitest";
import { toShowcaseWishlist, type ShowcaseWishlistRow } from "./wishlist";

const row: ShowcaseWishlistRow = {
  id: "w1", kind: "PAINT", name: "Dragon Red", brand: "Vallejo", url: "https://example.com/x", quantity: 1, priority: "HIGH",
  catalogueVariant: { colorHex: "#AA0000" }, reservation: { reserverId: "user-2" },
};

describe("toShowcaseWishlist", () => {
  it("tells the owner and anonymous visitors that an item is reserved, never by whom", () => {
    for (const viewer of ["user-1", null]) {
      const [item] = toShowcaseWishlist([row], viewer);
      expect(item.reserved).toBe(true);
      expect(item.reservedByViewer).toBe(false);
      expect(JSON.stringify(item)).not.toContain("user-2");
      expect(item).not.toHaveProperty("reservation");
      expect(item).not.toHaveProperty("reserverId");
    }
  });

  it("tells the reserver it is theirs, and drops unsafe links", () => {
    const [item] = toShowcaseWishlist([{ ...row, url: "javascript:alert(1)" }], "user-2");
    expect(item.reservedByViewer).toBe(true);
    expect(item.url).toBeNull();
    const [free] = toShowcaseWishlist([{ ...row, reservation: null, catalogueVariant: null }], "user-2");
    expect(free).toMatchObject({ reserved: false, reservedByViewer: false, colorHex: null });
  });
});
