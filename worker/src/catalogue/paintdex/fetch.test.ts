import { describe, it, expect } from "vitest";
import { fetchPaintdexSnapshot, type FetchLike } from "./fetch.js";

const SHA = "a".repeat(40);
const paint = { id: "army-painter-x", name: "X", brand: "Army Painter", range: "Warpaints", type: "opaque", hex: "#000000", code: null, discontinued: false };

function fakeFetch(routes: Record<string, unknown | number>): FetchLike {
  return async (url) => {
    const body = routes[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    if (typeof body === "number") return new Response("err", { status: body });
    return new Response(JSON.stringify(body), { status: 200 });
  };
}

const base = {
  "https://api.github.com/repos/s10-steve/paintdex/git/ref/heads/main": { object: { sha: SHA } },
  [`https://api.github.com/repos/s10-steve/paintdex/contents/data/paints?ref=${SHA}`]: [
    { name: "army-painter.json", type: "file" },
    { name: "README.md", type: "file" },
  ],
  [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: [paint],
  [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/ranges.json`]: {
    ranges: { "Army Painter": { Warpaints: { slug: "warpaints" } } },
  },
};

describe("fetchPaintdexSnapshot", () => {
  it("downloads every brand file at one pinned commit", async () => {
    const snap = await fetchPaintdexSnapshot(fakeFetch(base));
    expect(snap.ref).toBe(SHA);
    expect(snap.paints.map((p) => p.id)).toEqual(["army-painter-x"]);
    expect(snap.ranges).toHaveLength(1);
    expect(snap.errors).toEqual([]);
  });

  it("fails the whole snapshot when one brand file fails", async () => {
    const routes = { ...base, [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: 503 };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/HTTP 503/);
  });

  it("rejects a malformed commit sha", async () => {
    const routes = { ...base, "https://api.github.com/repos/s10-steve/paintdex/git/ref/heads/main": { object: { sha: "../../x" } } };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/unexpected commit response/);
  });

  it("fails when no brand files are listed", async () => {
    const routes = { ...base, [`https://api.github.com/repos/s10-steve/paintdex/contents/data/paints?ref=${SHA}`]: [] };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/no paint files/);
  });

  it("rejects an oversized response without parsing it", async () => {
    const big = "x".repeat(5 * 1024 * 1024 + 1);
    const f: FetchLike = async (url) =>
      url.endsWith("/git/ref/heads/main") ? new Response(big, { status: 200 }) : new Response("nf", { status: 404 });
    await expect(fetchPaintdexSnapshot(f)).rejects.toThrow(/larger than/);
  });

  it("reports invalid JSON with the url", async () => {
    const f: FetchLike = async () => new Response("{not json", { status: 200 });
    await expect(fetchPaintdexSnapshot(f)).rejects.toThrow(/invalid JSON/);
  });

  it("refuses an implausibly long file listing", async () => {
    const many = Array.from({ length: 65 }, (_, i) => ({ name: `b${i}.json`, type: "file" }));
    const routes = { ...base, [`https://api.github.com/repos/s10-steve/paintdex/contents/data/paints?ref=${SHA}`]: many };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/limit is 64/);
  });

  it("wraps a network-level fetch failure with the url", async () => {
    const f: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(fetchPaintdexSnapshot(f)).rejects.toThrow(/git\/ref\/heads\/main → fetch failed/);
  });

  it("rejects a null commit ref response", async () => {
    const routes = { ...base, "https://api.github.com/repos/s10-steve/paintdex/git/ref/heads/main": null };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/unexpected commit response/);
  });
});
