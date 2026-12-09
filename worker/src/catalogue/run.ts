import { db } from "../db/client.js";
import { tryAcquireLock, releaseLock } from "../db/locks.js";
import { childLogger } from "../util/logger.js";
import { fetchPaintdexSnapshot, type PaintdexSnapshot } from "./paintdex/fetch.js";
import { normalisePaintdexPaint } from "./normalise.js";
import { planImport } from "./plan.js";
import { applyPaintImport } from "./apply.js";

const log = childLogger("catalogue");
const LOCK_KEY = "catalogue:paintdex";

export const PAINTDEX_SOURCE = {
  key: "paintdex",
  name: "Paintdex",
  homepage: "https://github.com/s10-steve/paintdex",
  license: "MIT",
  attribution:
    "Paint data from Paintdex (MIT), originally imported from Arcturus5404/miniature-paints (MIT, © 2022 Rick Fleuren / the Miniature Painter Pro team). Brand and product names are trademarks of their owners.",
} as const;

export type SyncTrigger = "schedule" | "manual";

export interface SyncResult {
  status: "SUCCEEDED" | "FAILED" | "SKIPPED";
  runId?: string;
  error?: string;
}

export async function runPaintdexSync(
  opts: { trigger: SyncTrigger; dryRun: boolean },
  deps: { fetchSnapshot?: () => Promise<PaintdexSnapshot> } = {},
): Promise<SyncResult> {
  const fetchSnapshot = deps.fetchSnapshot ?? (() => fetchPaintdexSnapshot());

  if (!(await tryAcquireLock(LOCK_KEY))) {
    log.info({ trigger: opts.trigger }, "Paintdex sync already running — skipping");
    return { status: "SKIPPED" };
  }

  let runId: string | undefined;
  try {
    const { key, ...sourceData } = PAINTDEX_SOURCE;
    const source = await db.catalogueSource.upsert({ where: { key }, create: { key, ...sourceData }, update: sourceData });
    const run = await db.catalogueSyncRun.create({ data: { sourceId: source.id, trigger: opts.trigger, dryRun: opts.dryRun } });
    runId = run.id;

    const snapshot = await fetchSnapshot();
    const rangeSlugs = new Map(snapshot.ranges.map((r) => [`${r.brand}|${r.name}`, r.slug]));
    const incoming = snapshot.paints.map((p) => normalisePaintdexPaint(p, rangeSlugs));
    const keep = new Set(snapshot.errors.map((e) => e.id).filter((id): id is string => id !== null));
    const existing = await db.sourceRecord.findMany({
      where: { sourceId: source.id },
      select: { externalId: true, contentHash: true, missingSince: true },
    });
    const plan = planImport(incoming, existing, { keep });

    let counts = { created: plan.create.length, updated: plan.update.length, unchanged: plan.unchanged.length, unlisted: plan.missing.length };
    if (!opts.dryRun) {
      const now = new Date();
      counts = await db.$transaction((tx) => applyPaintImport(tx, { sourceId: source.id, plan, ranges: snapshot.ranges, now }), {
        timeout: 300_000,
        maxWait: 30_000,
      });
    }

    await db.catalogueSyncRun.update({
      where: { id: run.id },
      data: { status: "SUCCEEDED", finishedAt: new Date(), upstreamRef: snapshot.ref, skipped: snapshot.errors.length, ...counts },
    });
    log.info({ ...counts, skipped: snapshot.errors.length, ref: snapshot.ref, dryRun: opts.dryRun }, "Paintdex sync finished");
    return { status: "SUCCEEDED", runId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error({ err }, "Paintdex sync failed");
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
      await releaseLock(LOCK_KEY);
    } catch (err) {
      log.error({ err }, "Could not release catalogue lock");
    }
  }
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
