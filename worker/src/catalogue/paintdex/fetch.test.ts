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

  it("rejects an aggregate snapshot larger than the total byte budget", async () => {
    // 7 brand files, each one record padded to just under the per-response 5 MB cap;
    // individually fine, but their sum crosses the 32 MB aggregate cap.
    const junk = "x".repeat(4_900_000);
    const names = Array.from({ length: 7 }, (_, i) => `brand-${i}.json`);
    const routes: Record<string, unknown> = {
      ...base,
      [`https://api.github.com/repos/s10-steve/paintdex/contents/data/paints?ref=${SHA}`]: names.map((name) => ({ name, type: "file" })),
    };
    for (const name of names) {
      routes[`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/${name}`] = [{ ...paint, junk }];
    }
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/Paintdex: snapshot larger than 33554432 bytes/);
  });

  it("fails a whole run when a brand file is not a JSON array", async () => {
    const routes = { ...base, [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: { nope: true } };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/army-painter\.json is not a JSON array/);
  });

  it("rejects a brand file with more items than the per-file limit", async () => {
    const many = Array.from({ length: 20_001 }, (_, i) => ({ ...paint, id: `army-painter-${i}` }));
    const routes = { ...base, [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: many };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/army-painter\.json has 20001 items; limit is 20000/);
  });

  it("refuses a snapshot whose running record total exceeds MAX_RECORDS", async () => {
    const perFile = Array.from({ length: 20_000 }, (_, i) => ({ ...paint, id: `army-painter-${i}` }));
    const names = ["brand-a.json", "brand-b.json", "brand-c.json"];
    const routes: Record<string, unknown> = {
      ...base,
      [`https://api.github.com/repos/s10-steve/paintdex/contents/data/paints?ref=${SHA}`]: names.map((name) => ({ name, type: "file" })),
    };
    for (const name of names) {
      routes[`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/${name}`] = perFile;
    }
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/Paintdex: more than 50000 records; refusing/);
  });

  it("refuses a snapshot whose error ratio is too high", async () => {
    const bad = Array.from({ length: 20 }, (_, i) => ({ ...paint, id: `army-painter-${i}`, hex: "red" }));
    const routes = { ...base, [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: bad };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/Paintdex: 20 of 20 records invalid; refusing/);
  });

  it("rejects a listed .json file name that fails the file-name pattern instead of dropping it", async () => {
    const routes = {
      ...base,
      [`https://api.github.com/repos/s10-steve/paintdex/contents/data/paints?ref=${SHA}`]: [
        { name: "army-painter.json", type: "file" },
        { name: "Bad Name!.json", type: "file" },
      ],
    };
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/unexpected paint file name/);
  });

  it("refuses more than MAX_ERRORS invalid records even when the error ratio is under 10%", async () => {
    const good = Array.from({ length: 9_500 }, (_, i) => ({ ...paint, id: `army-painter-ok-${i}` }));
    const bad = Array.from({ length: 1_001 }, (_, i) => ({ ...paint, id: `army-painter-bad-${i}`, hex: "red" }));
    const routes = { ...base, [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: [...good, ...bad] };
    // 1001 / 10501 = 9.5 % — only the absolute limit can trip.
    await expect(fetchPaintdexSnapshot(fakeFetch(routes))).rejects.toThrow(/Paintdex: 1001 of 10501 records invalid; refusing/);
  });

  it("accepts exactly MAX_ERRORS invalid records when the ratio is under 10%", async () => {
    const good = Array.from({ length: 9_500 }, (_, i) => ({ ...paint, id: `army-painter-ok-${i}` }));
    const bad = Array.from({ length: 1_000 }, (_, i) => ({ ...paint, id: `army-painter-bad-${i}`, hex: "red" }));
    const routes = { ...base, [`https://raw.githubusercontent.com/s10-steve/paintdex/${SHA}/data/paints/army-painter.json`]: [...good, ...bad] };
    const snap = await fetchPaintdexSnapshot(fakeFetch(routes));
    expect(snap.paints).toHaveLength(9_500);
    expect(snap.errors).toHaveLength(1_000);
  });
});
