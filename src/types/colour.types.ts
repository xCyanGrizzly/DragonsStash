import type { MatchBand } from "@/lib/colour/classify";
import type { Oklab } from "@/lib/colour/oklab";
import type { SpecialtyClass } from "@/lib/colour/specialty";

/** One of the session user's non-archived paints with its app-computed colour. */
export interface OwnedPaintColour {
  id: string;
  name: string;
  brand: string;
  colorHex: string;
  catalogueVariantId: string | null;
  /** Null when the paint's hex is missing or invalid ("colour unknown"). */
  lab: Oklab | null;
  specialtyClass: SpecialtyClass;
}

export interface ColourMatchInfo {
  deltaE: number;
  band: MatchBand;
}

/** A catalogue paint as every colour page shows it. Never carries a price. */
export interface CataloguePaintSummary {
  variantId: string;
  name: string;
  brandName: string;
  rangeName: string | null;
  colorHex: string | null;
  discontinued: boolean;
  /** Variant or product status is UNLISTED. Only possible when a query asked to include it. */
  unlisted: boolean;
  /** Non-archived paints of the session user linked to this variant. */
  owned: number;
}

export interface SimilarOwnedPaint extends ColourMatchInfo {
  id: string;
  name: string;
  brand: string;
  colorHex: string;
}

export interface SimilarCataloguePaint extends CataloguePaintSummary, ColourMatchInfo {}

export interface SimilarPaintsResult {
  source: { name: string; brandName: string | null; colorHex: string | null; specialtyClass: SpecialtyClass };
  owned: SimilarOwnedPaint[];
  catalogue: SimilarCataloguePaint[];
}

export interface ExplorerRow extends CataloguePaintSummary {
  wishlisted: boolean;
  isNew: boolean;
}

export interface ExplorerResult {
  rows: ExplorerRow[];
  total: number;
  page: number;
  pageCount: number;
}

export interface ExplorerOptions {
  brands: { id: string; name: string }[];
  /** Ranges of the selected brand; empty until a brand is chosen. */
  ranges: { id: string; name: string }[];
}
