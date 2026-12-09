import { describe, it, expect, vi } from "vitest";
import { prismaMock } from "@/test/mocks";

vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

import { getLinkedPackageIds } from "./kickstarter.queries";

describe("getLinkedPackageIds", () => {
  it("only returns links for a kickstarter owned by the user", async () => {
    prismaMock.kickstarterPackage.findMany.mockResolvedValue([{ packageId: "p1" }]);
    expect(await getLinkedPackageIds("ks-1", "user-1")).toEqual(["p1"]);
    expect(prismaMock.kickstarterPackage.findMany).toHaveBeenCalledWith({
      where: { kickstarterId: "ks-1", kickstarter: { userId: "user-1" } },
      select: { packageId: true },
    });
  });
});
