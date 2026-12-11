function fold(s: string): string {
  return s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Old catalogue and free-text brand names → the folded Paintdex brand. */
const BRAND_ALIASES: Record<string, string> = {
  citadel: "warhammer",
  citadelcolour: "warhammer",
  gamesworkshop: "warhammer",
  thearmypainter: "armypainter",
  ammobymig: "mig",
  ammo: "mig",
  migjimenez: "mig",
  p3privateerpress: "p3",
  privateerpress: "p3",
  formulap3: "p3",
  akinteractive: "akinteractive",
  ak: "akinteractive",
};

export function normaliseBrand(brand: string): string {
  const f = fold(brand);
  return BRAND_ALIASES[f] ?? f;
}

export function normaliseName(name: string): string {
  return fold(name);
}

export interface MatchCandidate {
  variantId: string;
  productName: string;
  brandName: string;
  rangeName: string | null;
  colorHex: string | null;
  confidence: "exact" | "name";
}

export interface PaintMatchSuggestion {
  paintId: string;
  paintName: string;
  paintBrand: string;
  paintColorHex: string;
  candidates: MatchCandidate[];
}

const MAX_CANDIDATES = 5;

/** Propose catalogue matches by normalised name; same (aliased) brand ranks first. Never auto-links. */
export function suggestPaintMatches(
  paints: { id: string; name: string; brand: string; colorHex: string }[],
  catalogue: Omit<MatchCandidate, "confidence">[],
): PaintMatchSuggestion[] {
  const byName = new Map<string, Omit<MatchCandidate, "confidence">[]>();
  for (const c of catalogue) {
    const key = normaliseName(c.productName);
    const list = byName.get(key);
    if (list) list.push(c);
    else byName.set(key, [c]);
  }

  const out: PaintMatchSuggestion[] = [];
  for (const p of paints) {
    const hits = byName.get(normaliseName(p.name)) ?? [];
    if (hits.length === 0) continue;
    const brand = normaliseBrand(p.brand);
    const candidates = hits
      .map((c) => ({ ...c, confidence: normaliseBrand(c.brandName) === brand ? ("exact" as const) : ("name" as const) }))
      .sort((a, b) => (a.confidence === b.confidence ? a.brandName.localeCompare(b.brandName) : a.confidence === "exact" ? -1 : 1))
      .slice(0, MAX_CANDIDATES);
    out.push({ paintId: p.id, paintName: p.name, paintBrand: p.brand, paintColorHex: p.colorHex, candidates });
  }
  return out;
}
