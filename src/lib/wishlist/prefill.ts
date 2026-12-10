import type { InventoryPrefill, WishlistEntry } from "@/types/wishlist.types";

/** Inventory columns: name VARCHAR(128), brand VARCHAR(64), color VARCHAR(64). */
export function toInventoryPrefill(
  entry: Pick<WishlistEntry, "kind" | "name" | "brand" | "colorHex" | "catalogueVariantId">,
): InventoryPrefill {
  return {
    name: entry.name.slice(0, 128),
    brand: (entry.brand ?? "").slice(0, 64),
    color: entry.kind === "PAINT" ? entry.name.slice(0, 64) : undefined,
    colorHex: entry.colorHex ?? undefined,
    catalogueVariantId: entry.catalogueVariantId ?? undefined,
  };
}
