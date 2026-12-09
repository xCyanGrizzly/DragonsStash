import type { PAINT_FINISHES } from "@/lib/constants";

type Finish = (typeof PAINT_FINISHES)[number];

const BY_TYPE: Record<string, Finish> = {
  opaque: "Matte",
  contrast: "Contrast",
  wash: "Wash",
  ink: "Ink",
  primer: "Primer",
  varnish: "Varnish",
  glaze: "Other",
  medium: "Other",
  technical: "Other",
};

/** Map a catalogue paint type onto the app's finish list. */
export function paintTypeToFinish(type: string | null, metallic: boolean): Finish {
  if (metallic) return "Metallic";
  return (type && BY_TYPE[type]) || "Matte";
}
