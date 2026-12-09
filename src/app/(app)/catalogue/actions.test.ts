import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { triggerCatalogueSync } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("triggerCatalogueSync", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await triggerCatalogueSync({ dryRun: false })).toEqual({ success: false, error: "Unauthorized" });
  });

  it("requires ADMIN", async () => {
    signedIn("user-1", "USER");
    expect(await triggerCatalogueSync({ dryRun: false })).toEqual({ success: false, error: "Admin access required" });
    expect(prismaMock.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("notifies the worker with a fixed payload", async () => {
    signedIn("admin-1", "ADMIN");
    const res = await triggerCatalogueSync({ dryRun: true });
    expect(res).toEqual({ success: true, data: undefined });
    expect(prismaMock.$executeRawUnsafe).toHaveBeenCalledWith(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey: "paintdex", dryRun: true }),
    );
  });
});
