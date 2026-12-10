import { z } from "zod/v4";

export const WISHLIST_KINDS = ["PAINT", "FILAMENT", "RESIN", "SUPPLY"] as const;
export const WISHLIST_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;

/** Stored as text and never fetched; http(s) only so it is safe to render as a link. */
const httpUrl = z.url({ protocol: /^https?$/, error: "Must be an http(s) link" }).max(2048);

export const wishlistItemSchema = z.object({
  kind: z.enum(WISHLIST_KINDS).optional().or(z.literal("")),
  name: z.string().trim().min(1, "Name is required").max(160),
  brand: z.string().trim().max(128).optional(),
  url: httpUrl.optional().or(z.literal("")),
  quantity: z.coerce.number().int().min(1).max(999).default(1),
  priority: z.enum(WISHLIST_PRIORITIES).default("MEDIUM"),
  note: z.string().max(1024).optional(),
});

export type WishlistItemInput = z.output<typeof wishlistItemSchema>;
