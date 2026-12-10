import { getBoundedJson, type FetchLike } from "../http.js";
import { parseOfdDump, type OfdParseError, type OfdSpool } from "./schema.js";

export const OFD_INDEX_URL = "https://api.openfilamentdatabase.org/api/v1/index.json";
/**
 * The index advertises `../json/all.json`, which resolves to /api/json/all.json
 * and 404s (checked 2026-12-10). The dump is served from the site root.
 */
export const OFD_DUMP_URL = "https://api.openfilamentdatabase.org/json/all.json";

const INDEX_MAX_BYTES = 1024 * 1024;
/** 18.4 MB on 2026-12-10; capped well under 64 MiB to limit the 1 GB worker's in-process parse memory. */
const DUMP_MAX_BYTES = 32 * 1024 * 1024;
const INDEX_TIMEOUT_MS = 30_000;
const DUMP_TIMEOUT_MS = 120_000;
const MAX_ERRORS = 2_000;
const MAX_ERROR_RATIO = 0.1;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const VERSION_RE = /^[0-9A-Za-z.-]{1,32}$/;

export interface OfdSnapshot {
  /** Upstream git commit from the index; stored as the sync run's upstreamRef. */
  ref: string;
  version: string;
  spools: OfdSpool[];
  errors: OfdParseError[];
}

/**
 * Download one consistent OFD snapshot: read the index (version + commit), then
 * the full dump, and refuse it unless its version equals the index version.
 * Any HTTP, size or structure failure aborts the whole snapshot, so a partial
 * download can never look like spools disappearing upstream.
 */
export async function fetchOfdSnapshot(fetchImpl: FetchLike = fetch): Promise<OfdSnapshot> {
  const rawIndex = await getBoundedJson(fetchImpl, OFD_INDEX_URL, { maxBytes: INDEX_MAX_BYTES, timeoutMs: INDEX_TIMEOUT_MS });
  const index = (typeof rawIndex === "object" && rawIndex !== null ? rawIndex : {}) as { version?: unknown; commit?: unknown };
  if (typeof index.version !== "string" || !VERSION_RE.test(index.version)) throw new Error("OFD: index has no valid version");
  if (typeof index.commit !== "string" || !COMMIT_RE.test(index.commit)) throw new Error("OFD: index has no valid commit");

  const dump = parseOfdDump(
    await getBoundedJson(fetchImpl, OFD_DUMP_URL, { maxBytes: DUMP_MAX_BYTES, timeoutMs: DUMP_TIMEOUT_MS }),
  );
  if (dump.version !== index.version) {
    throw new Error(`OFD: dump version ${dump.version} does not match index version ${index.version}`);
  }

  const total = dump.spools.length + dump.errors.length;
  if (dump.errors.length > MAX_ERRORS || dump.errors.length > total * MAX_ERROR_RATIO) {
    throw new Error(`OFD: ${dump.errors.length} of ${total} spools invalid; refusing`);
  }
  return { ref: index.commit, version: index.version, spools: dump.spools, errors: dump.errors };
}
