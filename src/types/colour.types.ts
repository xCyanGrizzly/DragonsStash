import type { ColourFamily, LightnessBand, MatchBand } from "@/lib/colour/classify";
import type { Oklab } from "@/lib/colour/oklab";
import type { SpecialtyClass } from "@/lib/colour/specialty";
import type { GoalClass } from "@/schemas/colour-goal.schema";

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

export interface ColourSuggestion extends CataloguePaintSummary {
  wishlisted: boolean;
  /** suggest:<gap context>:<variantId> */
  dismissKey: string;
}

export interface ColourGap {
  family: ColourFamily;
  band: LightnessBand;
  /** "light blue", "black" */
  label: string;
  /** gap:<family>:<band>:<class> */
  key: string;
  /** "No light blue. Nearest owned: Ultramarine, ΔE 0.14" */
  explanation: string;
  /** ACTIVE catalogue paints of the class in this cell, within the filters. */
  catalogueCount: number;
  suggestions: ColourSuggestion[];
}

export interface ColourGapsResult {
  specialty: SpecialtyClass;
  /** Owned paints of the class with a known colour. */
  ownedCount: number;
  /** Owned paints of any class without a usable hex: never counted. */
  unknownCount: number;
  /** Gaps hidden by a dismissal. */
  dismissedCount: number;
  gaps: ColourGap[];
}

export interface GoalSuggestion extends ColourSuggestion {
  match: ColourMatchInfo;
}

export interface GoalTargetView {
  id: string;
  label: string;
  hex: string;
  tolerance: MatchBand;
  specialtyClass: GoalClass;
  position: number;
  /** Nearest owned paint of the class within the tolerance. */
  covered: { paintId: string; name: string; brand: string; colorHex: string; match: ColourMatchInfo } | null;
  /** Only for uncovered targets: up to 5, nearest first. */
  suggestions: GoalSuggestion[];
  /** Suggestions within tolerance hidden by a dismissal. */
  dismissedCount: number;
}

export interface ColourGoalView {
  id: string;
  name: string;
  note: string | null;
  preferredBrandIds: string[];
  targets: GoalTargetView[];
}
