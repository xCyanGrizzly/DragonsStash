import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { followRange, unfollowRange } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("followRange", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await followRange("r1")).toEqual({ success: false, error: "Unauthorized" });
  });

  it("refuses a range that is not a paint range or a filament line", async () => {
    signedIn("user-1");
    prismaMock.productRange.findFirst.mockResolvedValue(null);
    expect(await followRange("r-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.productRange.findFirst.mock.calls[0][0].where).toEqual({
      id: "r-other",
      kind: { in: ["PAINT", "FILAMENT"] },
    });
    expect(prismaMock.rangeFollow.upsert).not.toHaveBeenCalled();
  });

  it("rejects a malformed id without touching the database", async () => {
    signedIn("user-1");
    expect(await followRange("x".repeat(65))).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.productRange.findFirst).not.toHaveBeenCalled();
  });

  it("upserts the follow for the session user only", async () => {
    signedIn("user-1");
    prismaMock.productRange.findFirst.mockResolvedValue({ id: "r1" });
    expect(await followRange("r1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.rangeFollow.upsert).toHaveBeenCalledWith({
      where: { userId_rangeId: { userId: "user-1", rangeId: "r1" } },
      create: { userId: "user-1", rangeId: "r1" },
      update: {},
    });
  });
});

describe("unfollowRange", () => {
  it("deletes only the session user's follow", async () => {
    signedIn("user-1");
    prismaMock.rangeFollow.deleteMany.mockResolvedValue({ count: 1 });
    expect(await unfollowRange("r1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.rangeFollow.deleteMany).toHaveBeenCalledWith({ where: { userId: "user-1", rangeId: "r1" } });
  });
});
