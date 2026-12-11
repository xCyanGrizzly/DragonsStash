import type { CatalogItem, CatalogSize } from "@/types/catalog.types";

/** The linkable item for one spool size of a colour. Filament.name is VARCHAR(128). */
export function itemForSize(item: CatalogItem, size: CatalogSize): CatalogItem {
  const sized: CatalogItem = {
    ...item,
    id: size.variantId,
    variantId: size.variantId,
    name: (size.label ? `${item.name} (${size.label})` : item.name).slice(0, 128),
    weight: size.weight,
    diameter: size.diameter,
    emptySpoolWeight: size.emptySpoolWeight,
    productCode: size.productCode,
    owned: size.owned,
    status: size.status,
  };
  delete sized.sizes;
  return sized;
}

/** True when the picker must ask which spool size the user means. */
export function needsSizeStep(item: CatalogItem): boolean {
  return (item.sizes?.length ?? 0) > 1;
}

/** What a click selects: the item itself, its only size, or null when the size step must open. */
export function directSelection(item: CatalogItem): CatalogItem | null {
  if (!item.sizes || item.sizes.length === 0) return item;
  if (item.sizes.length === 1) return itemForSize(item, item.sizes[0]);
  return null;
}
