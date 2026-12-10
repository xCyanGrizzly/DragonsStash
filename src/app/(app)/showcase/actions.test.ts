import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";
import { hashShareToken } from "@/lib/security/share-token";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { setShowcaseEnabled, createShareLink, revokeShareLink } from "./actions";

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

describe("share link", () => {
  it("returns the token once and stores only its hash", async () => {
    signedIn("user-1");
    const res = await createShareLink();
    expect(res.success).toBe(true);
    const path = (res as { data: { path: string } }).data.path;
    const token = path.replace("/share/", "");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const args = prismaMock.showcase.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ userId: "user-1" });
    expect(args.update.shareTokenHash).toBe(hashShareToken(token));
    expect(args.create.shareTokenHash).toBe(hashShareToken(token));
    expect(JSON.stringify(args)).not.toContain(token);
  });

  it("rotates: a second link has a different token (the old hash is overwritten)", async () => {
    signedIn("user-1");
    const a = await createShareLink();
    const b = await createShareLink();
    expect((a as { data: { path: string } }).data.path).not.toBe((b as { data: { path: string } }).data.path);
  });

  it("revoke clears the hash for the session user", async () => {
    signedIn("user-1");
    prismaMock.showcase.updateMany.mockResolvedValue({ count: 1 });
    expect(await revokeShareLink()).toEqual({ success: true, data: undefined });
    expect(prismaMock.showcase.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1" }, data: { shareTokenHash: null, shareCreatedAt: null },
    });
  });
});
