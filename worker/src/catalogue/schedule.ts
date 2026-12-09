import { db } from "../db/client.js";
import { childLogger } from "../util/logger.js";
import { runPaintdexSync } from "./run.js";

const log = childLogger("catalogue-schedule");

export const CATALOGUE_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** How often we check whether a sync is due. */
const CHECK_EVERY_MS = 60 * 60 * 1000;
/** Delay after worker start so startup work finishes first. */
const STARTUP_DELAY_MS = 5 * 60 * 1000;

let timer: NodeJS.Timeout | null = null;

export function isSyncDue(lastSuccessAt: Date | null, now: Date, intervalMs = CATALOGUE_SYNC_INTERVAL_MS): boolean {
  return lastSuccessAt === null || now.getTime() - lastSuccessAt.getTime() >= intervalMs;
}

async function tick(): Promise<void> {
  try {
    const last = await db.catalogueSyncRun.findFirst({
      where: { status: "SUCCEEDED", dryRun: false, source: { key: "paintdex" } },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true },
    });
    if (isSyncDue(last?.startedAt ?? null, new Date())) {
      await runPaintdexSync({ trigger: "schedule", dryRun: false });
    }
  } catch (err) {
    log.error({ err }, "Catalogue schedule tick failed");
  }
}

export function startCatalogueScheduler(): void {
  if (timer) return;
  timer = setTimeout(function loop() {
    void tick().finally(() => {
      if (timer) timer = setTimeout(loop, CHECK_EVERY_MS);
    });
  }, STARTUP_DELAY_MS);
  log.info("Catalogue scheduler started (daily Paintdex sync)");
}

export function stopCatalogueScheduler(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
