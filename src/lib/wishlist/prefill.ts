import type { InventoryPrefill, WishlistEntry } from "@/types/wishlist.types";
import { toAppMaterial } from "@/lib/catalogue/ofd-material";

type PrefillSource = Pick<
  WishlistEntry,
  | "kind"
  | "name"
  | "brand"
  | "colorHex"
  | "catalogueVariantId"
  | "catalogueProductName"
  | "material"
  | "diameter"
  | "spoolWeight"
  | "emptySpoolWeight"
  | "line"
  | "volume"
>;

/** Inventory columns: name VARCHAR(128), brand VARCHAR(64), color VARCHAR(64). Never carries cost/price (D10). */
export function toInventoryPrefill(entry: PrefillSource): InventoryPrefill {
  const isPaint = entry.kind === "PAINT";
  const isFilament = entry.kind === "FILAMENT";

  // For FILAMENT, the wishlist item's own name is a composite ("<range> <product> (<label>)");
  // the catalogue product name is the colour name, matching the filament browser (catalogue.queries.ts).
  const color = isPaint
    ? entry.name.slice(0, 64)
    : isFilament && entry.catalogueProductName
      ? entry.catalogueProductName.slice(0, 64)
      : undefined;

  return {
    name: entry.name.slice(0, 128),
    brand: (entry.brand ?? "").slice(0, 64),
    color,
    colorHex: entry.colorHex ?? undefined,
    catalogueVariantId: entry.catalogueVariantId ?? undefined,
    material: isFilament && entry.material ? toAppMaterial(entry.material) : undefined,
    diameter: isFilament ? (entry.diameter ?? undefined) : undefined,
    spoolWeight: isFilament ? (entry.spoolWeight ?? undefined) : undefined,
    emptySpoolWeight: isFilament ? (entry.emptySpoolWeight ?? undefined) : undefined,
    line: isPaint ? (entry.line?.slice(0, 64) ?? undefined) : undefined,
    volume: isPaint ? (entry.volume ?? undefined) : undefined,
  };
}
