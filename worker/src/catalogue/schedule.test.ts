import { describe, it, expect, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {}, pool: {} }));

import { isSyncDue } from "./schedule.js";

const now = new Date("2026-12-09T12:00:00Z");
const h = (n: number) => new Date(now.getTime() - n * 3_600_000);

describe("isSyncDue", () => {
  it("is due when there has never been a successful sync or attempt", () => expect(isSyncDue(null, null, now)).toBe(true));
  it("is not due 23h after the last success", () => expect(isSyncDue(h(23), h(23), now)).toBe(false));
  it("is due 24h after the last success when there has been no more recent attempt", () =>
    expect(isSyncDue(h(24), h(24), now)).toBe(true));
  it("is not due when a failed attempt was only 1h ago, even if the last success was long ago", () =>
    expect(isSyncDue(h(48), h(1), now)).toBe(false));
  it("is due when the last attempt failed 7h ago and there has been no success in 24h", () =>
    expect(isSyncDue(h(48), h(7), now)).toBe(true));
  it("is not due 2h after a success, even with no prior attempts tracked separately", () =>
    expect(isSyncDue(h(2), h(2), now)).toBe(false));
});
