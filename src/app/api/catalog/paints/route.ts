import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import type { CatalogBrand, CatalogItem, CatalogResponse } from "@/types/catalog.types";
import { searchCataloguePaints } from "@/data/catalogue.queries";
import { normaliseBrand } from "@/lib/catalogue/match";
import { CATALOG_DISPLAY_LIMIT } from "@/lib/catalogue/count-label";
// Bundled legacy list (Arcturus snapshot). Still used for brands Paintdex does not cover.
import paintsData from "@/data/catalog/paints.json";

export const dynamic = "force-dynamic";

const legacyPaints = (paintsData as CatalogItem[]).map((p) => ({ ...p, legacy: true }));

function filterLegacy(items: CatalogItem[], brand?: string, search?: string) {
  let out = items;
  if (brand) out = out.filter((p) => p.brand.toLowerCase() === brand.toLowerCase());
  if (search && search.length >= 2) {
    const s = search.toLowerCase();
    out = out.filter(
      (p) =>
        p.name.toLowerCase().includes(s) ||
        p.brand.toLowerCase().includes(s) ||
        (p.line && p.line.toLowerCase().includes(s)) ||
        (p.productCode && p.productCode.toLowerCase().includes(s)),
    );
  }
  return out;
}

function brandSummary(items: CatalogItem[]): CatalogBrand[] {
  const counts = new Map<string, number>();
  for (const p of items) counts.set(p.brand, (counts.get(p.brand) ?? 0) + 1);
  return [...counts].map(([name, itemCount]) => ({
    id: `legacy_${name.toLowerCase().replace(/[^a-z0-9]/g, "_")}`,
    name,
    type: "paint" as const,
    itemCount,
  }));
}

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const brand = req.nextUrl.searchParams.get("brand")?.slice(0, 128) || undefined;
  const search = req.nextUrl.searchParams.get("search")?.slice(0, 100) || undefined;

  const db = await searchCataloguePaints(session.user.id, { brand, search, limit: CATALOG_DISPLAY_LIMIT });
  if (!db) {
    const matches = filterLegacy(legacyPaints, brand, search);
    const response: CatalogResponse = {
      items: matches.slice(0, CATALOG_DISPLAY_LIMIT),
      brands: brandSummary(legacyPaints).sort((a, b) => a.name.localeCompare(b.name)),
      total: matches.length,
    };
    return NextResponse.json(response);
  }

  // Keep legacy coverage only for brands the catalogue does not have.
  const covered = new Set(db.brands.map((b) => normaliseBrand(b.name)));
  const uncovered = legacyPaints.filter((p) => !covered.has(normaliseBrand(p.brand)));
  const legacyItems = filterLegacy(uncovered, brand, search);

  const response: CatalogResponse = {
    items: [...db.items, ...legacyItems].slice(0, CATALOG_DISPLAY_LIMIT),
    brands: [...db.brands, ...brandSummary(uncovered)].sort((a, b) => a.name.localeCompare(b.name)),
    total: db.total + legacyItems.length,
  };
  return NextResponse.json(response);
}
