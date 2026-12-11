import { z } from "zod/v4";
import { MATCH_BAND_NAMES, type MatchBand } from "@/lib/colour/classify";
import { GAP_CLASSES, type GapClass } from "./colour-gaps.schema";

export const MAX_GOALS = 50;
export const MAX_TARGETS = 5;
export const MAX_PREFERRED_BRANDS = 20;
export const GOAL_TOLERANCES = MATCH_BAND_NAMES;
/** NONE (varnish, medium) never matches, so it is not offered. */
export const GOAL_CLASSES = GAP_CLASSES;
export type GoalClass = GapClass;

export const colourGoalTargetSchema = z.object({
  label: z.string().trim().min(1, "Label is required").max(40),
  hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Use a colour like #3A5FCD"),
  tolerance: z.enum(GOAL_TOLERANCES),
  specialtyClass: z.enum(GOAL_CLASSES),
});

export const colourGoalSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  note: z.string().trim().max(500),
  preferredBrandIds: z.array(z.string().min(1).max(64)).max(MAX_PREFERRED_BRANDS),
  targets: z
    .array(colourGoalTargetSchema)
    .min(1, "Add at least one target")
    .max(MAX_TARGETS, `At most ${MAX_TARGETS} targets`),
});

export type ColourGoalInput = z.infer<typeof colourGoalSchema>;
export type ColourGoalTargetInput = z.infer<typeof colourGoalTargetSchema>;

export function parseTolerance(v: string): MatchBand {
  const r = z.enum(GOAL_TOLERANCES).safeParse(v);
  return r.success ? r.data : "near";
}

export function parseGoalClass(v: string): GoalClass {
  const r = z.enum(GOAL_CLASSES).safeParse(v);
  return r.success ? r.data : "OPAQUE";
}
