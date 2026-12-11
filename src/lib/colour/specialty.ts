export const SPECIALTY_CLASSES = ["OPAQUE", "METALLIC", "TRANSLUCENT", "TECHNICAL", "NONE"] as const;
export type SpecialtyClass = (typeof SPECIALTY_CLASSES)[number];

/** Catalogue paint types (Paintdex, lower case) that are see-through. */
export const TRANSLUCENT_TYPES = ["contrast", "wash", "glaze", "ink"] as const;
/** Catalogue paint types that are not colours at all and never match. */
export const NONE_TYPES = ["varnish", "medium"] as const;
export const TECHNICAL_TYPE = "technical";

/** Catalogue product → class. Metallic wins; unknown and null types count as OPAQUE. */
export function catalogueSpecialtyClass(p: { paintType: string | null; metallic: boolean }): SpecialtyClass {
  if (p.metallic) return "METALLIC";
  const t = p.paintType;
  if (t && (TRANSLUCENT_TYPES as readonly string[]).includes(t)) return "TRANSLUCENT";
  if (t === TECHNICAL_TYPE) return "TECHNICAL";
  if (t && (NONE_TYPES as readonly string[]).includes(t)) return "NONE";
  return "OPAQUE";
}

/** Owned paint without a catalogue link → class from its finish. */
export function finishSpecialtyClass(finish: string): SpecialtyClass {
  switch (finish) {
    case "Metallic":
      return "METALLIC";
    case "Wash":
    case "Contrast":
    case "Ink":
      return "TRANSLUCENT";
    case "Varnish":
      return "NONE";
    default:
      return "OPAQUE";
  }
}

/** Owned paint: the linked product's class when linked, otherwise from the finish. */
export function paintSpecialtyClass(paint: {
  finish: string;
  catalogueVariant?: { product: { paintType: string | null; metallic: boolean } } | null;
}): SpecialtyClass {
  return paint.catalogueVariant ? catalogueSpecialtyClass(paint.catalogueVariant.product) : finishSpecialtyClass(paint.finish);
}
