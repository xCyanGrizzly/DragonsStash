import { MATERIALS } from "@/lib/constants";

export type AppMaterial = (typeof MATERIALS)[number];

const NYLON = new Set(["PA", "PPA", "PAHT", "NYLON"]);

/**
 * Maps an OFD material ("PLA", "PETG-CF", "PA12", "PLA+") onto the app's fixed MATERIALS list
 * by its leading letters. The full OFD material stays on the catalogue range (`line`).
 */
export function toAppMaterial(raw: string | null | undefined): AppMaterial {
  const base = (raw ?? "").trim().toUpperCase().match(/^[A-Z]+/)?.[0] ?? "";
  if (NYLON.has(base)) return "Nylon";
  return MATERIALS.find((m) => m.toUpperCase() === base) ?? "Other";
}
