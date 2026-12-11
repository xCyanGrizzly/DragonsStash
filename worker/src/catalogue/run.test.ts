import { describe, it, expect, vi, beforeEach } from "vitest";

// vi.mock factories are hoisted above imports; shared mocks must come from vi.hoisted.
const { db, tryAcquireLock, releaseLock, fillVariantColours, applyPaintImport, log } = vi.hoisted(() => ({
  fillVariantColours: vi.fn(),
  applyPaintImport: vi.fn(),
  log: { error: vi.fn(), info: vi.fn() },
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
vi.mock("./colour-fill.js", () => ({ fillVariantColours }));
// Only the now-stamp test runs the transaction callback; every other test resolves $transaction directly.
vi.mock("./apply.js", () => ({ applyPaintImport }));
vi.mock("../util/logger.js", () => ({ childLogger: () => log }));

import { runPaintdexSync, runOfdSync, markStaleCatalogueRunsFailed, withApplyLock } from "./run.js";
import { normaliseOfdSpool } from "./ofd/normalise.js";
import { parseOfdDump } from "./ofd/schema.js";
import { INDEX, ofdDump, size } from "./ofd/fixture.js";

const paint = { id: "army-painter-x", name: "X", brand: "Army Painter", range: "Warpaints", type: "opaque" as const, hex: "#000000", code: null, discontinued: false, metallic: false };
const snapshot = { ref: "a".repeat(40), paints: [paint], ranges: [], errors: [] };

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks keeps implementations; the fill-order test below gives releaseLock one.
  releaseLock.mockReset();
  fillVariantColours.mockReset();
  db.$transaction.mockReset();
  log.error.mockReset();
  log.info.mockReset();
  fillVariantColours.mockResolvedValue(0);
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

  it("takes the shared apply lock around the apply transaction on a real run", async () => {
    tryAcquireLock.mockResolvedValue(true);
    db.$transaction.mockResolvedValue({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
    const res = await runPaintdexSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SUCCEEDED");
    expect(tryAcquireLock).toHaveBeenCalledWith("catalogue:paintdex");
    expect(tryAcquireLock).toHaveBeenCalledWith("catalogue:apply");
    expect(releaseLock).toHaveBeenCalledWith("catalogue:apply");
    expect(releaseLock).toHaveBeenCalledWith("catalogue:paintdex");
    // The apply lock is released before the per-source lock (it wraps the transaction and colour fill).
    const applyRelease = releaseLock.mock.calls.findIndex((c) => c[0] === "catalogue:apply");
    const sourceRelease = releaseLock.mock.calls.findIndex((c) => c[0] === "catalogue:paintdex");
    expect(applyRelease).toBeLessThan(sourceRelease);
  });

  it("fills variant colours after the apply transaction, before the apply lock is released", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const order: string[] = [];
    db.$transaction.mockImplementation(async () => {
      order.push("transaction");
      return { created: 1, updated: 0, unchanged: 0, unlisted: 0 };
    });
    fillVariantColours.mockImplementation(async () => {
      order.push("fill");
      return 3;
    });
    releaseLock.mockImplementation(async (key: string) => {
      order.push(`release ${key}`);
    });
    const res = await runPaintdexSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SUCCEEDED");
    expect(order).toEqual(["transaction", "fill", "release catalogue:apply", "release catalogue:paintdex"]);
  });

  it("does not fill on a dry run, and a failed fill does not fail the run", async () => {
    tryAcquireLock.mockResolvedValue(true);
    await runPaintdexSync({ trigger: "manual", dryRun: true }, { fetchSnapshot: async () => snapshot });
    expect(fillVariantColours).not.toHaveBeenCalled();

    db.$transaction.mockResolvedValue({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
    fillVariantColours.mockRejectedValueOnce(new Error("deadlock"));
    const res = await runPaintdexSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => snapshot });
    expect(res.status).toBe("SUCCEEDED");
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SUCCEEDED" }) }));
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ err: expect.any(Error) }), expect.stringContaining("variant colour fill failed"));
  });
});

const OLD = "66666666-6666-4666-8666-666666666666";
const NEW = "77777777-7777-4777-8777-777777777777";
function ofdSnapshot(sizes: Record<string, unknown>[] = [size()]) {
  const parsed = parseOfdDump(ofdDump({ sizes }));
  return { ref: INDEX.commit, version: parsed.version, spools: parsed.spools, errors: parsed.errors };
}

