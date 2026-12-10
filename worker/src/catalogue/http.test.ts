import { describe, it, expect } from "vitest";
import { getBoundedJson, type FetchLike } from "./http.js";

const URL_ = "https://example.test/data.json";
const opts = { maxBytes: 16, timeoutMs: 1_000 };

describe("getBoundedJson", () => {
  it("sends no-redirect, a timeout and identifying headers, and parses JSON", async () => {
    let init: RequestInit | undefined;
    const f: FetchLike = async (_url, i) => {
      init = i;
      return new Response('{"a":1}', { status: 200 });
    };
    await expect(getBoundedJson(f, URL_, opts)).resolves.toEqual({ a: 1 });
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get("user-agent")).toBe("DragonsStash-catalogue-sync");
  });

  it("stops reading once the body passes maxBytes", async () => {
    const f: FetchLike = async () => new Response("x".repeat(17), { status: 200 });
    await expect(getBoundedJson(f, URL_, opts)).rejects.toThrow(`${URL_} → response larger than 16 bytes`);
  });

  it("reports HTTP errors with the url", async () => {
    const f: FetchLike = async () => new Response("down", { status: 503 });
    await expect(getBoundedJson(f, URL_, opts)).rejects.toThrow(`${URL_} → HTTP 503`);
  });

  it("reports invalid JSON with the url", async () => {
    const f: FetchLike = async () => new Response("{nope", { status: 200 });
    await expect(getBoundedJson(f, URL_, opts)).rejects.toThrow(`${URL_} → invalid JSON`);
  });

  it("wraps network failures with the url", async () => {
    const f: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(getBoundedJson(f, URL_, opts)).rejects.toThrow(`${URL_} → fetch failed`);
  });
});
