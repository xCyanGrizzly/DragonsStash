import { describe, it, expect } from "vitest";
import authConfig from "./auth.config";

type AuthorizedArgs = Parameters<typeof authConfig.callbacks.authorized>[0];
const check = (path: string, loggedIn = false) =>
  authConfig.callbacks.authorized({
    auth: loggedIn ? { user: { id: "u1" }, expires: "" } : null,
    request: { nextUrl: new URL(`http://localhost${path}`) },
  } as unknown as AuthorizedArgs);

describe("auth middleware: authorized()", () => {
  it("lets anonymous visitors open share links", () => {
    expect(check("/share/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ")).toBe(true);
    expect(check("/share/anything")).toBe(true);
  });

  it("keeps everything else behind the login, including look-alike paths", () => {
    expect(check("/showcase")).toBe(false);
    expect(check("/showcase/user-1")).toBe(false);
    expect(check("/share")).toBe(false);
    expect(check("/share/")).toBe(false);
    expect(check("/share/abc/def")).toBe(false);
    expect(check("/sharex/abc")).toBe(false);
    expect(check("/wishlist")).toBe(false);
    expect(check("/wishlist", true)).toBe(true);
  });
});
