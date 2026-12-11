import { z } from "zod/v4";
import type { SpecialtyClass } from "@/lib/colour/specialty";
import { PAINT_TYPES, type PaintType } from "./paint-explorer.schema";

/** NONE (varnish, medium) is not offered: it never matches. */
export const GAP_CLASSES = ["OPAQUE", "METALLIC", "TRANSLUCENT", "TECHNICAL"] as const satisfies readonly SpecialtyClass[];
export type GapClass = (typeof GAP_CLASSES)[number];

export interface GapFilters {
  specialty: GapClass;
  /** Preferred catalogue brands; empty = all. */
  brandIds: string[];
  /** Paintdex paint types; empty = all. */
  paintTypes: PaintType[];
}

const MAX_BRANDS = 20;

function many(v: string | string[] | undefined): string[] {
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

export function parseGapFilters(sp: Record<string, string | string[] | undefined>): GapFilters {
  const specialty = z.enum(GAP_CLASSES).safeParse(sp.specialty);
  const types: readonly string[] = PAINT_TYPES;
  return {
    specialty: specialty.success ? specialty.data : "OPAQUE",
    brandIds: [...new Set(many(sp.brand).filter((id) => id.length > 0 && id.length <= 64))].slice(0, MAX_BRANDS),
    paintTypes: [...new Set(many(sp.type).filter((t): t is PaintType => types.includes(t)))],
  };
}
