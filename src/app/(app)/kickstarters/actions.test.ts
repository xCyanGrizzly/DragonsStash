import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createKickstarter, updateKickstarter } from "./actions";

const valid = {
  name: "Dragon Bundle",
  link: "https://www.kickstarter.com/projects/x/y",
  filesUrl: "",
  deliveryStatus: "NOT_DELIVERED",
  paymentStatus: "PAID",
  hostId: "",
  notes: "",
};

beforeEach(() => vi.clearAllMocks());

describe("createKickstarter", () => {
  it("rejects when signed out", async () => {
    signedOut();
    expect(await createKickstarter(valid)).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.kickstarter.create).not.toHaveBeenCalled();
  });

  it("rejects invalid input", async () => {
    signedIn();
    const res = await createKickstarter({ ...valid, name: "" });
    expect(res.success).toBe(false);
  });

  it("creates the kickstarter for the signed-in user", async () => {
    signedIn("user-1");
    prismaMock.kickstarter.create.mockResolvedValue({ id: "ks-1" });
    const res = await createKickstarter(valid);
    expect(res).toEqual({ success: true, data: { id: "ks-1" } });
    expect(prismaMock.kickstarter.create.mock.calls[0][0].data.userId).toBe("user-1");
  });
});

describe("updateKickstarter", () => {
  it("refuses to update another user's kickstarter", async () => {
    signedIn("user-1");
    prismaMock.kickstarter.findFirst.mockResolvedValue(null);
    const res = await updateKickstarter("ks-other", valid);
    expect(res).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.kickstarter.findFirst).toHaveBeenCalledWith({
      where: { id: "ks-other", userId: "user-1" },
    });
    expect(prismaMock.kickstarter.update).not.toHaveBeenCalled();
  });
});
