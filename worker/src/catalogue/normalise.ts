import { createHash } from "node:crypto";
import type { PaintdexPaint, PaintdexType } from "./paintdex/schema.js";

export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface NormalisedPaint {
  externalId: string;
  brandName: string;
  brandSlug: string;
  rangeName: string;
  rangeSlug: string;
  name: string;
  paintType: PaintdexType;
  metallic: boolean;
  discontinued: boolean;
  colorHex: string;
  code: string | null;
  contentHash: string;
}

/** `rangeSlugs` is keyed by `${brand}|${rangeName}` from ranges.json. */
export function normalisePaintdexPaint(p: PaintdexPaint, rangeSlugs: Map<string, string>): NormalisedPaint {
  const base = {
    externalId: p.id,
    brandName: p.brand,
    brandSlug: slugify(p.brand),
    rangeName: p.range,
    rangeSlug: rangeSlugs.get(`${p.brand}|${p.range}`) ?? slugify(p.range),
    name: p.name,
    paintType: p.type,
    metallic: p.metallic,
    discontinued: p.discontinued,
    colorHex: p.hex,
    code: p.code,
  };
  const contentHash = createHash("sha256").update(JSON.stringify(base)).digest("hex");
  return { ...base, contentHash };
}
