export type CatalogueSyncRequest = { sourceKey: "paintdex"; dryRun: boolean };

export function parseCatalogueSyncPayload(
  payload: string,
): { ok: true; request: CatalogueSyncRequest } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return { ok: false, error: "payload is not JSON" };
  }
  const r = raw as { sourceKey?: unknown; dryRun?: unknown };
  if (r?.sourceKey !== "paintdex") {
    return { ok: false, error: `unknown source ${typeof r?.sourceKey === "string" ? r.sourceKey.slice(0, 32) : typeof r?.sourceKey}` };
  }
  return { ok: true, request: { sourceKey: "paintdex", dryRun: r.dryRun === true } };
}
