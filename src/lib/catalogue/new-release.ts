export const NEW_RELEASE_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A catalogue record counts as a new release when it was first seen after the
 * source's first successful real import finished (`baseline`) and not longer
 * than `windowDays` ago. Without a baseline nothing is new.
 */
export function isNewRelease(firstSeenAt: Date, baseline: Date | null, now: Date, windowDays = NEW_RELEASE_WINDOW_DAYS): boolean {
  if (!baseline) return false;
  if (firstSeenAt.getTime() <= baseline.getTime()) return false;
  const age = now.getTime() - firstSeenAt.getTime();
  return age >= 0 && age <= windowDays * DAY_MS;
}
