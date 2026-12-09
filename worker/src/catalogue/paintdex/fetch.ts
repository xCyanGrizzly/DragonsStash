import { parsePaintdexFile, parsePaintdexRanges, type PaintdexPaint, type PaintdexRange, type ParseError } from "./schema.js";

const REPO = "s10-steve/paintdex";
const API = `https://api.github.com/repos/${REPO}`;
const RAW = `https://raw.githubusercontent.com/${REPO}`;
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 64;
const FILE_RE = /^[a-z0-9-]+\.json$/;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface PaintdexSnapshot {
  ref: string;
  paints: PaintdexPaint[];
  ranges: PaintdexRange[];
  errors: ParseError[];
}

async function readBounded(res: Response, url: string): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BYTES) {
    throw new Error(`${url} → response larger than ${MAX_BYTES} bytes`);
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error(`${url} → response larger than ${MAX_BYTES} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function getJson(fetchImpl: FetchLike, url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { "User-Agent": "DragonsStash-catalogue-sync", Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${url} → ${msg}`, { cause: err });
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`${url} → HTTP ${res.status}`);
  }
  const text = await readBounded(res, url);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${url} → invalid JSON`);
  }
}

/**
 * Download one consistent Paintdex snapshot: resolve `main` to a commit and
 * read every file at that commit. Any HTTP failure aborts the whole snapshot,
 * so a partial download can never look like paints disappearing upstream.
 */
export async function fetchPaintdexSnapshot(fetchImpl: FetchLike = fetch): Promise<PaintdexSnapshot> {
  const refResponse = (await getJson(fetchImpl, `${API}/git/ref/heads/main`)) as { object?: { sha?: unknown } } | null;
  const sha = refResponse?.object?.sha;
  if (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error("Paintdex: unexpected commit response");
  }
  const ref = sha;

  const listing = await getJson(fetchImpl, `${API}/contents/data/paints?ref=${ref}`);
  if (!Array.isArray(listing)) throw new Error("Paintdex: unexpected directory listing");
  const files = listing
    .filter((f): f is { name: string; type: string } => typeof f?.name === "string" && f.type === "file")
    .map((f) => f.name)
    .filter((name) => FILE_RE.test(name));
  if (files.length === 0) throw new Error("Paintdex: no paint files listed");
  if (files.length > MAX_FILES) throw new Error(`Paintdex: ${files.length} paint files listed; limit is ${MAX_FILES}`);

  const paints: PaintdexPaint[] = [];
  const errors: ParseError[] = [];
  for (const file of files) {
    const parsed = parsePaintdexFile(await getJson(fetchImpl, `${RAW}/${ref}/data/paints/${file}`), file);
    paints.push(...parsed.paints);
    errors.push(...parsed.errors);
  }

  const ranges = parsePaintdexRanges(await getJson(fetchImpl, `${RAW}/${ref}/data/ranges.json`));
  return { ref, paints, ranges, errors };
}
