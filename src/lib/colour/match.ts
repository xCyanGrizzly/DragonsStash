import { deltaE, type Oklab } from "./oklab";
import { MATCH_BANDS, matchBand, type MatchBand } from "./classify";
import type { SpecialtyClass } from "./specialty";

export interface ColourSource {
  lab: Oklab | null;
  specialtyClass: SpecialtyClass;
}

export interface ColourCandidate<T> extends ColourSource {
  item: T;
}

export interface ColourMatch<T> {
  item: T;
  deltaE: number;
  band: MatchBand;
}

/** Same class only, and NONE (varnish, medium) never matches anything. */
export function canMatch(source: SpecialtyClass, candidate: SpecialtyClass): boolean {
  return source !== "NONE" && source === candidate;
}

function eligible<T>(source: ColourSource, c: ColourCandidate<T>): c is ColourCandidate<T> & { lab: Oklab } {
  return c.lab !== null && canMatch(source.specialtyClass, c.specialtyClass);
}

/** Matches within `maxDeltaE` (default: loose, 0.10), nearest first, each labelled close/near/loose. */
export function rankColourMatches<T>(
  source: ColourSource,
  candidates: readonly ColourCandidate<T>[],
  opts: { maxDeltaE?: number; limit?: number } = {},
): ColourMatch<T>[] {
  const lab = source.lab;
  if (!lab || source.specialtyClass === "NONE") return [];
  const max = Math.min(opts.maxDeltaE ?? MATCH_BANDS.loose, MATCH_BANDS.loose);
  const out: ColourMatch<T>[] = [];
  for (const c of candidates) {
    if (!eligible(source, c)) continue;
    const d = deltaE(lab, c.lab);
    const band = matchBand(d);
    if (d > max || band === null) continue;
    out.push({ item: c.item, deltaE: d, band });
  }
  out.sort((a, b) => a.deltaE - b.deltaE);
  return opts.limit === undefined ? out : out.slice(0, opts.limit);
}

/** Nearest same-class candidate at any distance ("Nearest owned: Ultramarine, ΔE 0.14"). */
export function nearestColour<T>(source: ColourSource, candidates: readonly ColourCandidate<T>[]): { item: T; deltaE: number } | null {
  const lab = source.lab;
  if (!lab || source.specialtyClass === "NONE") return null;
  let best: { item: T; deltaE: number } | null = null;
  for (const c of candidates) {
    if (!eligible(source, c)) continue;
    const d = deltaE(lab, c.lab);
    if (!best || d < best.deltaE) best = { item: c.item, deltaE: d };
  }
  return best;
}
