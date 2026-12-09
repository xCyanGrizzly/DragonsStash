import { vi } from "vitest";

/** Session returned by the mocked `auth()`. */
export const authMock = vi.fn();

export function signedIn(userId = "user-1", role: "ADMIN" | "USER" = "USER") {
  authMock.mockResolvedValue({ user: { id: userId, role } });
}

export function signedOut() {
  authMock.mockResolvedValue(null);
}

/** Model delegate with the Prisma methods our actions and queries call. */
function delegate() {
  return {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    createMany: vi.fn(),
    groupBy: vi.fn(),
  };
}

export const prismaMock = {
  kickstarter: delegate(),
  kickstarterPackage: delegate(),
  paint: delegate(),
  productVariant: delegate(),
  catalogueProduct: delegate(),
  catalogueBrand: delegate(),
  catalogueSource: delegate(),
  catalogueSyncRun: delegate(),
  user: delegate(),
  $transaction: vi.fn(async (fn: unknown) =>
    typeof fn === "function" ? (fn as (tx: unknown) => unknown)(prismaMock) : Promise.all(fn as unknown[]),
  ),
  $executeRawUnsafe: vi.fn(),
};
