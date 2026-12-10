export type CatalogItemType = "filament" | "resin" | "paint";

export interface CatalogItem {
  id: string;
  name: string;
  brand: string;
  type: CatalogItemType;
  color?: string;
  colorHex?: string;
  material?: string;
  resinType?: string;
  line?: string;
  finish?: string;
  volume?: number;
  weight?: number;
  /** Filament diameter in mm (filament catalogue only). */
  diameter?: number;
  /** Weight of the empty spool in g (filament catalogue only). */
  emptySpoolWeight?: number;
  price?: number;
  currency?: string;
  imageUrl?: string;
  productCode?: string;
  sourceUrl?: string;
  /** Catalogue variant id; present only for items that can be linked. */
  variantId?: string;
  /** How many non-archived inventory rows the viewer has linked to this variant. */
  owned?: number;
  status?: "ACTIVE" | "DISCONTINUED" | "UNLISTED";
  /** From the bundled legacy list; cannot be linked. */
  legacy?: boolean;
}

export interface CatalogBrand {
  id: string;
  name: string;
  type: CatalogItemType;
  itemCount: number;
}

export interface CatalogResponse {
  items: CatalogItem[];
  brands: CatalogBrand[];
  /** Matching items before the display limit (items.length may be smaller). */
  total?: number;
}
