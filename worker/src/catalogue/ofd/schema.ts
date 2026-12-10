import { slugify } from "../normalise.js";

/** Row caps per table: roughly 6–10x what OFD served on 2026-12-10. */
export const OFD_LIMITS = { brands: 2_000, filaments: 20_000, variants: 100_000, sizes: 150_000 } as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX_RE = /^#[0-9A-F]{6}$/;
const GTIN_RE = /^[0-9]{8,14}$/;
const VERSION_RE = /^[0-9A-Za-z.-]{1,32}$/;
const MAX_MOVED_FROM = 8;

export interface OfdBrand {
  id: string;
  name: string;
  /** slugify(name), ≤ 64 chars (catalogue_brands.slug). */
  slug: string;
  discontinued: boolean;
}

export interface OfdFilament {
  id: string;
  uuid: string;
  brandId: string;
  name: string;
  /** slugify(OFD slug). */
  slug: string;
  material: string;
  discontinued: boolean;
}

export interface OfdVariant {
  id: string;
  filamentId: string;
  name: string;
  colorHex: string | null;
  discontinued: boolean;
}

export interface OfdSize {
  uuid: string;
  variantId: string;
  weightG: number;
  diameterMm: number;
  emptySpoolWeightG: number | null;
  refill: boolean;
  gtin: string | null;
  articleNumber: string | null;
  discontinued: boolean;
  movedFrom: string[];
}

export interface OfdSpool {
  brand: OfdBrand;
  filament: OfdFilament;
  variant: OfdVariant;
  size: OfdSize;
}

export interface OfdParseError {
  id: string | null;
  message: string;
}

export interface OfdDump {
  version: string;
  spools: OfdSpool[];
  errors: OfdParseError[];
}

type Row = Record<string, unknown>;

function asRow(v: unknown): Row | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : null;
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 && t.length <= max ? t : null;
}

function uuid(v: unknown): string | null {
  return typeof v === "string" && UUID_RE.test(v) ? v : null;
}

function num(v: unknown, min: number, max: number): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;
}

function parseBrand(r: Row): OfdBrand | null {
  const id = uuid(r.id);
  const name = str(r.name, 128);
  if (!id || !name) return null;
  const slug = slugify(name);
  if (!slug || slug.length > 64) return null;
  return { id, name, slug, discontinued: r.discontinued === true };
}

function parseFilament(r: Row): OfdFilament | null {
  const id = uuid(r.id);
  const fUuid = uuid(r.uuid);
  const brandId = uuid(r.brand_id);
  const name = str(r.name, 128);
  const rawSlug = str(r.slug, 128);
  const material = str(r.material, 32);
  if (!id || !fUuid || !brandId || !name || !rawSlug || !material) return null;
  const slug = slugify(rawSlug);
  if (!slug) return null;
  return { id, uuid: fUuid, brandId, name, slug, material, discontinued: r.discontinued === true };
}

function parseVariant(r: Row): OfdVariant | null {
  const id = uuid(r.id);
  const filamentId = uuid(r.filament_id);
  const name = str(r.name, 160);
  if (!id || !filamentId || !name) return null;
  const hex = typeof r.color_hex === "string" ? r.color_hex.toUpperCase() : null;
  return { id, filamentId, name, colorHex: hex && HEX_RE.test(hex) ? hex : null, discontinued: r.discontinued === true };
}

function parseSize(r: Row): OfdSize | string {
  const id = uuid(r.uuid);
  if (!id) return "invalid uuid";
  const variantId = uuid(r.variant_id);
  if (!variantId) return "invalid variant_id";
  const weightG = num(r.filament_weight, 1, 100_000);
  if (weightG === null) return "invalid filament_weight";
  const diameterMm = num(r.diameter, 1, 5);
  if (diameterMm === null) return "invalid diameter";
  let movedFrom: string[] = [];
  if (r.moved_from !== undefined && r.moved_from !== null) {
    if (!Array.isArray(r.moved_from) || r.moved_from.length > MAX_MOVED_FROM) return "invalid moved_from";
    movedFrom = r.moved_from.filter((m): m is string => uuid(m) !== null);
  }
  return {
    uuid: id,
    variantId,
    weightG,
    diameterMm,
    emptySpoolWeightG: num(r.empty_spool_weight, 0, 5_000),
    refill: r.spool_refill === true,
    gtin: typeof r.gtin === "string" && GTIN_RE.test(r.gtin) ? r.gtin : null,
    articleNumber: str(r.article_number, 64),
    discontinued: r.discontinued === true,
    movedFrom,
  };
}

function table(root: Row, name: keyof typeof OFD_LIMITS): unknown[] {
  const rows = root[name];
  if (!Array.isArray(rows)) throw new Error(`OFD: '${name}' is not an array`);
  if (rows.length > OFD_LIMITS[name]) {
    throw new Error(`OFD: '${name}' has ${rows.length} rows; limit is ${OFD_LIMITS[name]}`);
  }
  return rows;
}

function byId<T extends { id: string }>(rows: unknown[], parse: (r: Row) => T | null): Map<string, T> {
  const out = new Map<string, T>();
  for (const raw of rows) {
    const r = asRow(raw);
    const parsed = r ? parse(r) : null;
    if (parsed && !out.has(parsed.id)) out.set(parsed.id, parsed);
  }
  return out;
}

/**
 * Validate OFD's `all.json` and join every size (one spool SKU) to its variant,
 * filament and brand. Structural problems (not an object, a table missing or
 * over its cap, no version) throw and fail the run. A bad or orphaned size is
 * skipped and reported in `errors` with its uuid when readable, so the sync
 * keeps (does not unlist) whatever we already hold for it.
 */
export function parseOfdDump(raw: unknown): OfdDump {
  const root = asRow(raw);
  if (!root) throw new Error("OFD: dump is not an object");
  const version = typeof root.version === "string" && VERSION_RE.test(root.version) ? root.version : null;
  if (!version) throw new Error("OFD: dump has no valid version");

  const brandRows = table(root, "brands");
  const filamentRows = table(root, "filaments");
  const variantRows = table(root, "variants");
  const sizeRows = table(root, "sizes");

  const brands = byId(brandRows, parseBrand);
  const filaments = byId(filamentRows, parseFilament);
  const variants = byId(variantRows, parseVariant);

  const spools: OfdSpool[] = [];
  const errors: OfdParseError[] = [];
  const seen = new Set<string>();
  for (const item of sizeRows) {
    const r = asRow(item);
    if (!r) {
      errors.push({ id: null, message: "record is not an object" });
      continue;
    }
    const size = parseSize(r);
    if (typeof size === "string") {
      errors.push({ id: uuid(r.uuid), message: size });
      continue;
    }
    if (seen.has(size.uuid)) {
      errors.push({ id: size.uuid, message: "duplicate uuid" });
      continue;
    }
    seen.add(size.uuid);
    const variant = variants.get(size.variantId);
    const filament = variant ? filaments.get(variant.filamentId) : undefined;
    const brand = filament ? brands.get(filament.brandId) : undefined;
    if (!variant || !filament || !brand) {
      errors.push({ id: size.uuid, message: "missing or invalid parent row" });
      continue;
    }
    spools.push({ brand, filament, variant, size });
  }
  return { version, spools, errors };
}
