import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import nextConfig from "../../../next.config";
import { SHARE_METADATA } from "./share-headers";

// The page module imports @/data/showcase.queries, which chains into the Prisma
// singleton. Mock it so a bare `import()` of the page has no side effects.
vi.mock("@/data/showcase.queries", () => ({ getShowcaseByToken: vi.fn() }));

describe("share route hardening", () => {
  it("sends noindex and no-referrer headers on /share/*", async () => {
    const rules = await nextConfig.headers!();
    const share = rules.find((r) => r.source === "/share/:token");
    expect(share?.headers).toEqual(expect.arrayContaining([
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ]));
  });

  it("tells crawlers not to index or follow the page", () => {
    expect(SHARE_METADATA.robots).toEqual({ index: false, follow: false, nocache: true });
    expect(SHARE_METADATA.referrer).toBe("no-referrer");
  });

  it("the share page is read-only: no server actions, forms or reserve controls", async () => {
    const src = readFileSync(fileURLToPath(new URL("../../app/share/[token]/page.tsx", import.meta.url)), "utf8");
    expect(src).not.toMatch(/use server|<form|wishlistAction|ReserveButton|\/actions"/);
    expect(src).toContain("SHARE_METADATA");
    expect(src).toContain("notFound()");

    // Render-free check that doesn't depend on source text: the module exports only
    // the page, its metadata and its dynamic flag — no server action is exported.
    const mod = await import("../../app/share/[token]/page");
    expect(Object.keys(mod).sort()).toEqual(["default", "dynamic", "metadata"]);
  });
});
