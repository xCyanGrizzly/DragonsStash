import { oklchToOklab, type Oklab, type Oklch } from "./oklab";

export const COLOUR_FAMILIES = [
  "red", "orange", "brown", "yellow", "green", "teal", "blue", "purple", "pink", "black", "grey", "white",
] as const;
export type ColourFamily = (typeof COLOUR_FAMILIES)[number];

export const LIGHTNESS_BANDS = ["dark", "mid", "light"] as const;
export type LightnessBand = (typeof LIGHTNESS_BANDS)[number];

/** ΔE thresholds (inclusive). Beyond `loose` is not a match. */
export const MATCH_BANDS = { close: 0.03, near: 0.06, loose: 0.1 } as const;
export type MatchBand = keyof typeof MATCH_BANDS;
export const MATCH_BAND_NAMES = ["close", "near", "loose"] as const satisfies readonly MatchBand[];

const NEUTRAL_CHROMA = 0.04;
const BROWN_MAX_L = 0.55;

/** Normalises a hue to 0..360 (wrapping); a non-finite hue (e.g. NaN) becomes 0. */
function normaliseHue(h: number): number {
  if (!Number.isFinite(h)) return 0;
  return ((h % 360) + 360) % 360;
}

/** Hue family (fixed bounds, lower bound inclusive); neutrals below C 0.04; dark red/orange is brown. */
export function colourFamily(c: Oklch): ColourFamily {
  if (c.C < NEUTRAL_CHROMA) return c.L < 0.3 ? "black" : c.L >= 0.85 ? "white" : "grey";
  const h = normaliseHue(c.h);
  let family: ColourFamily =
    h >= 335 || h < 15 ? "pink"
    : h < 45 ? "red"
    : h < 75 ? "orange"
    : h < 115 ? "yellow"
    : h < 165 ? "green"
    : h < 215 ? "teal"
    : h < 280 ? "blue"
    : "purple";
  if ((family === "red" || family === "orange") && c.L < BROWN_MAX_L) family = "brown";
  return family;
}

export function lightnessBand(L: number): LightnessBand {
  return L < 0.45 ? "dark" : L < 0.7 ? "mid" : "light";
}

export function matchBand(dE: number): MatchBand | null {
  if (dE <= MATCH_BANDS.close) return "close";
  if (dE <= MATCH_BANDS.near) return "near";
  if (dE <= MATCH_BANDS.loose) return "loose";
  return null;
}

export interface ColourCell {
  family: ColourFamily;
  band: LightnessBand;
}

const ALL_BANDS = (family: ColourFamily): ColourCell[] => LIGHTNESS_BANDS.map((band) => ({ family, band }));

/** Every reachable cell (29): red/orange have no dark, brown no light, black only dark, white only light. */
export const COLOUR_CELLS: readonly ColourCell[] = [
  { family: "red", band: "mid" }, { family: "red", band: "light" },
  { family: "orange", band: "mid" }, { family: "orange", band: "light" },
  { family: "brown", band: "dark" }, { family: "brown", band: "mid" },
  ...ALL_BANDS("yellow"), ...ALL_BANDS("green"), ...ALL_BANDS("teal"),
  ...ALL_BANDS("blue"), ...ALL_BANDS("purple"), ...ALL_BANDS("pink"),
  { family: "black", band: "dark" },
  ...ALL_BANDS("grey"),
  { family: "white", band: "light" },
];

export function cellKey(c: ColourCell): string {
  return `${c.family}:${c.band}`;
}

const CENTRE_HUE: Partial<Record<ColourFamily, number>> = {
  pink: 355, red: 30, orange: 60, brown: 45, yellow: 95, green: 140, teal: 190, blue: 247.5, purple: 307.5,
};
const BAND_L: Record<LightnessBand, number> = { dark: 0.325, mid: 0.575, light: 0.825 };
/** Cells whose lightness range is narrower than their band. */
const CELL_L: Record<string, number> = {
  "black:dark": 0.15, "grey:dark": 0.375, "grey:mid": 0.575, "grey:light": 0.775, "white:light": 0.925,
  "red:mid": 0.625, "orange:mid": 0.625, "brown:mid": 0.5,
};
const CENTRE_CHROMA = 0.1;

/** A representative colour in the middle of the cell (gap suggestions rank by distance to it). */
export function cellCentre(c: ColourCell): Oklab {
  const L = CELL_L[cellKey(c)] ?? BAND_L[c.band];
  const hue = CENTRE_HUE[c.family];
  if (hue === undefined) return { L, a: 0, b: 0 };
  return oklchToOklab({ L, C: CENTRE_CHROMA, h: hue });
}

export function cellLabel(c: ColourCell): string {
  if (c.family === "black" || c.family === "white") return c.family;
  return `${c.band} ${c.family}`;
}
