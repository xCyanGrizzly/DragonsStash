import { getBoundedJson, type ByteBudget, type FetchLike } from "../http.js";
import { parsePaintdexFile, parsePaintdexRanges, type PaintdexPaint, type PaintdexRange, type ParseError } from "./schema.js";

export type { FetchLike };

const REPO = "s10-steve/paintdex";
const API = `https://api.github.com/repos/${REPO}`;
const RAW = `https://raw.githubusercontent.com/${REPO}`;
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 64;
const FILE_RE = /^[a-z0-9-]+\.json$/;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_ITEMS_PER_FILE = 20_000;
const MAX_RECORDS = 50_000;
const MAX_ERRORS = 1_000;
const MAX_ERROR_RATIO = 0.1;

export interface PaintdexSnapshot {
  ref: string;
  paints: PaintdexPaint[];
  ranges: PaintdexRange[];
  errors: ParseError[];
}

function getJson(fetchImpl: FetchLike, url: string, budget: ByteBudget): Promise<unknown> {
  return getBoundedJson(fetchImpl, url, { maxBytes: MAX_BYTES, timeoutMs: TIMEOUT_MS, budget });
}

/**
 * Download one consistent Paintdex snapshot: resolve `main` to a commit and
 * read every file at that commit. Any HTTP failure aborts the whole snapshot,
 * so a partial download can never look like paints disappearing upstream.
 */
export async function fetchPaintdexSnapshot(fetchImpl: FetchLike = fetch): Promise<PaintdexSnapshot> {
  const budget: ByteBudget = { used: 0, max: MAX_TOTAL_BYTES, label: "Paintdex" };
  const refResponse = (await getJson(fetchImpl, `${API}/git/ref/heads/main`, budget)) as { object?: { sha?: unknown } } | null;
  const sha = refResponse?.object?.sha;
  if (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error("Paintdex: unexpected commit response");
  }
  const ref = sha;

  const listing = await getJson(fetchImpl, `${API}/contents/data/paints?ref=${ref}`, budget);
  if (!Array.isArray(listing)) throw new Error("Paintdex: unexpected directory listing");
  const files: string[] = [];
  for (const f of listing) {
    if (typeof (f as { name?: unknown })?.name !== "string" || (f as { type?: unknown }).type !== "file") continue;
    const name = (f as { name: string }).name;
    if (!name.endsWith(".json")) continue;
    if (!FILE_RE.test(name)) {
      throw new Error(`Paintdex: unexpected paint file name ${JSON.stringify(name.slice(0, 64))}`);
    }
    files.push(name);
  }
  if (files.length === 0) throw new Error("Paintdex: no paint files listed");
  if (files.length > MAX_FILES) throw new Error(`Paintdex: ${files.length} paint files listed; limit is ${MAX_FILES}`);

  const paints: PaintdexPaint[] = [];
  const errors: ParseError[] = [];
  for (const file of files) {
    const raw = await getJson(fetchImpl, `${RAW}/${ref}/data/paints/${file}`, budget);
    if (!Array.isArray(raw)) throw new Error(`Paintdex: ${file} is not a JSON array`);
    if (raw.length > MAX_ITEMS_PER_FILE) {
      throw new Error(`Paintdex: ${file} has ${raw.length} items; limit is ${MAX_ITEMS_PER_FILE}`);
    }
    const parsed = parsePaintdexFile(raw, file);
    paints.push(...parsed.paints);
    errors.push(...parsed.errors);
    if (paints.length + errors.length > MAX_RECORDS) {
      throw new Error(`Paintdex: more than ${MAX_RECORDS} records; refusing`);
    }
  }

  const total = paints.length + errors.length;
  if (errors.length > MAX_ERRORS || errors.length > total * MAX_ERROR_RATIO) {
    throw new Error(`Paintdex: ${errors.length} of ${total} records invalid; refusing`);
  }

  const ranges = parsePaintdexRanges(await getJson(fetchImpl, `${RAW}/${ref}/data/ranges.json`, budget));
  return { ref, paints, ranges, errors };
}
