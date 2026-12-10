export type WishlistKind = "PAINT" | "FILAMENT" | "RESIN" | "SUPPLY";
export type WishlistPriority = "LOW" | "MEDIUM" | "HIGH";

export interface WishlistEntry {
  id: string;
  kind: WishlistKind | null;
  catalogueVariantId: string | null;
  name: string;
  brand: string | null;
  url: string | null;
  quantity: number;
  priority: WishlistPriority;
  note: string | null;
  purchasedAt: Date | null;
  createdAt: Date;
  colorHex: string | null;
  catalogueStatus: "ACTIVE" | "DISCONTINUED" | "UNLISTED" | null;
  /** True when someone reserved it as a gift. Never says who (R2-2). */
  reserved: boolean;
}

/** Values the "add to inventory" form starts with. Never carries cost or price (D10). */
export interface InventoryPrefill {
  name: string;
  brand: string;
  color?: string;
  colorHex?: string;
  catalogueVariantId?: string;
}
