import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { isNewRelease, NEW_RELEASE_WINDOW_DAYS } from "@/lib/catalogue/new-release";

export interface RangeProgress {
  rangeId: string;
  rangeName: string;
  brandName: string;
  discontinued: boolean;
  owned: number;
  total: number;
  followed: boolean;
}

export interface RangeDetailItem {
  variantId: string;
  name: string;
  code: string | null;
  colorHex: string | null;
  status: "ACTIVE" | "DISCONTINUED";
  owned: boolean;
  isNew: boolean;
}

export interface RangeDetail {
  rangeId: string;
  rangeName: string;
  brandName: string;
  discontinued: boolean;
  followed: boolean;
  owned: number;
  total: number;
  items: RangeDetailItem[];
}

export interface BrowsableRange {
  rangeId: string;
  rangeName: string;
  brandName: string;
  discontinued: boolean;
  followed: boolean;
}

export interface NewRelease {
  variantId: string;
  name: string;
  colorHex: string | null;
  rangeId: string;
  rangeName: string;
  brandName: string;
  firstSeenAt: Date;
  owned: boolean;
}

const LISTED = { not: "UNLISTED" as const };
const DAY_MS = 24 * 60 * 60 * 1000;

async function ownedVariantIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.paint.findMany({
    where: { userId, archived: false, catalogueVariantId: { not: null } },
    select: { catalogueVariantId: true },
  });
  return new Set(rows.map((r) => r.catalogueVariantId).filter((id): id is string => id !== null));
}

/** When each source's first successful real import finished; earlier records are the initial import. */
export async function sourceBaselines(): Promise<Map<string, Date>> {
  const rows = await prisma.catalogueSyncRun.groupBy({
    by: ["sourceId"],
    where: { status: "SUCCEEDED", dryRun: false },
    _min: { finishedAt: true },
  });
  const out = new Map<string, Date>();
  for (const r of rows) if (r._min.finishedAt) out.set(r.sourceId, r._min.finishedAt);
  return out;
}

export async function getRangeProgress(userId: string): Promise<RangeProgress[]> {
  const [owned, follows] = await Promise.all([
    ownedVariantIds(userId),
    prisma.rangeFollow.findMany({ where: { userId }, select: { rangeId: true } }),
  ]);

  const ownedVariants = owned.size
    ? await prisma.productVariant.findMany({
        where: { id: { in: [...owned] }, status: LISTED, product: { kind: "PAINT", status: LISTED, rangeId: { not: null } } },
        select: { product: { select: { rangeId: true } } },
      })
    : [];
  const ownedByRange = new Map<string, number>();
  for (const v of ownedVariants) {
    const rangeId = v.product.rangeId;
    if (rangeId) ownedByRange.set(rangeId, (ownedByRange.get(rangeId) ?? 0) + 1);
  }

  const followed = new Set(follows.map((f) => f.rangeId));
  const rangeIds = [...new Set([...ownedByRange.keys(), ...followed])];
  if (rangeIds.length === 0) return [];

  const [ranges, totals] = await Promise.all([
    prisma.productRange.findMany({
      where: { id: { in: rangeIds }, kind: "PAINT" },
      select: { id: true, name: true, discontinued: true, brand: { select: { name: true } } },
    }),
    prisma.catalogueProduct.groupBy({
      by: ["rangeId"],
      where: { kind: "PAINT", rangeId: { in: rangeIds }, status: LISTED },
      _count: { _all: true },
    }),
  ]);
  const totalBy = new Map(totals.map((t) => [t.rangeId, t._count._all]));

  return ranges
    .map((r) => ({
      rangeId: r.id,
      rangeName: r.name,
      brandName: r.brand.name,
      discontinued: r.discontinued,
      owned: ownedByRange.get(r.id) ?? 0,
      total: totalBy.get(r.id) ?? 0,
      followed: followed.has(r.id),
    }))
    .sort((a, b) => a.brandName.localeCompare(b.brandName) || a.rangeName.localeCompare(b.rangeName));
}

/** Every PAINT range with at least one listed product, for browsing and following ranges you don't own anything in yet. */
export async function getAllPaintRanges(userId: string): Promise<BrowsableRange[]> {
  const [ranges, follows] = await Promise.all([
    prisma.productRange.findMany({
      where: { kind: "PAINT", products: { some: { status: LISTED } } },
      orderBy: [{ brand: { name: "asc" } }, { name: "asc" }],
      take: 1000,
      select: { id: true, name: true, discontinued: true, brand: { select: { name: true } } },
    }),
    prisma.rangeFollow.findMany({ where: { userId }, select: { rangeId: true } }),
  ]);
  const followed = new Set(follows.map((f) => f.rangeId));
  return ranges.map((r) => ({
    rangeId: r.id,
    rangeName: r.name,
    brandName: r.brand.name,
    discontinued: r.discontinued,
    followed: followed.has(r.id),
  }));
}

