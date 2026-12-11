import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColourNote } from "@/components/shared/colour-note";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getColourGoals, getExplorerOptions } from "@/data/colour.queries";
import { SPECIALTY_LABELS, matchLabel } from "@/lib/colour/labels";
import { MAX_GOALS } from "@/schemas/colour-goal.schema";
import type { ColourGoalView } from "@/types/colour.types";
import { CataloguePaintRow } from "../_components/catalogue-paint-row";
import { DismissButton } from "../gaps/_components/dismiss-button";
import { GoalCardActions, NewGoalButton } from "./_components/goal-card-actions";
import type { GoalFormGoal } from "./_components/goal-form";

export const dynamic = "force-dynamic";

function toFormGoal(g: ColourGoalView): GoalFormGoal {
  return {
    id: g.id,
    name: g.name,
    note: g.note ?? "",
    preferredBrandIds: g.preferredBrandIds,
    targets: g.targets.map((t) => ({ label: t.label, hex: t.hex, tolerance: t.tolerance, specialtyClass: t.specialtyClass })),
  };
}

export default async function GoalsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const [goals, options] = await Promise.all([getColourGoals(session.user.id), getExplorerOptions()]);
  const brandName = new Map(options.brands.map((b) => [b.id, b.name]));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Colour goals"
        description="Target colours for a scheme or triad. Each target is checked against your paints; uncovered ones get catalogue suggestions."
      >
        <NewGoalButton brands={options.brands} disabled={goals.length >= MAX_GOALS} />
        <Button variant="outline" size="sm" asChild>
          <Link href="/paints">Back to paints</Link>
        </Button>
      </PageHeader>
      <ColourNote />

      {goals.length === 0 ? (
        <p className="text-sm text-muted-foreground">No goals yet. A goal holds up to five target colours, for example a shade, a base and a highlight.</p>
      ) : (
        <div className="space-y-4">
          {goals.map((g) => (
            <Card key={g.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
                <div className="min-w-0">
                  <CardTitle className="text-base">{g.name}</CardTitle>
                  {g.note && <p className="text-xs text-muted-foreground">{g.note}</p>}
                  {g.preferredBrandIds.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      Brands: {g.preferredBrandIds.map((id) => brandName.get(id) ?? "unknown brand").join(", ")}
                    </p>
                  )}
                </div>
                <GoalCardActions goal={toFormGoal(g)} brands={options.brands} hasDismissed={g.targets.some((t) => t.dismissedCount > 0)} />
              </CardHeader>
              <CardContent className="space-y-3">
                {g.targets.map((t) => (
                  <div key={t.id} className="rounded-md border p-2">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <ColorSwatch hex={t.hex} size="md" />
                      <span className="font-medium">{t.label}</span>
                      <Badge variant="outline" className="text-xs">{t.tolerance}</Badge>
                      <Badge variant="outline" className="text-xs">{SPECIALTY_LABELS[t.specialtyClass]}</Badge>
                      {t.covered ? (
                        <span className="text-muted-foreground">
                          Covered by {t.covered.name} ({t.covered.brand}), {matchLabel(t.covered.match)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Not covered</span>
                      )}
                    </div>
                    {!t.covered && (
                      <div className="mt-1 pl-1">
                        {t.suggestions.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            No catalogue paint within this tolerance{g.preferredBrandIds.length ? " from the preferred brands" : ""}.
                            {t.dismissedCount > 0 ? ` ${t.dismissedCount} dismissed.` : ""}
                          </p>
                        ) : (
                          t.suggestions.map((s) => (
                            <CataloguePaintRow key={s.variantId} paint={s} match={s.match} wishlisted={s.wishlisted}>
                              <DismissButton dismissKey={s.dismissKey} label={`Dismiss ${s.name}`} />
                            </CataloguePaintRow>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
