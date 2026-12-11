export interface ExistingRecord {
  externalId: string;
  contentHash: string;
  missingSince: Date | null;
}

export interface ImportPlan<T> {
  create: T[];
  update: T[];
  unchanged: string[];
  missing: string[];
}

export class ImportGuardError extends Error {}

/** Below this many active records the shrink guard is skipped. */
const GUARD_MIN_ACTIVE = 100;

/**
 * Pure diff between an upstream snapshot and what we already hold.
 * Refuses (throws) rather than marking large parts of the catalogue missing.
 */
export function planImport<T extends { externalId: string; contentHash: string }>(
  incoming: T[],
  existing: ExistingRecord[],
  opts: { keep?: Set<string>; minRatio?: number } = {},
): ImportPlan<T> {
  const keep = opts.keep ?? new Set<string>();
  const minRatio = opts.minRatio ?? 0.5;

  if (!Number.isFinite(minRatio) || minRatio <= 0 || minRatio > 1) {
    throw new ImportGuardError("minRatio must be in (0, 1]");
  }

  const seen = new Set<string>();
  for (const r of incoming) {
    if (seen.has(r.externalId)) throw new ImportGuardError(`duplicate external id in snapshot: ${r.externalId}`);
    seen.add(r.externalId);
  }

  const active = existing.filter((e) => e.missingSince === null);
  if (incoming.length === 0 && active.length > 0) {
    throw new ImportGuardError("empty snapshot; refusing to mark everything missing");
  }

  const byId = new Map(existing.map((e) => [e.externalId, e]));
  const plan: ImportPlan<T> = { create: [], update: [], unchanged: [], missing: [] };

  for (const r of incoming) {
    const e = byId.get(r.externalId);
    if (!e) plan.create.push(r);
    else if (e.contentHash !== r.contentHash || e.missingSince !== null) plan.update.push(r);
    else plan.unchanged.push(r.externalId);
  }
  for (const e of active) {
    if (!seen.has(e.externalId) && !keep.has(e.externalId)) plan.missing.push(e.externalId);
  }

  if (active.length >= GUARD_MIN_ACTIVE && plan.missing.length > active.length * (1 - minRatio)) {
    throw new ImportGuardError(
      `snapshot would mark ${plan.missing.length} of ${active.length} active records missing; refusing`,
    );
  }

  return plan;
}
