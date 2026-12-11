import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock, signedIn, signedOut } from "@/test/mocks";

vi.mock("@/lib/auth", () => import("@/test/mocks").then((m) => ({ auth: m.authMock })));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createColourGoal, deleteColourGoal, resetGoalDismissals, updateColourGoal } from "./actions";

beforeEach(() => vi.clearAllMocks());

const input = {
  name: " Blues ",
  note: "",
  preferredBrandIds: ["b1", "bogus"],
  targets: [
    { label: "shadow", hex: "#1e4e9e", tolerance: "near", specialtyClass: "OPAQUE" },
    { label: "highlight", hex: "#9CC3F0", tolerance: "close", specialtyClass: "OPAQUE" },
  ],
};
const targetRows = [
  { label: "shadow", hex: "#1E4E9E", tolerance: "near", specialtyClass: "OPAQUE", position: 0 },
  { label: "highlight", hex: "#9CC3F0", tolerance: "close", specialtyClass: "OPAQUE", position: 1 },
];

describe("createColourGoal", () => {
  it("requires sign-in", async () => {
    signedOut();
    expect(await createColourGoal(input)).toEqual({ success: false, error: "Unauthorized" });
    expect(prismaMock.colourGoal.create).not.toHaveBeenCalled();
  });

  it("rejects invalid input", async () => {
    signedIn("user-1");
    expect(await createColourGoal({ ...input, targets: [] })).toEqual({ success: false, error: "Validation failed" });
    expect(prismaMock.colourGoal.create).not.toHaveBeenCalled();
  });

  it("refuses a 51st goal", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.count.mockResolvedValue(50);
    expect(await createColourGoal(input)).toEqual({ success: false, error: "You can have at most 50 goals" });
    expect(prismaMock.colourGoal.count).toHaveBeenCalledWith({ where: { userId: "user-1" } });
    expect(prismaMock.colourGoal.create).not.toHaveBeenCalled();
  });

  it("creates the goal for the session user with ordered targets and only real paint brands", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.count.mockResolvedValue(0);
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1" }]);
    prismaMock.colourGoal.create.mockResolvedValue({ id: "g1" });

    expect(await createColourGoal(input)).toEqual({ success: true, data: { id: "g1" } });
    expect(prismaMock.catalogueBrand.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["b1", "bogus"] }, products: { some: { kind: "PAINT" } } },
      select: { id: true },
    });
    expect(prismaMock.colourGoal.create).toHaveBeenCalledWith({
      data: { userId: "user-1", name: "Blues", note: null, preferredBrandIds: ["b1"], targets: { create: targetRows } },
      select: { id: true },
    });
  });
});

describe("updateColourGoal", () => {
  it("never touches another user's goal", async () => {
    signedIn("user-1");
    prismaMock.catalogueBrand.findMany.mockResolvedValue([]);
    prismaMock.colourGoal.updateMany.mockResolvedValue({ count: 0 });

    expect(await updateColourGoal("g-other", input)).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.colourGoal.updateMany).toHaveBeenCalledWith({
      where: { id: "g-other", userId: "user-1" },
      data: { name: "Blues", note: null, preferredBrandIds: [] },
    });
    expect(prismaMock.colourGoalTarget.findMany).not.toHaveBeenCalled();
    expect(prismaMock.colourGoalTarget.deleteMany).not.toHaveBeenCalled();
    expect(prismaMock.colourGoalTarget.createMany).not.toHaveBeenCalled();
    expect(prismaMock.colourSuggestionDismissal.deleteMany).not.toHaveBeenCalled();
  });

  it("replaces the targets and clears the old targets' dismissals in one transaction", async () => {
    signedIn("user-1");
    prismaMock.catalogueBrand.findMany.mockResolvedValue([{ id: "b1" }]);
    prismaMock.colourGoal.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.colourGoalTarget.findMany.mockResolvedValue([{ id: "t-old" }]);
    prismaMock.colourGoalTarget.deleteMany.mockResolvedValue({ count: 1 });
    prismaMock.colourGoalTarget.createMany.mockResolvedValue({ count: 2 });
    prismaMock.colourSuggestionDismissal.deleteMany.mockResolvedValue({ count: 0 });

    expect(await updateColourGoal("g1", input)).toEqual({ success: true, data: undefined });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.colourGoal.updateMany).toHaveBeenCalledWith({
      where: { id: "g1", userId: "user-1" },
      data: { name: "Blues", note: null, preferredBrandIds: ["b1"] },
    });
    expect(prismaMock.colourGoalTarget.findMany).toHaveBeenCalledWith({ where: { goalId: "g1" }, select: { id: true } });
    expect(prismaMock.colourGoalTarget.deleteMany).toHaveBeenCalledWith({ where: { goalId: "g1", goal: { userId: "user-1" } } });
    expect(prismaMock.colourGoalTarget.createMany).toHaveBeenCalledWith({
      data: targetRows.map((t) => ({ ...t, goalId: "g1" })),
    });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", OR: [{ key: { startsWith: "suggest:target-t-old:" } }] },
    });
  });
});

describe("deleteColourGoal", () => {
  it("returns Not found for another user's goal", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.findFirst.mockResolvedValue(null);
    expect(await deleteColourGoal("g-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.colourGoal.deleteMany).not.toHaveBeenCalled();
    expect(prismaMock.colourGoalTarget.deleteMany).not.toHaveBeenCalled();
    expect(prismaMock.colourSuggestionDismissal.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes the goal and its dismissals, keyed on the session user", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.findFirst.mockResolvedValue({ targets: [{ id: "t1" }, { id: "t2" }] });
    prismaMock.colourGoal.deleteMany.mockResolvedValue({ count: 1 });
    prismaMock.colourSuggestionDismissal.deleteMany.mockResolvedValue({ count: 0 });

    expect(await deleteColourGoal("g1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.colourGoal.deleteMany).toHaveBeenCalledWith({ where: { id: "g1", userId: "user-1" } });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        OR: [{ key: { startsWith: "suggest:target-t1:" } }, { key: { startsWith: "suggest:target-t2:" } }],
      },
    });
  });
});

describe("resetGoalDismissals", () => {
  it("requires sign-in and an owned goal", async () => {
    signedOut();
    expect(await resetGoalDismissals("g1")).toEqual({ success: false, error: "Unauthorized" });
    signedIn("user-1");
    prismaMock.colourGoal.findFirst.mockResolvedValue(null);
    expect(await resetGoalDismissals("g-other")).toEqual({ success: false, error: "Not found" });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes only that goal's dismissals for the session user", async () => {
    signedIn("user-1");
    prismaMock.colourGoal.findFirst.mockResolvedValue({ targets: [{ id: "t1" }] });
    prismaMock.colourSuggestionDismissal.deleteMany.mockResolvedValue({ count: 2 });
    expect(await resetGoalDismissals("g1")).toEqual({ success: true, data: undefined });
    expect(prismaMock.colourSuggestionDismissal.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", OR: [{ key: { startsWith: "suggest:target-t1:" } }] },
    });
  });
});
