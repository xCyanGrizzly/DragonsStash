import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getMyReservations, getShowcaseDirectory, getShowcaseSettings } from "@/data/showcase.queries";
import { ShowcaseSettingsCard } from "./_components/showcase-settings";
import { ReserveButton } from "./_components/reserve-button";

export const dynamic = "force-dynamic";

export default async function ShowcasePage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const [settings, directory, reservations] = await Promise.all([
    getShowcaseSettings(userId),
    getShowcaseDirectory(userId),
    getMyReservations(userId),
  ]);
  const others = directory.filter((d) => !d.isSelf);

  return (
    <div className="space-y-6">
      <PageHeader title="Showcase" description="Let signed-in users see your collection, read-only." />
      <ShowcaseSettingsCard settings={settings} userId={userId} />
      <Card>
        <CardHeader><CardTitle className="text-base">Other showcases</CardTitle></CardHeader>
        <CardContent className="space-y-1">
          {others.length === 0 && <p className="text-sm text-muted-foreground">Nobody else has turned theirs on yet.</p>}
          {others.map((d) => (
            <Link key={d.userId} href={`/showcase/${d.userId}`} className="block text-sm hover:underline">{d.name}</Link>
          ))}
        </CardContent>
      </Card>
      {reservations.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Gifts you reserved</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {reservations.map((r) => (
              <div key={r.wishlistItemId} className="flex items-center gap-2 text-sm">
                <span className="flex-1 truncate">
                  {r.name}{r.brand ? ` · ${r.brand}` : ""} for{" "}
                  <Link href={`/showcase/${r.ownerId}`} className="underline">{r.ownerName}</Link>
                </span>
                <ReserveButton itemId={r.wishlistItemId} reserved reservedByViewer />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
