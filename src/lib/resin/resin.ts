export type ResinUnit = "ML" | "G";
export type ResinExpiry = "expired" | "soon" | null;

export const EXPIRY_SOON_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Display label for a resin's unit. A missing unit is ML (the column default). No conversion. */
export function resinUnitLabel(unit: ResinUnit | null | undefined): "ml" | "g" {
  return unit === "G" ? "g" : "ml";
}

/**
 * Expiry badge state. Dates are stored as the start of the day (UTC), and the expiry day itself still
 * counts as usable: "expired" only once that whole day has passed.
 */
export function resinExpiryStatus(expiresAt: Date | string | null | undefined, now: Date = new Date()): ResinExpiry {
  if (!expiresAt) return null;
  const start = new Date(expiresAt).getTime();
  if (Number.isNaN(start)) return null;
  const endOfDay = start + DAY_MS;
  if (now.getTime() >= endOfDay) return "expired";
  if (start - now.getTime() <= EXPIRY_SOON_DAYS * DAY_MS) return "soon";
  return null;
}
