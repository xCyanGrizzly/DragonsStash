/** Column width of UsageLog.itemName. */
const ITEM_NAME_MAX = 128;

/** Prisma unique-constraint violation. On UsageLog the only unique besides the id is (userId, idempotencyKey). */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

/** The item's name at logging time, cut to the column width; null when there is none. */
export function snapshotItemName(name: unknown): string | null {
  if (typeof name !== "string" || name.trim() === "") return null;
  return name.slice(0, ITEM_NAME_MAX);
}

/** One key per batch entry, derived from the dialog's key: "<uuid>:<index>" (≤ 39 chars for ≤ 100 entries). */
export function batchEntryKey(key: string | undefined, index: number): string | null {
  return key ? `${key}:${index}` : null;
}

/**
 * A fresh idempotency key for one dialog open. `crypto.randomUUID` only exists in secure
 * contexts (HTTPS or localhost), and this self-hosted app is routinely opened over plain
 * `http://<LAN-IP>:3000`. When it is unavailable, build an RFC 4122 v4 UUID from
 * `crypto.getRandomValues`, which works in every context.
 */
export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = c.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
