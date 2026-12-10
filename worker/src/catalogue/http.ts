import type { FetchLike } from "./paintdex/fetch.js";

export type { FetchLike };

export interface BoundedGet {
  maxBytes: number;
  timeoutMs: number;
}

const HEADERS = { "User-Agent": "DragonsStash-catalogue-sync", Accept: "application/json" };

/**
 * GET one JSON document from an untrusted public source: no redirects, a hard
 * timeout covering headers and body, and a byte cap enforced while streaming
 * (the declared length is only an early hint). Errors name the URL but never
 * echo the response body.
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
        chunks.push(value);
      }
    } catch (err) {
      if (err instanceof Error && err.message === tooLarge) throw err;
      throw new Error(`${url} → ${err instanceof Error ? err.message : "read failed"}`, { cause: err });
    }
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error(`${url} → invalid JSON`);
  }
}
