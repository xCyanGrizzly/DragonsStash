import { describe, it, expect } from "vitest";
import { kickstarterSchema } from "./kickstarter.schema";

const base = { name: "X", deliveryStatus: "NOT_DELIVERED", paymentStatus: "PAID" };

describe("kickstarterSchema links", () => {
  it("accepts https and http", () => {
    expect(kickstarterSchema.safeParse({ ...base, link: "https://kickstarter.com/a" }).success).toBe(true);
    expect(kickstarterSchema.safeParse({ ...base, filesUrl: "http://files.example/x" }).success).toBe(true);
  });
  it("accepts empty links", () => {
    expect(kickstarterSchema.safeParse({ ...base, link: "", filesUrl: "" }).success).toBe(true);
  });
  it("rejects javascript: and data: links", () => {
    expect(kickstarterSchema.safeParse({ ...base, link: "javascript:alert(1)" }).success).toBe(false);
    expect(kickstarterSchema.safeParse({ ...base, filesUrl: "data:text/html,hi" }).success).toBe(false);
  });
});
