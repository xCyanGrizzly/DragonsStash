import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { dismissColourSuggestion, resetGapDismissals } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("dismissColourSuggestion", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await dismissColourSuggestion("gap:blue:light:OPAQUE")).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.colourSuggestionDismissal.upsert).not.toHaveBeenCalled();
  });

  it("rejects a malformed key without touching the database", async () => {
    signedIn("user-1");
    expect(await dismissColourSuggestion("gap:blue; DROP TABLE")).toEqual({ success: false, error: "Invalid key" });
    expect(prismaMock.colourSuggestionDismissal.upsert).not.toHaveBeenCalled();
  });

  it("stores the dismissal for the session user", async () => {
    signedIn("user-1");
    prismaMock.colourSuggestionDismissal.upsert.mockResolvedValue({});
    const key = "suggest:gap-blue-light-OPAQUE:v1";
    expect(await dismissColourSuggestion(key)).toEqual({ success: true, data: undefined });
    expect(prismaMock.colourSuggestionDismissal.upsert).toHaveBeenCalledWith({
      where: { userId_key: { userId: "user-1", key } },
      create: { userId: "user-1", key },
      update: {},
    });
  });
});

describe("resetGapDismissals", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await resetGapDismissals()).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).not.toHaveBeenCalled();
  });

  it("only deletes the session user's dismissals", async () => {
    signedIn("user-1");
    prismaMock.colourSuggestionDismissal.deleteMany.mockResolvedValue({ count: 3 });
    expect(await resetGapDismissals()).toEqual({ success: true, data: undefined });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", OR: [{ key: { startsWith: "gap:" } }, { key: { startsWith: "suggest:gap-" } }] },
    });
  });
});
