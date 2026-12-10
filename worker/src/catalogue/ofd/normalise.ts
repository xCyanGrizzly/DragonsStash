import { createHash } from "node:crypto";
import type { ExistingRecord } from "../plan.js";
import type { OfdSpool } from "./schema.js";

/** 87 + "-" + 8 uuid chars = 96 = product_ranges.slug width. */
const RANGE_SLUG_STEM = 87;

/** One OFD spool SKU, shaped for one CatalogueProduct (kind FILAMENT) with one ProductVariant. */
export interface NormalisedSpool {
  /** OFD size uuid. */
  externalId: string;
  /** Older uuids of this spool; not part of the content hash. */
  movedFrom: string[];
  brandName: string;
  brandSlug: string;
  /** Range = OFD filament line, e.g. "Prusament PLA". */
  rangeName: string;
  /** OFD reuses filament slugs within a brand (31 pairs), so the filament uuid prefix keeps ranges apart. */
  rangeSlug: string;
  rangeDiscontinued: boolean;
  material: string;
  /** Colour name, e.g. "Galaxy Black". */
  name: string;
  /** e.g. "1 kg · 1.75 mm" or "750 g · 2.85 mm · refill". */
  label: string;
  code: string | null;
  gtin: string | null;
  colorHex: string | null;
  netWeightG: number;
  emptySpoolWeightG: number | null;
  diameterMm: number;
  discontinued: boolean;
  contentHash: string;
}

export interface Rename {
  from: string;
  to: string;
}

export function spoolLabel(weightG: number, diameterMm: number, refill: boolean): string {
  const weight = weightG >= 1000 ? `${Number((weightG / 1000).toFixed(3))} kg` : `${weightG} g`;
  return `${weight} · ${diameterMm} mm${refill ? " · refill" : ""}`;
}

export function normaliseOfdSpool(s: OfdSpool): NormalisedSpool {
  const rangeDiscontinued = s.filament.discontinued || s.brand.discontinued;
  const base = {
    externalId: s.size.uuid,
    brandName: s.brand.name,
    brandSlug: s.brand.slug,
    rangeName: s.filament.name,
    rangeSlug: `${s.filament.slug.slice(0, RANGE_SLUG_STEM).replace(/-+$/, "")}-${s.filament.uuid.slice(0, 8)}`,
    rangeDiscontinued,
    material: s.filament.material,
    name: s.variant.name,
    label: spoolLabel(s.size.weightG, s.size.diameterMm, s.size.refill),
    code: s.size.articleNumber,
    gtin: s.size.gtin,
    colorHex: s.variant.colorHex,
    netWeightG: s.size.weightG,
    emptySpoolWeightG: s.size.emptySpoolWeightG,
    diameterMm: s.size.diameterMm,
    discontinued: rangeDiscontinued || s.variant.discontinued || s.size.discontinued,
  };
  const contentHash = createHash("sha256").update(JSON.stringify(base)).digest("hex");
  return { ...base, movedFrom: s.size.movedFrom, contentHash };
}

/**
 * OFD keeps a spool's previous uuids in `moved_from`. When we hold a record under
 * an old uuid that is gone upstream and the new uuid is not held yet, rename the
 * record instead of unlisting it and creating a new variant, so user filaments
 * linked to that variant stay linked. Each old uuid is claimed at most once.
 */
export function resolveMoves(incoming: NormalisedSpool[], existing: ExistingRecord[]): Rename[] {
  const held = new Set(existing.map((e) => e.externalId));
  const upstream = new Set(incoming.map((s) => s.externalId));
  const claimed = new Set<string>();
  const renames: Rename[] = [];
  for (const s of incoming) {
    if (held.has(s.externalId)) continue;
    const from = s.movedFrom.find((id) => held.has(id) && !upstream.has(id) && !claimed.has(id));
    if (!from) continue;
    claimed.add(from);
    renames.push({ from, to: s.externalId });
  }
  return renames;
}

export function applyRenames(existing: ExistingRecord[], renames: Rename[]): ExistingRecord[] {
  const to = new Map(renames.map((r) => [r.from, r.to]));
  return existing.map((e) => {
    const renamed = to.get(e.externalId);
    return renamed ? { ...e, externalId: renamed } : e;
  });
}
