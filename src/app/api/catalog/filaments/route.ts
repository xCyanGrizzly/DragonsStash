import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import type { CatalogResponse } from "@/types/catalog.types";
import { searchCatalogueFilaments } from "@/data/catalogue.queries";
import { CATALOG_DISPLAY_LIMIT } from "@/lib/catalogue/count-label";

export const dynamic = "force-dynamic";

/** Filament catalogue from Postgres (Open Filament Database import). Empty until the first OFD sync. */
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const brand = req.nextUrl.searchParams.get("brand")?.slice(0, 128) || undefined;
  const search = req.nextUrl.searchParams.get("search")?.slice(0, 100) || undefined;

  const db = await searchCatalogueFilaments(session.user.id, { brand, search, limit: CATALOG_DISPLAY_LIMIT });
  const response: CatalogResponse = { items: db.items, brands: db.brands, total: db.total };
  return NextResponse.json(response);
}
