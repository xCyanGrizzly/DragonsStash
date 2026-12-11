import type { ColourCell } from "./classify";
import type { SpecialtyClass } from "./specialty";

export const DISMISSAL_KEY_MAX = 160;
const KEY_RE = /^(?:gap:[a-z]{3,8}:[a-z]{3,5}:[A-Z]{4,11}|suggest:[A-Za-z0-9_-]{1,80}:[A-Za-z0-9_-]{1,64})$/;

/** A whole gap: gap:<family>:<band>:<class>. */
export function gapKey(cell: ColourCell, cls: SpecialtyClass): string {
  return `gap:${cell.family}:${cell.band}:${cls}`;
}

/** Context for suggestions shown under one gap. */
export function gapContext(cell: ColourCell, cls: SpecialtyClass): string {
  return `gap-${cell.family}-${cell.band}-${cls}`;
}

/** Context for suggestions shown under one colour-goal target. */
export function targetContext(targetId: string): string {
  return `target-${targetId}`;
}

/** One suggestion in one context: suggest:<contextKey>:<variantId>. */
export function suggestionKey(context: string, variantId: string): string {
  return `suggest:${context}:${variantId}`;
}

export function isDismissalKey(v: unknown): v is string {
  return typeof v === "string" && v.length <= DISMISSAL_KEY_MAX && KEY_RE.test(v);
}
