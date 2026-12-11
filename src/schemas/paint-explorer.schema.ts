import { z } from "zod/v4";
import { COLOUR_FAMILIES, LIGHTNESS_BANDS, type ColourFamily, type LightnessBand } from "@/lib/colour/classify";
import { SPECIALTY_CLASSES, type SpecialtyClass } from "@/lib/colour/specialty";
import type { ExplorerOptions } from "@/types/colour.types";

/** Paintdex paint types (CatalogueProduct.paintType). */
export const PAINT_TYPES = ["opaque", "contrast", "wash", "glaze", "ink", "primer", "technical", "varnish", "medium"] as const;
export type PaintType = (typeof PAINT_TYPES)[number];

export const EXPLORER_OWNERSHIP = ["owned", "missing", "wishlisted"] as const;
export type ExplorerOwnership = (typeof EXPLORER_OWNERSHIP)[number];

export const EXPLORER_PER_PAGE = 48;

export interface ExplorerFilters {
  brandId?: string;
  rangeId?: string;
  paintType?: PaintType;
  specialty?: SpecialtyClass;
  family?: ColourFamily;
  band?: LightnessBand;
  ownership?: ExplorerOwnership;
  fresh: boolean;
  includeUnlisted: boolean;
  sort: "name" | "hue";
  page: number;
}

const idSchema = z.string().min(1).max(64);
const pageSchema = z.coerce.number().int().min(1).max(10_000);

interface Parser<T> {
  safeParse(v: unknown): { success: boolean; data?: T };
}

/** One query-string value through a schema; repeated, empty or invalid values are ignored. */
function pick<T>(schema: Parser<T>, v: string | string[] | undefined): T | undefined {
  if (typeof v !== "string" || v === "") return undefined;
  const r = schema.safeParse(v);
  return r.success ? r.data : undefined;
}

export function parseExplorerFilters(sp: Record<string, string | string[] | undefined>): ExplorerFilters {
  return {
    brandId: pick(idSchema, sp.brand),
    rangeId: pick(idSchema, sp.range),
    paintType: pick(z.enum(PAINT_TYPES), sp.type),
    specialty: pick(z.enum(SPECIALTY_CLASSES), sp.specialty),
    family: pick(z.enum(COLOUR_FAMILIES), sp.family),
    band: pick(z.enum(LIGHTNESS_BANDS), sp.band),
    ownership: pick(z.enum(EXPLORER_OWNERSHIP), sp.own),
    fresh: sp.fresh === "1",
    includeUnlisted: sp.unlisted === "1",
    sort: pick(z.enum(["name", "hue"]), sp.sort) ?? "name",
    page: pick(pageSchema, sp.page) ?? 1,
  };
}

/**
 * Drops a brandId or rangeId that doesn't appear in the given options: an unknown/foreign id,
 * or a range left over from a brand the filters no longer select. Pure — it trusts `options` to
 * already be scoped to `f.brandId`; when the brandId itself gets dropped here, the caller must
 * re-fetch options for no brand (so a stale, brand-scoped range list can't let a foreign range
 * through a second pass) and sanitise again.
 */
export function sanitiseExplorerFilters(f: ExplorerFilters, options: ExplorerOptions): ExplorerFilters {
  const brandId = f.brandId && options.brands.some((b) => b.id === f.brandId) ? f.brandId : undefined;
  const rangeId = f.rangeId && options.ranges.some((r) => r.id === f.rangeId) ? f.rangeId : undefined;
  return { ...f, brandId, rangeId };
}

/** The query string for a filter set, with defaults left out. */
export function explorerQuery(f: ExplorerFilters): string {
  const q = new URLSearchParams();
  if (f.brandId) q.set("brand", f.brandId);
  if (f.rangeId) q.set("range", f.rangeId);
  if (f.paintType) q.set("type", f.paintType);
  if (f.specialty) q.set("specialty", f.specialty);
  if (f.family) q.set("family", f.family);
  if (f.band) q.set("band", f.band);
  if (f.ownership) q.set("own", f.ownership);
  if (f.fresh) q.set("fresh", "1");
  if (f.includeUnlisted) q.set("unlisted", "1");
  if (f.sort !== "name") q.set("sort", f.sort);
  if (f.page > 1) q.set("page", String(f.page));
  return q.toString();
}
