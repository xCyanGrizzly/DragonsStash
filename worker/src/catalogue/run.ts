import type { Prisma } from "@prisma/client";
import { db } from "../db/client.js";
import { tryAcquireLock, releaseLock } from "../db/locks.js";
import { childLogger } from "../util/logger.js";
import { fetchPaintdexSnapshot, type PaintdexSnapshot } from "./paintdex/fetch.js";
import { normalisePaintdexPaint } from "./normalise.js";
import { planImport } from "./plan.js";
import { applyPaintImport } from "./apply.js";
import { type ApplyCounts, countsOf } from "./source-records.js";
import { fetchOfdSnapshot, type OfdSnapshot } from "./ofd/fetch.js";
import { applyRenames, normaliseOfdSpool, resolveMoves } from "./ofd/normalise.js";
import { applyFilamentImport } from "./ofd/apply.js";
import type { CatalogueSourceKey } from "./payload.js";
import { fillVariantColours } from "./colour-fill.js";

const log = childLogger("catalogue");

/**
 * Shared across sources, distinct from the per-source lock: serialises the
 * apply transaction and colour fill so a scheduled tick and a manually triggered
 * `pg_notify` run (possibly for different sources) never apply at the same
 * time, even though their per-source locks would otherwise let them.
 */
const APPLY_LOCK_KEY = "catalogue:apply";
const APPLY_LOCK_POLL_MS = 2_000;
const APPLY_LOCK_MAX_WAIT_MS = 20 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface ApplyLockOptions {
  /** Delay between attempts (default 2 s). */
  pollMs?: number;
  /** Give up after this long (default 20 min). */
  maxWaitMs?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

/** Waits for the shared apply lock, runs `fn`, then always releases it. */
export async function withApplyLock<T>(fn: () => Promise<T>, opts: ApplyLockOptions = {}): Promise<T> {
  const pollMs = opts.pollMs ?? APPLY_LOCK_POLL_MS;
  const wait = opts.sleep ?? sleep;
  const deadline = Date.now() + (opts.maxWaitMs ?? APPLY_LOCK_MAX_WAIT_MS);
  while (!(await tryAcquireLock(APPLY_LOCK_KEY))) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for the ${APPLY_LOCK_KEY} lock`);
    await wait(pollMs);
  }
  try {
    return await fn();
  } finally {
    try {
      await releaseLock(APPLY_LOCK_KEY);
    } catch (err) {
      log.error({ err }, "Could not release catalogue apply lock");
    }
  }
}

/** Post-sync colour fill. A failure is logged, never fails the run: the next sync retries it. */
async function fillColours(label: string): Promise<void> {
  try {
    const filled = await fillVariantColours();
    if (filled > 0) log.info({ filled }, `${label}: filled variant colours`);
  } catch (err) {
    log.error({ err }, `${label}: variant colour fill failed; it will retry after the next sync`);
  }
}

export const PAINTDEX_SOURCE = {
  key: "paintdex",
  name: "Paintdex",
  homepage: "https://github.com/s10-steve/paintdex",
  license: "MIT",
  attribution:
    "Paint data from Paintdex (MIT), originally imported from Arcturus5404/miniature-paints (MIT, © 2022 Rick Fleuren / the Miniature Painter Pro team). Brand and product names are trademarks of their owners.",
} as const;

export const OFD_SOURCE = {
  key: "ofd",
  name: "Open Filament Database",
  homepage: "https://openfilamentdatabase.org",
  license: "MIT",
  attribution:
    "Filament data from the Open Filament Database (https://openfilamentdatabase.org), MIT licence, maintained by SimplyPrint. Missing or wrong filament? Add it at https://openfilamentdatabase.org. Brand logos are not imported. Brand and product names are trademarks of their owners.",
} as const;

export type SyncTrigger = "schedule" | "manual";

export interface SyncResult {
  status: "SUCCEEDED" | "FAILED" | "SKIPPED";
  runId?: string;
  error?: string;
}

export interface SourceInfo {
  key: string;
  name: string;
  homepage: string;
  license: string;
  attribution: string;
}

/** Everything a source needs to do once its snapshot is downloaded and planned. */
export interface PreparedSync {
  ref: string;
  skipped: number;
  /** Counts the plan implies; recorded as-is on a dry run. */
  counts: ApplyCounts;
  apply: (tx: Prisma.TransactionClient, now: Date) => Promise<ApplyCounts>;
}

export interface SyncDefinition {
  source: SourceInfo;
  /** Name used in log lines, e.g. "Paintdex". */
  label: string;
  /** Interactive transaction timeout for the apply step. */
  timeoutMs: number;
  prepare: (sourceId: string) => Promise<PreparedSync>;
}

/**
 * Shared sync shell: one advisory lock per source, a CatalogueSyncRun row,
 * dry-run support and failure bookkeeping. The source's `prepare` downloads,
 * validates and plans; `apply` runs inside one transaction.
 */
export async function runSourceSync(def: SyncDefinition, opts: { trigger: SyncTrigger; dryRun: boolean }): Promise<SyncResult> {
  const lockKey = `catalogue:${def.source.key}`;
  if (!(await tryAcquireLock(lockKey))) {
    log.info({ trigger: opts.trigger }, `${def.label} sync already running — skipping`);
    return { status: "SKIPPED" };
  }

  let runId: string | undefined;
  try {
    const { key, ...sourceData } = def.source;
    const source = await db.catalogueSource.upsert({ where: { key }, create: { key, ...sourceData }, update: sourceData });
    const run = await db.catalogueSyncRun.create({ data: { sourceId: source.id, trigger: opts.trigger, dryRun: opts.dryRun } });
    runId = run.id;

    const prepared = await def.prepare(source.id);
    let counts = prepared.counts;
    if (!opts.dryRun) {
      counts = await withApplyLock(async () => {
        // Stamped after the lock is acquired: a run that waited still records when it really applied.
        const now = new Date();
        const applied = await db.$transaction((tx) => prepared.apply(tx, now), { timeout: def.timeoutMs, maxWait: 30_000 });
        await fillColours(def.label);
        return applied;
      });
    }

    await db.catalogueSyncRun.update({
      where: { id: run.id },
      data: { status: "SUCCEEDED", finishedAt: new Date(), upstreamRef: prepared.ref, skipped: prepared.skipped, ...counts },
    });
    log.info({ ...counts, skipped: prepared.skipped, ref: prepared.ref, dryRun: opts.dryRun }, `${def.label} sync finished`);
    return { status: "SUCCEEDED", runId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error({ err }, `${def.label} sync failed`);
    if (runId) {
      try {
        await db.catalogueSyncRun.update({
          where: { id: runId },
          data: { status: "FAILED", finishedAt: new Date(), errorMessage: message.slice(0, 2000) },
        });
      } catch (e) {
        log.error({ err: e }, "Could not record sync failure");
      }
    }
    return { status: "FAILED", runId, error: message };
  } finally {
    try {
      await releaseLock(lockKey);
    } catch (err) {
      log.error({ err }, "Could not release catalogue lock");
    }
  }
}

async function heldRecords(sourceId: string) {
  return db.sourceRecord.findMany({
    where: { sourceId },
    select: { externalId: true, contentHash: true, missingSince: true },
  });
}

export async function runPaintdexSync(
  opts: { trigger: SyncTrigger; dryRun: boolean },
  deps: { fetchSnapshot?: () => Promise<PaintdexSnapshot> } = {},
): Promise<SyncResult> {
  const fetchSnapshot = deps.fetchSnapshot ?? (() => fetchPaintdexSnapshot());
  return runSourceSync(
    {
      source: PAINTDEX_SOURCE,
      label: "Paintdex",
      timeoutMs: 300_000,
      prepare: async (sourceId) => {
        const snapshot = await fetchSnapshot();
        const rangeSlugs = new Map(snapshot.ranges.map((r) => [`${r.brand}|${r.name}`, r.slug]));
        const incoming = snapshot.paints.map((p) => normalisePaintdexPaint(p, rangeSlugs));
        const keep = new Set(snapshot.errors.map((e) => e.id).filter((id): id is string => id !== null));
        const plan = planImport(incoming, await heldRecords(sourceId), { keep });
        return {
          ref: snapshot.ref,
          skipped: snapshot.errors.length,
          counts: countsOf(plan),
          apply: (tx, now) => applyPaintImport(tx, { sourceId, plan, ranges: snapshot.ranges, now }),
        };
      },
    },
    opts,
  );
}

export async function runOfdSync(
  opts: { trigger: SyncTrigger; dryRun: boolean },
  deps: { fetchSnapshot?: () => Promise<OfdSnapshot> } = {},
): Promise<SyncResult> {
  const fetchSnapshot = deps.fetchSnapshot ?? (() => fetchOfdSnapshot());
  return runSourceSync(
    {
      source: OFD_SOURCE,
      label: "OFD",
      // ~25k spools → ~75k sequential writes on the first import.
      timeoutMs: 900_000,
      prepare: async (sourceId) => {
        const snapshot = await fetchSnapshot();
        const incoming = snapshot.spools.map(normaliseOfdSpool);
        const keep = new Set(snapshot.errors.map((e) => e.id).filter((id): id is string => id !== null));
        const held = await heldRecords(sourceId);
        const renames = resolveMoves(incoming, held);
        const plan = planImport(incoming, applyRenames(held, renames), { keep });
        if (renames.length > 0) log.info({ renames: renames.length }, "OFD spools moved upstream; renaming records");
        return {
          ref: snapshot.ref,
          skipped: snapshot.errors.length,
          counts: countsOf(plan),
          apply: (tx, now) => applyFilamentImport(tx, { sourceId, plan, renames, now }),
        };
      },
    },
    opts,
  );
}

export function runCatalogueSync(
  sourceKey: CatalogueSourceKey,
  opts: { trigger: SyncTrigger; dryRun: boolean },
): Promise<SyncResult> {
  return sourceKey === "ofd" ? runOfdSync(opts) : runPaintdexSync(opts);
}

/**
 * Mark any CatalogueSyncRun left RUNNING as FAILED. Safe to call unconditionally at
 * worker startup: only one worker process runs, so a RUNNING row at startup can only
 * mean the previous process died mid-sync, never a sync actually in progress.
 */
export async function markStaleCatalogueRunsFailed(): Promise<number> {
  const result = await db.catalogueSyncRun.updateMany({
    where: { status: "RUNNING" },
    data: { status: "FAILED", finishedAt: new Date(), errorMessage: "Interrupted (worker restarted)" },
  });
  return result.count;
}
