import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import * as actions from "./actions";
import { setShowcaseEnabled } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("setShowcaseEnabled", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await setShowcaseEnabled(true)).toEqual({ success: false, error: "Unauthorized" });
  });

  it("rejects a non-boolean", async () => {
    signedIn("user-1");
    expect(await setShowcaseEnabled("yes" as unknown as boolean)).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.showcase.upsert).not.toHaveBeenCalled();
  });

  it("upserts the session user's showcase only", async () => {
    signedIn("user-1");
    expect(await setShowcaseEnabled(true)).toEqual({ success: true, data: undefined });
    expect(prismaMock.showcase.upsert).toHaveBeenCalledWith({
      where: { userId: "user-1" }, create: { userId: "user-1", enabled: true }, update: { enabled: true },
    });
  });
});

describe("share links are gone", () => {
  it("exports no share-link actions", () => {
    expect(Object.keys(actions).sort()).toEqual(["setShowcaseEnabled"]);
  });
});
