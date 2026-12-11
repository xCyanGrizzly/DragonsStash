import { normaliseBrand, normaliseName } from "./match";
import { toAppMaterial } from "./ofd-material";

export interface FilamentCatalogueEntry {
  variantId: string;
  /** OFD product name = the colour name. */
  productName: string;
  brandName: string;
  rangeName: string | null;
  /** Raw OFD material (PLA, PLA+, PETG-CF, …). */
  material: string | null;
  label: string | null;
  colorHex: string | null;
  diameterMm: number | null;
  netWeightG: number | null;
}

export type FilamentMatchCandidate = Pick<
  FilamentCatalogueEntry,
  "variantId" | "productName" | "brandName" | "rangeName" | "material" | "label" | "colorHex"
>;

export interface FilamentMatchSuggestion {
  filamentId: string;
  filamentName: string;
  filamentBrand: string;
  filamentMaterial: string;
  filamentColorHex: string;
  candidates: FilamentMatchCandidate[];
}

interface OwnedFilament {
  id: string;
  name: string;
  brand: string;
  material: string;
  color: string;
  colorHex: string;
  diameter: number;
  spoolWeight: number;
}

const MAX_CANDIDATES = 5;

function sameNumber(a: number, b: number, tolerance: number): boolean {
  return Math.abs(a - b) < tolerance;
}

/**
 * Proposes catalogue spools for unlinked filaments. A candidate must share the normalised brand,
 * the app material, the normalised colour name and the diameter; the net weight must match when
 * both sides know it. Exact OFD material ranks first. Never links anything by itself.
 */
export function suggestFilamentMatches(filaments: OwnedFilament[], catalogue: FilamentCatalogueEntry[]): FilamentMatchSuggestion[] {
  const byKey = new Map<string, FilamentCatalogueEntry[]>();
  for (const c of catalogue) {
    const key = `${normaliseBrand(c.brandName)}|${toAppMaterial(c.material).toLowerCase()}|${normaliseName(c.productName)}`;
    const list = byKey.get(key);
    if (list) list.push(c);
    else byKey.set(key, [c]);
  }

  const out: FilamentMatchSuggestion[] = [];
  for (const f of filaments) {
    const key = `${normaliseBrand(f.brand)}|${f.material.toLowerCase()}|${normaliseName(f.color)}`;
    // Case-insensitive but punctuation-sensitive: normaliseName would turn "PLA+" into "pla".
    const exactMaterial = f.material.trim().toLowerCase();
    const candidates = (byKey.get(key) ?? [])
      .filter((c) => c.diameterMm != null && sameNumber(c.diameterMm, f.diameter, 0.01))
      .filter((c) => c.netWeightG == null || !(f.spoolWeight > 0) || sameNumber(c.netWeightG, f.spoolWeight, 1))
      .map((c) => ({ c, exact: (c.material ?? "").trim().toLowerCase() === exactMaterial }))
      .sort((a, b) =>
        a.exact !== b.exact ? (a.exact ? -1 : 1) : (a.c.rangeName ?? "").localeCompare(b.c.rangeName ?? "") || a.c.variantId.localeCompare(b.c.variantId),
      )
      .slice(0, MAX_CANDIDATES)
      .map(({ c }) => ({
        variantId: c.variantId, productName: c.productName, brandName: c.brandName, rangeName: c.rangeName,
        material: c.material, label: c.label, colorHex: c.colorHex,
      }));
    if (candidates.length === 0) continue;
    out.push({
      filamentId: f.id, filamentName: f.name, filamentBrand: f.brand, filamentMaterial: f.material,
      filamentColorHex: f.colorHex, candidates,
    });
  }
  return out;
}
