import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function modelBlock(name: string): string {
  const schema = readFileSync(resolve(process.cwd(), "prisma/schema.prisma"), "utf8");
  const start = schema.indexOf(`model ${name} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return schema.slice(start, schema.indexOf("\n}", start));
}

describe("UsageLog keeps history when an item is deleted", () => {
  it("item relations use onDelete: SetNull; the user relation keeps Cascade", () => {
    const block = modelBlock("UsageLog");
    for (const [field, model] of [["filament", "Filament"], ["resin", "Resin"], ["paint", "Paint"], ["supply", "Supply"]]) {
      const line = block.split("\n").find((l) => l.trim().startsWith(`${field} `));
      expect(line, field).toBeDefined();
      expect(line).toContain(`${model}?`);
      expect(line).toContain("onDelete: SetNull");
    }
    const user = block.split("\n").find((l) => l.trim().startsWith("user "));
    expect(user).toContain("onDelete: Cascade");
  });

  it("stores an idempotency key unique per user and an item-name snapshot", () => {
    const block = modelBlock("UsageLog");
    expect(block).toMatch(/idempotencyKey\s+String\?\s+@db\.VarChar\(64\)/);
    expect(block).toMatch(/itemName\s+String\?\s+@db\.VarChar\(128\)/);
    expect(block).toContain("@@unique([userId, idempotencyKey])");
  });
});
