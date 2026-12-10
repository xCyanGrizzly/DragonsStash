export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const HEADERS = { "User-Agent": "DragonsStash-catalogue-sync", Accept: "application/json" };

/**
 * Tracks bytes read across every call that shares this tracker, so a multi-request
 * download (e.g. one importer's whole snapshot) stays bounded in aggregate even
 * though each individual response is within its own `maxBytes`. Mutated in place.
 */
export interface ByteBudget {
  /** Bytes already consumed by earlier calls sharing this tracker. */
  used: number;
  /** Aggregate cap across every call sharing this tracker. */
  max: number;
  /** Prefixes the over-budget error, e.g. "Paintdex". */
  label: string;
}

export interface BoundedGet {
  maxBytes: number;
  timeoutMs: number;
  /** Optional aggregate cap spanning multiple calls. */
  budget?: ByteBudget;
}

/**
 * GET one JSON document from an untrusted public source: no redirects, a hard
 * timeout covering headers and body, and a byte cap enforced while streaming
 * (the declared length is only an early hint). An optional `budget` also bounds
 * the running total across every call that shares it. Errors name the URL but
 * never echo the response body.
 */
export async function getBoundedJson(fetchImpl: FetchLike, url: string, opts: BoundedGet): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(opts.timeoutMs), redirect: "error" });
  } catch (err) {
    throw new Error(`${url} → ${err instanceof Error ? err.message : "request failed"}`, { cause: err });
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`${url} → HTTP ${res.status}`);
  }
  const tooLarge = `${url} → response larger than ${opts.maxBytes} bytes`;
  const budgetMsg = opts.budget ? `${opts.budget.label}: snapshot larger than ${opts.budget.max} bytes` : null;
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > opts.maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new Error(tooLarge);
  }

  const chunks: Uint8Array[] = [];
  if (res.body) {
    const reader = res.body.getReader();
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > opts.maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(tooLarge);
        }
        if (opts.budget && opts.budget.used + total > opts.budget.max) {
          await reader.cancel().catch(() => {});
          throw new Error(budgetMsg!);
        }
        chunks.push(value);
      }
      if (opts.budget) opts.budget.used += total;
    } catch (err) {
      if (err instanceof Error && (err.message === tooLarge || err.message === budgetMsg)) throw err;
      throw new Error(`${url} → ${err instanceof Error ? err.message : "read failed"}`, { cause: err });
    }
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error(`${url} → invalid JSON`);
  }
}
