import { prisma } from "@/lib/prisma";
import { isNewRelease } from "@/lib/catalogue/new-release";
import { sourceBaselines, type BrowsableRange, type RangeProgress } from "@/data/range-progress.queries";

/**
 * OFD stores one CatalogueProduct per spool size, so a filament *colour* is the
 * group (rangeId, product name). Progress counts colours, never spools or sizes.
 */

export interface FilamentRangeSize {
  variantId: string;
  /** e.g. "1 kg · 1.75 mm" */
  label: string;
  discontinued: boolean;
  owned: boolean;
}

export interface FilamentRangeColour {
  name: string;
  colorHex: string | null;
  /** Any size owned. */
  owned: boolean;
  /** Its earliest source record is a new release. */
  isNew: boolean;
  /** Every size discontinued. */
  discontinued: boolean;
  sizes: FilamentRangeSize[];
}

export interface FilamentRangeDetail {
  rangeId: string;
  rangeName: string;
  brandName: string;
  discontinued: boolean;
  followed: boolean;
  /** Owned colours. */
  owned: number;
  /** Listed colours. */
  total: number;
  colours: FilamentRangeColour[];
}

const LISTED = { not: "UNLISTED" as const };
const ID_MAX = 64;
/** 2,133 filament lines in the sandbox. */
const ALL_RANGES_TAKE = 3000;
/** The largest line has 440 products (sizes). */
const DETAIL_TAKE = 2000;

const RANGE_SELECT = { id: true, name: true, discontinued: true, brand: { select: { name: true } } } as const;

async function ownedFilamentVariantIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.filament.findMany({
    where: { userId, archived: false, catalogueVariantId: { not: null } },
    select: { catalogueVariantId: true },
  });
  return new Set(rows.map((r) => r.catalogueVariantId).filter((id): id is string => id !== null));
}