describe("runOfdSync", () => {
  it("dry run takes the OFD lock and counts new spools without writing", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const res = await runOfdSync({ trigger: "manual", dryRun: true }, { fetchSnapshot: async () => ofdSnapshot() });
    expect(res.status).toBe("SUCCEEDED");
    expect(tryAcquireLock).toHaveBeenCalledWith("catalogue:ofd");
    expect(db.catalogueSource.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: "ofd" } }));
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "SUCCEEDED", created: 1, upstreamRef: INDEX.commit }) }),
    );
    expect(releaseLock).toHaveBeenCalledWith("catalogue:ofd");
  });

  it("treats a moved spool as the same record, not unlisted plus new", async () => {
    tryAcquireLock.mockResolvedValue(true);
    const snap = ofdSnapshot([size({ uuid: NEW, moved_from: [OLD] })]);
    const heldHash = normaliseOfdSpool(ofdSnapshot([size({ uuid: OLD })]).spools[0]).contentHash;
    db.sourceRecord.findMany.mockResolvedValue([{ externalId: OLD, contentHash: heldHash, missingSince: null }]);
    await runOfdSync({ trigger: "manual", dryRun: true }, { fetchSnapshot: async () => snap });
    expect(db.catalogueSyncRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ created: 0, updated: 1, unlisted: 0 }) }),
    );
  });

  it("applies a real run in one long transaction", async () => {
    tryAcquireLock.mockResolvedValue(true);
    db.$transaction.mockResolvedValue({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
    const res = await runOfdSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => ofdSnapshot() });
    expect(res.status).toBe("SUCCEEDED");
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ timeout: 900_000 }));
  });

  it("takes the shared apply lock, distinct from the per-source lock, around the apply transaction", async () => {
    tryAcquireLock.mockResolvedValue(true);
    db.$transaction.mockResolvedValue({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
    const res = await runOfdSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => ofdSnapshot() });
    expect(res.status).toBe("SUCCEEDED");
    expect(tryAcquireLock).toHaveBeenCalledWith("catalogue:ofd");
    expect(tryAcquireLock).toHaveBeenCalledWith("catalogue:apply");
    expect(releaseLock).toHaveBeenCalledWith("catalogue:apply");
    expect(releaseLock).toHaveBeenCalledWith("catalogue:ofd");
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

describe("withApplyLock", () => {
  it("polls until the lock is free, runs fn once, then releases it", async () => {
    tryAcquireLock.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const sleep = vi.fn(async () => {});
    const fn = vi.fn(async () => "done");
    expect(await withApplyLock(fn, { pollMs: 5, sleep })).toBe("done");
    expect(tryAcquireLock.mock.calls).toEqual([["catalogue:apply"], ["catalogue:apply"], ["catalogue:apply"]]);
    expect(sleep.mock.calls).toEqual([[5], [5]]);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledWith("catalogue:apply");
  });

  it("times out without running fn or releasing a lock it never held", async () => {
    tryAcquireLock.mockResolvedValue(false);
    const fn = vi.fn(async () => "never");
    await expect(withApplyLock(fn, { maxWaitMs: 0, sleep: async () => {} })).rejects.toThrow(
      "Timed out waiting for the catalogue:apply lock",
    );
    expect(fn).not.toHaveBeenCalled();
    expect(releaseLock).not.toHaveBeenCalled();
  });

  it("releases the lock when fn rejects, and passes the error on", async () => {
    tryAcquireLock.mockResolvedValue(true);
    await expect(withApplyLock(async () => { throw new Error("tx failed"); })).rejects.toThrow("tx failed");
    expect(releaseLock).toHaveBeenCalledWith("catalogue:apply");
  });

  it("returns fn's result even when releasing the lock fails", async () => {
    tryAcquireLock.mockResolvedValue(true);
    releaseLock.mockRejectedValueOnce(new Error("connection already released"));
    expect(await withApplyLock(async () => 42)).toBe(42);
  });

  it("stamps the apply time after the apply lock is acquired, not before waiting for it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-11T10:00:00Z"));
      tryAcquireLock.mockImplementation(async (key: string) => {
        // Simulates a five-minute wait for the shared lock.
        if (key === "catalogue:apply") vi.setSystemTime(new Date("2026-12-11T10:05:00Z"));
        return true;
      });
      db.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn({}));
      applyPaintImport.mockResolvedValue({ created: 1, updated: 0, unchanged: 0, unlisted: 0 });
      const res = await runPaintdexSync({ trigger: "schedule", dryRun: false }, { fetchSnapshot: async () => snapshot });
      expect(res.status).toBe("SUCCEEDED");
      expect(applyPaintImport.mock.calls[0][1].now).toEqual(new Date("2026-12-11T10:05:00Z"));
    } finally {
      vi.useRealTimers();
      tryAcquireLock.mockReset();
      db.$transaction.mockReset();
    }
  });
});
