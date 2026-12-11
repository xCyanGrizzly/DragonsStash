export const CATALOGUE_SOURCE_KEYS = ["paintdex", "ofd"] as const;
export type CatalogueSourceKey = (typeof CATALOGUE_SOURCE_KEYS)[number];
export type CatalogueSyncRequest = { sourceKey: CatalogueSourceKey; dryRun: boolean };

export function isCatalogueSourceKey(v: unknown): v is CatalogueSourceKey {
  return typeof v === "string" && (CATALOGUE_SOURCE_KEYS as readonly string[]).includes(v);
}

export function parseCatalogueSyncPayload(
  payload: string,
): { ok: true; request: CatalogueSyncRequest } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return { ok: false, error: "payload is not JSON" };
  }
  const r = raw as { sourceKey?: unknown; dryRun?: unknown } | null;
  const key = r?.sourceKey;
  if (!isCatalogueSourceKey(key)) {
    return { ok: false, error: `unknown source ${typeof key === "string" ? key.slice(0, 32) : typeof key}` };
  }
  return { ok: true, request: { sourceKey: key, dryRun: r?.dryRun === true } };
}
