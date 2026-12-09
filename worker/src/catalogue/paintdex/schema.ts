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
  const range = str(r.range, 128);
  if (!range) return "invalid range";
  if (!PAINTDEX_TYPES.includes(r.type as PaintdexType)) return `invalid type ${String(r.type)}`;
  if (typeof r.hex !== "string" || !HEX_RE.test(r.hex)) return "invalid hex";
  const code = r.code == null ? null : str(r.code, 64);
  if (r.code != null && code === null) return "invalid code";
  return {
    id: r.id,
    name,
    brand,
    range,
    type: r.type as PaintdexType,
    hex: r.hex,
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
      const id = typeof (item as { id?: unknown })?.id === "string" ? (item as { id: string }).id : null;
      errors.push({ file, id, message: parsed });
    } else {
      paints.push(parsed);
    }
  }
  return { paints, errors };
}

export function parsePaintdexRanges(raw: unknown): PaintdexRange[] {
  const ranges = (raw as { ranges?: unknown })?.ranges;
  if (typeof ranges !== "object" || ranges === null) throw new Error("ranges.json: missing 'ranges' object");
  const out: PaintdexRange[] = [];
  for (const [brand, byName] of Object.entries(ranges as Record<string, unknown>)) {
    if (typeof byName !== "object" || byName === null) continue;
    for (const [name, def] of Object.entries(byName as Record<string, Record<string, unknown>>)) {
      const slug = typeof def?.slug === "string" ? def.slug : null;
      if (!slug) continue;
      out.push({
        brand,
        name,
        slug,
        line: typeof def.line === "string" ? def.line : null,
        format: typeof def.format === "string" ? def.format : null,
        discontinued: def.discontinued === true,
      });
    }
  }
  return out;
}
