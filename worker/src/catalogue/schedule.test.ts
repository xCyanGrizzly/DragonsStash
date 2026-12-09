import { describe, it, expect, vi } from "vitest";

vi.mock("../db/client.js", () => ({ db: {}, pool: {} }));

import { isSyncDue } from "./schedule.js";

const now = new Date("2026-12-09T12:00:00Z");
const h = (n: number) => new Date(now.getTime() - n * 3_600_000);

describe("isSyncDue", () => {
  it("is due when there has never been a successful sync", () => expect(isSyncDue(null, now)).toBe(true));
  it("is not due 23h after the last success", () => expect(isSyncDue(h(23), now)).toBe(false));
  it("is due 24h after the last success", () => expect(isSyncDue(h(24), now)).toBe(true));
});