export async function getRangeDetail(userId: string, rangeId: string, now = new Date()): Promise<RangeDetail | null> {
  if (typeof rangeId !== "string" || rangeId.length === 0 || rangeId.length > 64) return null;
  const range = await prisma.productRange.findFirst({
    where: { id: rangeId, kind: "PAINT" },
    select: { id: true, name: true, discontinued: true, brand: { select: { name: true } } },
  });
  if (!range) return null;

  const [products, owned, follow, baselines] = await Promise.all([
    prisma.catalogueProduct.findMany({
      where: { rangeId: range.id, kind: "PAINT", status: LISTED },
      orderBy: { name: "asc" },
      take: 1000,
      select: {
        name: true,
        variants: {
          where: { status: LISTED },
          orderBy: { id: "asc" },
          take: 1,
          select: {
            id: true, code: true, colorHex: true, status: true,
            sourceRecords: { orderBy: { firstSeenAt: "asc" }, take: 1, select: { sourceId: true, firstSeenAt: true } },
          },
        },
      },
    }),
    ownedVariantIds(userId),
    prisma.rangeFollow.findFirst({ where: { userId, rangeId: range.id }, select: { id: true } }),
    sourceBaselines(),
  ]);

  const items: RangeDetailItem[] = products.flatMap((p) => {
    const v = p.variants[0];
    if (!v) return [];
    const rec = v.sourceRecords[0];
    return [{
      variantId: v.id,
      name: p.name,
      code: v.code,
      colorHex: v.colorHex,
      status: v.status === "DISCONTINUED" ? ("DISCONTINUED" as const) : ("ACTIVE" as const),
      owned: owned.has(v.id),
      isNew: rec ? isNewRelease(rec.firstSeenAt, baselines.get(rec.sourceId) ?? null, now) : false,
    }];
  });

  return {
    rangeId: range.id,
    rangeName: range.name,
    brandName: range.brand.name,
    discontinued: range.discontinued,
    followed: !!follow,
    owned: items.filter((i) => i.owned).length,
    total: items.length,
    items,
  };
}

export async function getNewInFollowedRanges(userId: string, now = new Date()): Promise<NewRelease[]> {
  const follows = await prisma.rangeFollow.findMany({ where: { userId }, select: { rangeId: true } });
  if (follows.length === 0) return [];
  const since = new Date(now.getTime() - NEW_RELEASE_WINDOW_DAYS * DAY_MS);

  // Baselines first: a source with no successful real import yet can never have a
  // "new" record (see isNewRelease), so it's dropped from the query rather than
  // fetched and thrown away after `take`.
  const baselines = await sourceBaselines();
  const sourceConditions: Prisma.SourceRecordWhereInput[] = [...baselines.entries()].map(([sourceId, baseline]) => ({
    sourceId,
    firstSeenAt: { gt: baseline, gte: since, lte: now },
  }));
  if (sourceConditions.length === 0) return [];

  const [records, owned] = await Promise.all([
    prisma.sourceRecord.findMany({
      where: {
        OR: sourceConditions,
        missingSince: null,
        variant: { status: LISTED, product: { kind: "PAINT", status: LISTED, rangeId: { in: follows.map((f) => f.rangeId) } } },
      },
      orderBy: { firstSeenAt: "desc" },
      take: 400,
      select: {
        sourceId: true,
        firstSeenAt: true,
        variant: {
          select: {
            id: true, colorHex: true,
            product: { select: { name: true, range: { select: { id: true, name: true, brand: { select: { name: true } } } } } },
          },
        },
      },
    }),
    ownedVariantIds(userId),
  ]);

  // The same catalogue variant can be matched by more than one source's record;
  // collapse to one entry per product/variant, keeping its earliest sighting.
  const byVariant = new Map<string, (typeof records)[number]>();
  for (const r of records) {
    const existing = byVariant.get(r.variant.id);
    if (!existing || r.firstSeenAt.getTime() < existing.firstSeenAt.getTime()) byVariant.set(r.variant.id, r);
  }

  return [...byVariant.values()]
    .flatMap((r) => {
      const range = r.variant.product.range;
      if (!range) return [];
      return [{
        variantId: r.variant.id,
        name: r.variant.product.name,
        colorHex: r.variant.colorHex,
        rangeId: range.id,
        rangeName: range.name,
        brandName: range.brand.name,
        firstSeenAt: r.firstSeenAt,
        owned: owned.has(r.variant.id),
      }];
    })
    .sort((a, b) => b.firstSeenAt.getTime() - a.firstSeenAt.getTime())
    .slice(0, 200);
}
