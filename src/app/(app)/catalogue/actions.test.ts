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
    expect(await triggerCatalogueSync({ sourceKey: "paintdex", dryRun: false })).toEqual({ success: false, error: "Unauthorized" });
  });

  it("requires ADMIN", async () => {
    signedIn("user-1", "USER");
    expect(await triggerCatalogueSync({ sourceKey: "ofd", dryRun: false })).toEqual({ success: false, error: "Admin access required" });
    expect(prismaMock.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("notifies the worker with a fixed payload", async () => {
    signedIn("admin-1", "ADMIN");
    const res = await triggerCatalogueSync({ sourceKey: "paintdex", dryRun: true });
    expect(res).toEqual({ success: true, data: undefined });
    expect(prismaMock.$executeRawUnsafe).toHaveBeenCalledWith(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey: "paintdex", dryRun: true }),
    );
  });

  it("can request an Open Filament Database sync", async () => {
    signedIn("admin-1", "ADMIN");
    await triggerCatalogueSync({ sourceKey: "ofd", dryRun: false });
    expect(prismaMock.$executeRawUnsafe).toHaveBeenCalledWith(
      "SELECT pg_notify('catalogue_sync', $1)",
      JSON.stringify({ sourceKey: "ofd", dryRun: false }),
    );
  });

  it("rejects an unknown source key without notifying", async () => {
    signedIn("admin-1", "ADMIN");
    const forged = { sourceKey: "ofd', 'x", dryRun: false } as unknown as Parameters<typeof triggerCatalogueSync>[0];
    expect(await triggerCatalogueSync(forged)).toEqual({ success: false, error: "Unknown catalogue source" });
    expect(prismaMock.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});
