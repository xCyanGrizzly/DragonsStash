import { describe, it, expect, vi, beforeEach } from "vitest";

// vi.mock factories are hoisted above imports; shared mocks must come from vi.hoisted.
const { db, tryAcquireLock, releaseLock } = vi.hoisted(() => ({
  db: {
    catalogueSource: { upsert: vi.fn() },
    catalogueSyncRun: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    sourceRecord: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
  tryAcquireLock: vi.fn(),
  releaseLock: vi.fn(),
}));
vi.mock("../db/client.js", () => ({ db, pool: {} }));
vi.mock("../db/locks.js", () => ({ tryAcquireLock, releaseLock }));

import { runPaintdexSync, markStaleCatalogueRunsFailed } from "./run.js";

const paint = { id: "army-painter-x", name: "X", brand: "Army Painter", range: "Warpaints", type: "opaque" as const, hex: "#000000", code: null, discontinued: false, metallic: false };
const snapshot = { ref: "a".repeat(40), paints: [paint], ranges: [], errors: [] };

beforeEach(() => {
  vi.clearAllMocks();
  db.catalogueSource.upsert.mockResolvedValue({ id: "src-1" });
  db.catalogueSyncRun.create.mockResolvedValue({ id: "run-1" });
  db.sourceRecord.findMany.mockResolvedValue([]);
});

describe("runPaintdexSync", () => {
  it("skips without creating a run when another sync holds the lock", async () => {
    tryAcquireLock.mockResolvedValue(false);
    const res = await runPaintdexSync({ trigger: "manual", dryRun: false }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SKIPPED");
    expect(db.catalogueSyncRun.create).not.toHaveBeenCalled();
  });

  it("dry run records counts but writes no catalogue rows", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const res = await runPaintdexSync({ trigger: "manual", dryRun: true }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SUCCEEDED");
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "SUCCEEDED", created: 1, updated: 0 }) }),
    );
    expect(releaseLock).toHaveBeenCalledWith("catalogue:paintdex");
  });

  it("marks the run FAILED and releases the lock when the fetch throws", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const res = await runPaintdexSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => { throw new Error("HTTP 503"); } });
    expect(res).toMatchObject({ status: "FAILED", error: "HTTP 503" });
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", errorMessage: "HTTP 503" }) }),
    );
    expect(releaseLock).toHaveBeenCalledWith("catalogue:paintdex");
  });

  it("returns a FAILED-safe result when releaseLock rejects", async () => {
    tryAcquireLock.mockResolvedValue(true);
    releaseLock.mockRejectedValueOnce(new Error("connection already released"));
    const res = await runPaintdexSync({ trigger: "manual", dryRun: true }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SUCCEEDED");
  });
});

describe("markStaleCatalogueRunsFailed", () => {
  it("marks RUNNING runs FAILED and returns the count", async () => {
    db.catalogueSyncRun.updateMany.mockResolvedValue({ count: 2 });
    const count = await markStaleCatalogueRunsFailed();
    expect(db.catalogueSyncRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: "RUNNING" } }),
    );
    expect(count).toBe(2);
  });
});
