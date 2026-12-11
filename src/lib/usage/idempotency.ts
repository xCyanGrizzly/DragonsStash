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
