import { describe, it, expect } from "vitest";
import authConfig from "./auth.config";

type AuthorizedArgs = Parameters<typeof authConfig.callbacks.authorized>[0];
const check = (path: string, loggedIn = false) =>
  authConfig.callbacks.authorized({
    auth: loggedIn ? { user: { id: "u1" }, expires: "" } : null,
    request: { nextUrl: new URL(`http://localhost${path}`) },
  } as unknown as AuthorizedArgs);

describe("auth middleware: authorized()", () => {
  it("has no public share route", () => {
    expect(check("/share/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ")).toBe(false);
    expect(check("/share/anything")).toBe(false);
    expect(check("/share")).toBe(false);
  });

  it("keeps the app behind the login and leaves health and auth endpoints open", () => {
    expect(check("/showcase")).toBe(false);
    expect(check("/showcase/user-1")).toBe(false);
    expect(check("/wishlist")).toBe(false);
    expect(check("/wishlist", true)).toBe(true);
    expect(check("/api/health")).toBe(true);
    expect(check("/api/auth/session")).toBe(true);
  });
});
