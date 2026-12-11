import { describe, it, expect, vi, beforeAll } from "vitest";

// vi.mock factories are hoisted above imports; shared spies must come from vi.hoisted.
const { nextAuthSpy } = vi.hoisted(() => ({
  // The param exists only so `.mock.calls[0][0]` below is typed as the config object, not `never`.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  nextAuthSpy: vi.fn((_config: unknown) => ({ auth: vi.fn(), handlers: {}, signIn: vi.fn(), signOut: vi.fn() })),
}));
vi.mock("next-auth", () => ({ default: nextAuthSpy }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: vi.fn(() => ({})) }));
vi.mock("@/lib/prisma", () => import("@/test/mocks").then((m) => ({ prisma: m.prismaMock })));

type Config = { providers: { id: string }[]; events?: { createUser?: unknown } };
let config: Config;

beforeAll(async () => {
  process.env.AUTH_GITHUB_ID = "set-in-env";
  await import("./auth");
  config = nextAuthSpy.mock.calls[0][0] as Config;
});

describe("auth config", () => {
  it("offers credentials sign-in only, even when AUTH_GITHUB_ID is set", () => {
    expect(config.providers.map((p) => p.id)).toEqual(["credentials"]);
  });

  it("never promotes adapter-created users to ADMIN", () => {
    expect(config.events?.createUser).toBeUndefined();
  });
});
