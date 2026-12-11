export type CatalogItemType = "filament" | "paint";

export interface CatalogItem {
  id: string;
  name: string;
  brand: string;
  type: CatalogItemType;
  color?: string;
  colorHex?: string;
  material?: string;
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
  /** Filament colours only: every listed spool size. The picker asks for one when there are several. */
  sizes?: CatalogSize[];
}

/** One spool size of a filament colour (one OFD product and its variant). */
export interface CatalogSize {
  variantId: string;
  label: string | null;
  /** Net filament weight in g. */
  weight?: number;
  diameter?: number;
  emptySpoolWeight?: number;
  productCode?: string;
  owned: number;
  status: "ACTIVE" | "DISCONTINUED";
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
