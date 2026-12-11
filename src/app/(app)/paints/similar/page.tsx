import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { ColourNote } from "@/components/shared/colour-note";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getSimilarPaints, type SimilarSource } from "@/data/colour.queries";
import { isHexColour } from "@/lib/colour/oklab";
import { SPECIALTY_LABELS, matchLabel } from "@/lib/colour/labels";
import { CataloguePaintRow } from "../_components/catalogue-paint-row";

export const dynamic = "force-dynamic";

interface SimilarPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SimilarPaintsPage({ searchParams }: SimilarPageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const sp = await searchParams;
  const source: SimilarSource | null =
    typeof sp.paint === "string" ? { paintId: sp.paint } : typeof sp.variant === "string" ? { variantId: sp.variant } : null;
  if (!source) notFound();

  const result = await getSimilarPaints(session.user.id, source);
  if (!result) notFound();
  const head = result.source;

  const reason =
    head.specialtyClass === "NONE"
      ? "Varnishes and mediums are not colours, so they are never matched."
      : !isHexColour(head.colorHex)
        ? "This paint has no colour value, so it cannot be matched."
        : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Similar paints"
        description={`${head.name}${head.brandName ? ` · ${head.brandName}` : ""} · ${SPECIALTY_LABELS[head.specialtyClass]}`}
      />
      <div className="flex items-center gap-3">
        {isHexColour(head.colorHex) && <ColorSwatch hex={head.colorHex} size="lg" />}
        <ColourNote />
      </div>

      {reason ? (
        <p className="text-sm text-muted-foreground">{reason}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">In your collection ({result.owned.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {result.owned.length === 0 ? (
                <p className="text-sm text-muted-foreground">None of your paints of this type are within ΔE 0.10.</p>
              ) : (
                result.owned.map((p) => (
                  <div key={p.id} className="flex items-center gap-3 py-1.5 text-sm">
                    <ColorSwatch hex={p.colorHex} size="md" className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{p.name}</p>
                      <p className="truncate text-xs text-muted-foreground">{p.brand}</p>
                    </div>
                    <Badge variant="secondary" className="shrink-0 text-xs">{matchLabel(p)}</Badge>
                    <Button variant="ghost" size="sm" asChild>
                      <Link href={`/paints/similar?paint=${encodeURIComponent(p.id)}`}>Similar</Link>
                    </Button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">From the catalogue ({result.catalogue.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {result.catalogue.length === 0 ? (
                <p className="text-sm text-muted-foreground">No catalogue paint of this type is within ΔE 0.10.</p>
              ) : (
                result.catalogue.map((c) => <CataloguePaintRow key={c.variantId} paint={c} match={c} />)
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
