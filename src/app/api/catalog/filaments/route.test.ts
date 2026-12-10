import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { signedIn, signedOut } from "@/test/mocks";

const { searchCatalogueFilaments } = vi.hoisted(() => ({ searchCatalogueFilaments: vi.fn() }));
vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/data/catalogue.queries", () => ({ searchCatalogueFilaments }));

import { GET } from "./route";

const req = (qs: string) => new NextRequest(`http://localhost/api/catalog/filaments${qs}`);

beforeEach(() => vi.clearAllMocks());

describe("GET /api/catalog/filaments", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect((await GET(req(""))).status).toBe(401);
    expect(searchCatalogueFilaments).not.toHaveBeenCalled();
  });

  it("reads the Postgres catalogue with bounded parameters and never calls out to a shop", async () => {
    signedIn("user-1");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    searchCatalogueFilaments.mockResolvedValue({ items: [], brands: [], total: 4321 });
    const res = await GET(req(`?brand=${"b".repeat(300)}&search=${"s".repeat(300)}`));
    expect(await res.json()).toEqual({ items: [], brands: [], total: 4321 });
    expect(searchCatalogueFilaments).toHaveBeenCalledWith("user-1", { brand: "b".repeat(128), search: "s".repeat(100), limit: 200 });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
