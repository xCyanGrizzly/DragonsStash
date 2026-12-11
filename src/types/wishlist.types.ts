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
  /** Catalogue product name (OFD's colour name for filament); used only to prefill FILAMENT inventory color. */
  catalogueProductName: string | null;
  /** Raw catalogue material string (e.g. "PETG-CF"); map through toAppMaterial before use. */
  material: string | null;
  diameter: number | null;
  spoolWeight: number | null;
  emptySpoolWeight: number | null;
  /** Catalogue range name (paint line). */
  line: string | null;
  volume: number | null;
}

/** Values the "add to inventory" form starts with. Never carries cost or price (D10). */
export interface InventoryPrefill {
  name: string;
  brand: string;
  color?: string;
  colorHex?: string;
  catalogueVariantId?: string;
  material?: string;
  diameter?: number;
  spoolWeight?: number;
  emptySpoolWeight?: number;
  line?: string;
  volume?: number;
}
