import { describe, it, expect } from "vitest";
import { fetchOfdSnapshot, OFD_INDEX_URL, OFD_DUMP_URL } from "./fetch.js";
import type { FetchLike } from "../http.js";
import { INDEX, ofdDump, size } from "./fixture.js";

function fakeFetch(routes: Record<string, unknown>, seen: RequestInit[] = []): FetchLike {
  return async (url, init) => {
    if (init) seen.push(init);
    const body = routes[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    if (typeof body === "string") return new Response(body, { status: 200 });
    return new Response(JSON.stringify(body), { status: 200 });
  };
}

const uuidN = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

describe("fetchOfdSnapshot", () => {
  it("returns validated spools pinned to the index commit, without following redirects", async () => {
    const seen: RequestInit[] = [];
    const snap = await fetchOfdSnapshot(fakeFetch({ [OFD_INDEX_URL]: INDEX, [OFD_DUMP_URL]: ofdDump() }, seen));
    expect(snap).toMatchObject({ ref: INDEX.commit, version: "2026.12.09", errors: [] });
    expect(snap.spools).toHaveLength(1);
    expect(seen).toHaveLength(2);
    for (const init of seen) {
      expect(init.redirect).toBe("error");
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("fails when the dump version differs from the index (dump changed between the two requests)", async () => {
    const routes = { [OFD_INDEX_URL]: { ...INDEX, version: "2026.12.10" }, [OFD_DUMP_URL]: ofdDump() };
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow(/does not match/);
  });

  it("rejects an index without a 40-character commit", async () => {
    const routes = { [OFD_INDEX_URL]: { ...INDEX, commit: "main" }, [OFD_DUMP_URL]: ofdDump() };
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow(/no valid commit/);
  });

  it("rejects an oversized index without parsing it", async () => {
    const routes = { [OFD_INDEX_URL]: "x".repeat(1024 * 1024 + 1) };
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow(/larger than 1048576 bytes/);
  });

  it("fails when more than 10% of spools are invalid", async () => {
    const sizes = [size(), size({ uuid: uuidN(1), filament_weight: -1 })];
    const routes = { [OFD_INDEX_URL]: INDEX, [OFD_DUMP_URL]: ofdDump({ sizes }) };
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow("OFD: 1 of 2 spools invalid; refusing");
  });

  it("fails when more than 2000 spools are invalid even under the 10% ratio", async () => {
    const sizes = [
      ...Array.from({ length: 30_000 }, (_, i) => size({ uuid: uuidN(i) })),
      ...Array.from({ length: 2_001 }, (_, i) => size({ uuid: uuidN(100_000 + i), diameter: 0 })),
    ];
    const routes = { [OFD_INDEX_URL]: INDEX, [OFD_DUMP_URL]: ofdDump({ sizes }) };
    // 2001 / 32001 = 6.3 % — only the absolute limit can trip.
    await expect(fetchOfdSnapshot(fakeFetch(routes))).rejects.toThrow("OFD: 2001 of 32001 spools invalid; refusing");
  });
});
