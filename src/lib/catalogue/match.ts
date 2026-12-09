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
