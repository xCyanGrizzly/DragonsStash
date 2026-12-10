import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getShowcaseDirectory, getShowcaseSettings } from "@/data/showcase.queries";
import { ShowcaseSettingsCard } from "./_components/showcase-settings";

export const dynamic = "force-dynamic";

export default async function ShowcasePage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const [settings, directory] = await Promise.all([getShowcaseSettings(userId), getShowcaseDirectory(userId)]);
  const others = directory.filter((d) => !d.isSelf);

  return (
    <div className="space-y-6">
      <PageHeader title="Showcase" description="Share your collection read-only." />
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
    </div>
  );
}
