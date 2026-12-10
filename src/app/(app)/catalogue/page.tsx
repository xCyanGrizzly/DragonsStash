import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { getCatalogueSyncOverview } from "@/data/catalogue.queries";
import { CATALOGUE_SYNC_SOURCES } from "@/lib/catalogue/attribution";
import { CatalogueSyncPanel } from "./_components/catalogue-sync-panel";

export const dynamic = "force-dynamic";

export default async function CataloguePage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  if (session.user.role !== "ADMIN") redirect("/dashboard");

  const sources = await getCatalogueSyncOverview();

  return (
    <div className="space-y-6">
      <PageHeader title="Catalogue" description="Shared product catalogue and its sync status" />
      <CatalogueSyncPanel sources={JSON.parse(JSON.stringify(sources))} />
      {CATALOGUE_SYNC_SOURCES.map((s) => (
        <p key={s.key} className="max-w-2xl text-xs text-muted-foreground">{s.attribution}</p>
      ))}
    </div>
  );
}
