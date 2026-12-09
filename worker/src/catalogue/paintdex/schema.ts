import { slugify } from "../normalise.js";

export const PAINTDEX_TYPES = ["opaque", "contrast", "wash", "glaze", "ink", "primer", "varnish", "medium", "technical"] as const;
export type PaintdexType = (typeof PAINTDEX_TYPES)[number];

export interface PaintdexPaint {
  id: string;
  name: string;
  brand: string;
  range: string;
  type: PaintdexType;
  hex: string;
  code: string | null;
  discontinued: boolean;
  metallic: boolean;
}

export interface PaintdexRange {
  brand: string;
  name: string;
  slug: string;
  line: string | null;
  format: string | null;
  discontinued: boolean;
}

export interface ParseError {
  file: string;
  id: string | null;
  message: string;
}

export interface ParseResult {
  paints: PaintdexPaint[];
  errors: ParseError[];
}

const ID_RE = /^[a-z0-9-]{1,191}$/;
const HEX_RE = /^#[0-9A-F]{6}$/;

function str(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim().length > 0 && v.length <= max ? v.trim() : null;
}

/** Validate one paint record. Returns the paint or a reason it was rejected. */
function parsePaint(raw: unknown): PaintdexPaint | string {
  if (typeof raw !== "object" || raw === null) return "record is not an object";
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !ID_RE.test(r.id)) return "invalid id";
  const name = str(r.name, 160);
  if (!name) return "invalid name";
  const brand = str(r.brand, 128);
  if (!brand) return "invalid brand";
  const brandSlug = slugify(brand);
  if (!brandSlug || brandSlug.length > 64) return "invalid brand";
  const range = str(r.range, 128);
  if (!range) return "invalid range";
  const rangeSlug = slugify(range);
  if (!rangeSlug || rangeSlug.length > 96) return "invalid range";
  if (!PAINTDEX_TYPES.includes(r.type as PaintdexType)) return `invalid type ${typeof r.type === "string" ? r.type.slice(0, 32) : typeof r.type}`;
  const hex = typeof r.hex === "string" ? r.hex.toUpperCase() : null;
  if (!hex || !HEX_RE.test(hex)) return "invalid hex";
  const code = r.code == null ? null : str(r.code, 64);
  if (r.code != null && code === null) return "invalid code";
  return {
    id: r.id,
    name,
    brand,
    range,
    type: r.type as PaintdexType,
    hex,
    code,
    discontinued: r.discontinued === true,
    metallic: r.metallic === true,
  };
}

export function parsePaintdexFile(raw: unknown, file: string): ParseResult {
  if (!Array.isArray(raw)) return { paints: [], errors: [{ file, id: null, message: "file is not a JSON array" }] };
  const paints: PaintdexPaint[] = [];
  const errors: ParseError[] = [];
  for (const item of raw) {
    const parsed = parsePaint(item);
    if (typeof parsed === "string") {
      const rawId = (item as { id?: unknown })?.id;
      const id = typeof rawId === "string" && ID_RE.test(rawId) ? rawId : null;
      errors.push({ file, id, message: parsed });
    } else {
      paints.push(parsed);
    }
  }
  return { paints, errors };
}

const SLUG_RE = /^[a-z0-9-]{1,96}$/;

export function parsePaintdexRanges(raw: unknown): PaintdexRange[] {
  const ranges = (raw as { ranges?: unknown })?.ranges;
  if (typeof ranges !== "object" || ranges === null) throw new Error("ranges.json: missing 'ranges' object");
  const out: PaintdexRange[] = [];
  for (const [brandKey, byName] of Object.entries(ranges as Record<string, unknown>)) {
    const brand = brandKey.trim();
    if (!brand || brand.length > 128) continue;
    if (typeof byName !== "object" || byName === null) continue;
    for (const [nameKey, def] of Object.entries(byName as Record<string, unknown>)) {
      const name = nameKey.trim();
      if (!name || name.length > 128) continue;
      if (typeof def !== "object" || def === null) continue;
      const slugRaw = (def as Record<string, unknown>).slug;
      if (typeof slugRaw !== "string" || !SLUG_RE.test(slugRaw)) continue;
      const slug = slugRaw;
      const lineStr = typeof (def as Record<string, unknown>).line === "string" ? (def as Record<string, unknown>).line as string : null;
      const line = lineStr ? str(lineStr, 64) : null;
      const formatStr = typeof (def as Record<string, unknown>).format === "string" ? (def as Record<string, unknown>).format as string : null;
      const format = formatStr ? str(formatStr, 32) : null;
      out.push({
        brand,
        name,
        slug,
        line,
        format,
        discontinued: (def as Record<string, unknown>).discontinued === true,
      });
    }
  }
  return out;
}
