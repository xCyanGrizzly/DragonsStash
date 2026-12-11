import type { MatchBand } from "./classify";
import type { SpecialtyClass } from "./specialty";

export const SPECIALTY_LABELS: Record<SpecialtyClass, string> = {
  OPAQUE: "Opaque",
  METALLIC: "Metallic",
  TRANSLUCENT: "Contrast / wash / glaze / ink",
  TECHNICAL: "Technical",
  NONE: "Varnish / medium",
};

export function formatDeltaE(d: number): string {
  return `ΔE ${d.toFixed(2)}`;
}

export function matchLabel(m: { band: MatchBand; deltaE: number }): string {
  return `${m.band} · ${formatDeltaE(m.deltaE)}`;
}