function addTo(map: Map<string, Set<string>>, key: string, value: string) {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

/**
 * OFD sometimes lists the same spool size twice (two products or variants sharing a label).
 * Merge those into one row: owned if any duplicate is, keeping the owned variant's id when
 * there is one (so an owned duplicate never still offers "Add to wishlist"), otherwise the
 * lowest id.
 */
function dedupeFilamentSizes(sizes: FilamentRangeSize[]): FilamentRangeSize[] {
  const groups = new Map<string, FilamentRangeSize[]>();
  for (const s of sizes) {
    groups.set(s.label, [...(groups.get(s.label) ?? []), s]);
  }
  return [...groups.values()].map((group) => {
    if (group.length === 1) return group[0];
    const owned = group.some((s) => s.owned);
    const kept = group.find((s) => s.owned) ?? group.reduce((a, b) => (a.variantId < b.variantId ? a : b));
    return { ...kept, owned };
  });
}

export async function getFilamentRangeProgress(userId: string): Promise<RangeProgress[]> {
  const [owned, follows] = await Promise.all([
    ownedFilamentVariantIds(userId),
    prisma.rangeFollow.findMany({ where: { userId }, select: { rangeId: true } }),
  ]);

  const ownedVariants = owned.size
    ? await prisma.productVariant.findMany({
        where: { id: { in: [...owned] }, status: LISTED, product: { kind: "FILAMENT", status: LISTED, rangeId: { not: null } } },
        select: { product: { select: { rangeId: true, name: true } } },
      })
    : [];
  const ownedColours = new Map<string, Set<string>>();
  for (const v of ownedVariants) if (v.product.rangeId) addTo(ownedColours, v.product.rangeId, v.product.name);

  const followed = new Set(follows.map((f) => f.rangeId));
  const rangeIds = [...new Set([...ownedColours.keys(), ...followed])].sort();
  if (rangeIds.length === 0) return [];

  const [ranges, colours] = await Promise.all([
    prisma.productRange.findMany({ where: { id: { in: rangeIds }, kind: "FILAMENT" }, select: RANGE_SELECT }),
    prisma.catalogueProduct.groupBy({
      by: ["rangeId", "name"],
      where: { kind: "FILAMENT", rangeId: { in: rangeIds }, status: LISTED },
    }),
  ]);
  const totals = new Map<string, Set<string>>();
  for (const c of colours) if (c.rangeId) addTo(totals, c.rangeId, c.name);

  return ranges
    .map((r) => ({
      rangeId: r.id,
      rangeName: r.name,
      brandName: r.brand.name,
      discontinued: r.discontinued,
      owned: ownedColours.get(r.id)?.size ?? 0,
      total: totals.get(r.id)?.size ?? 0,
      followed: followed.has(r.id),
    }))
    .sort((a, b) => a.brandName.localeCompare(b.brandName) || a.rangeName.localeCompare(b.rangeName));
}

/** Every filament line with at least one listed product, for browsing and following. */
export async function getAllFilamentRanges(userId: string): Promise<BrowsableRange[]> {
  const [ranges, follows] = await Promise.all([
    prisma.productRange.findMany({
      where: { kind: "FILAMENT", products: { some: { status: LISTED } } },
      orderBy: [{ brand: { name: "asc" } }, { name: "asc" }, { id: "asc" }],
      take: ALL_RANGES_TAKE,
      select: RANGE_SELECT,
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

export async function getFilamentRangeDetail(userId: string, rangeId: string, now = new Date()): Promise<FilamentRangeDetail | null> {
  if (typeof rangeId !== "string" || rangeId.length === 0 || rangeId.length > ID_MAX) return null;
  const range = await prisma.productRange.findFirst({ where: { id: rangeId, kind: "FILAMENT" }, select: RANGE_SELECT });
  if (!range) return null;

  const [products, owned, follow, baselines] = await Promise.all([
    prisma.catalogueProduct.findMany({
      where: { rangeId: range.id, kind: "FILAMENT", status: LISTED },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: DETAIL_TAKE,
      select: {
        name: true,
        status: true,
        variants: {
          where: { status: LISTED },
          orderBy: { id: "asc" },
          select: {
            id: true, label: true, netWeightG: true, colorHex: true, status: true,
            sourceRecords: { orderBy: { firstSeenAt: "asc" }, take: 1, select: { sourceId: true, firstSeenAt: true } },
          },
        },
      },
    }),
    ownedFilamentVariantIds(userId),
    prisma.rangeFollow.findFirst({ where: { userId, rangeId: range.id }, select: { id: true } }),
    sourceBaselines(),
  ]);

  type Acc = {
    colour: FilamentRangeColour;
    weights: Map<string, number>;
    first: { sourceId: string; firstSeenAt: Date } | null;
  };
  const byName = new Map<string, Acc>();
  for (const p of products) {
    for (const v of p.variants) {
      let acc = byName.get(p.name);
      if (!acc) {
        acc = {
          colour: { name: p.name, colorHex: null, owned: false, isNew: false, discontinued: true, sizes: [] },
          weights: new Map(),
          first: null,
        };
        byName.set(p.name, acc);
      }
      const isOwned = owned.has(v.id);
      const discontinued = v.status === "DISCONTINUED" || p.status === "DISCONTINUED";
      acc.colour.sizes.push({ variantId: v.id, label: v.label ?? "Spool", discontinued, owned: isOwned });
      acc.weights.set(v.id, v.netWeightG ?? Number.MAX_SAFE_INTEGER);
      acc.colour.colorHex ??= v.colorHex;
      acc.colour.owned ||= isOwned;
      acc.colour.discontinued &&= discontinued;
      const rec = v.sourceRecords[0];
      if (rec && (!acc.first || rec.firstSeenAt.getTime() < acc.first.firstSeenAt.getTime())) acc.first = rec;
    }
  }

  const colours = [...byName.values()].map(({ colour, weights, first }) => ({
    ...colour,
    sizes: dedupeFilamentSizes(colour.sizes).sort(
      (a, b) => weights.get(a.variantId)! - weights.get(b.variantId)! || a.label.localeCompare(b.label),
    ),
    isNew: first ? isNewRelease(first.firstSeenAt, baselines.get(first.sourceId) ?? null, now) : false,
  }));

  return {
    rangeId: range.id,
    rangeName: range.name,
    brandName: range.brand.name,
    discontinued: range.discontinued,
    followed: !!follow,
    owned: colours.filter((c) => c.owned).length,
    total: colours.length,
    colours,
  };
}
