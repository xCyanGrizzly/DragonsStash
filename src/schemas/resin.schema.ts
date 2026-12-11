import { z } from "zod/v4";
import { RESIN_TYPES } from "@/lib/constants";

/** Optional calendar date from an `<input type="date">`: "YYYY-MM-DD" or empty. */
const optionalDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date").optional().or(z.literal(""));

export const RESIN_UNITS = ["ML", "G"] as const;

export const resinSchema = z.object({
  name: z.string().min(1, "Name is required").max(128),
  brand: z.string().min(1, "Brand is required").max(64),
  resinType: z.enum(RESIN_TYPES),
  color: z.string().min(1, "Color name is required").max(64),
  colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Invalid hex color"),
  unit: z.enum(RESIN_UNITS).default("ML"),
  bottleSize: z.coerce.number().positive("Bottle size must be positive"),
  usedML: z.coerce.number().min(0).default(0),
  openedAt: optionalDay,
  expiresAt: optionalDay,
  batch: z.string().max(64).optional(),
  vendorId: z.string().optional().or(z.literal("")),
  locationId: z.string().optional().or(z.literal("")),
  purchaseDate: z.string().optional().or(z.literal("")),
  cost: z.coerce.number().min(0).optional(),
  notes: z.string().max(1024).optional(),
});

export type ResinInput = z.output<typeof resinSchema>;
