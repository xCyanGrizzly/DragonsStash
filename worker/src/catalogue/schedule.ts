import { db } from "../db/client.js";
import { childLogger } from "../util/logger.js";
import { runCatalogueSync } from "./run.js";
import { CATALOGUE_SOURCE_KEYS } from "./payload.js";

const log = childLogger("catalogue-schedule");

export const CATALOGUE_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** A source that keeps failing is retried no more often than this, however old its last success is. */
export const CATALOGUE_RETRY_BACKOFF_MS = 6 * 60 * 60 * 1000;
/** How often we check whether a sync is due. */
const CHECK_EVERY_MS = 60 * 60 * 1000;
/** Delay after worker start so startup work finishes first. */
const STARTUP_DELAY_MS = 5 * 60 * 1000;

let timer: NodeJS.Timeout | null = null;

/**
 * A source is due when its last SUCCEEDED non-dry run is stale (or there has
 * never been one) AND its last finished non-dry run of any status is also
 * stale (or there has never been one). The second condition stops a
 * persistently-failing source from being retried every tick.
 */
export function isSyncDue(
  lastSuccessAt: Date | null,
  lastAttemptAt: Date | null,
  now: Date,
  intervalMs = CATALOGUE_SYNC_INTERVAL_MS,
  backoffMs = CATALOGUE_RETRY_BACKOFF_MS,
): boolean {
  const successStale = lastSuccessAt === null || now.getTime() - lastSuccessAt.getTime() >= intervalMs;
  const attemptStale = lastAttemptAt === null || now.getTime() - lastAttemptAt.getTime() >= backoffMs;
  return successStale && attemptStale;
}

async function tick(): Promise<void> {
  // Sources run one after the other; each has its own lock and its own daily clock.
  for (const key of CATALOGUE_SOURCE_KEYS) {
    try {
      const [lastSuccess, lastAttempt] = await Promise.all([
        db.catalogueSyncRun.findFirst({
          where: { status: "SUCCEEDED", dryRun: false, source: { key } },
          orderBy: { startedAt: "desc" },
          select: { startedAt: true },
        }),
        db.catalogueSyncRun.findFirst({
          where: { status: { in: ["SUCCEEDED", "FAILED"] }, dryRun: false, source: { key } },
          orderBy: { startedAt: "desc" },
          select: { startedAt: true },
        }),
      ]);
      if (isSyncDue(lastSuccess?.startedAt ?? null, lastAttempt?.startedAt ?? null, new Date())) {
        await runCatalogueSync(key, { trigger: "schedule", dryRun: false });
      }
    } catch (err) {
      log.error({ err, source: key }, "Catalogue schedule tick failed");
    }
  }
}

export function startCatalogueScheduler(): void {
  if (timer) return;
  timer = setTimeout(function loop() {
    void tick().finally(() => {
      if (timer) timer = setTimeout(loop, CHECK_EVERY_MS);
    });
  }, STARTUP_DELAY_MS);
  log.info("Catalogue scheduler started (daily Paintdex and OFD sync)");
}

export function stopCatalogueScheduler(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
