import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time string comparison. Hashing first equalises lengths. */
export function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}
