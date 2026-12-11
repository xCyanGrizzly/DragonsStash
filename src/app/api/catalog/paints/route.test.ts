import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { signedIn, signedOut } from "@/test/mocks";
import paintsData from "@/data/catalog/paints.json";

const { searchCataloguePaints } = vi.hoisted(() => ({ searchCataloguePaints: vi.fn() }));
vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/data/catalogue.queries", () => ({ searchCataloguePaints }));

import { GET } from "./route";

const legacy = paintsData as { brand: string }[];
const req = (qs: string) => new NextRequest(`http://localhost/api/catalog/paints${qs}`);

beforeEach(() => vi.clearAllMocks());

describe("GET /api/catalog/paints", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect((await GET(req(""))).status).toBe(401);
  });

  it("caps legacy-only results at 200 and reports the real total", async () => {
    signedIn("user-1");
    searchCataloguePaints.mockResolvedValue(null);
    const body = await (await GET(req(""))).json();
    expect(body.items).toHaveLength(200);
    expect(body.total).toBe(legacy.length);
  });

  it("adds uncovered legacy matches to the catalogue total without exceeding 200 rows", async () => {
    signedIn("user-1");
    searchCataloguePaints.mockResolvedValue({
      items: [], total: 0,
      brands: [{ id: "b1", name: "Vallejo", type: "paint", itemCount: 1 }],
    });
    const reaper = legacy.filter((p) => p.brand.toLowerCase() === "reaper").length;
    const body = await (await GET(req("?brand=Reaper"))).json();
    expect(body.total).toBe(reaper);
    expect(body.items.length).toBe(Math.min(200, reaper));
  });
});
