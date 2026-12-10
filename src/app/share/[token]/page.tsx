import { notFound } from "next/navigation";
import { getShowcaseByToken } from "@/data/showcase.queries";
import { ShowcaseView } from "@/components/showcase/showcase-view";
import { SHARE_METADATA } from "@/lib/security/share-headers";

export const dynamic = "force-dynamic";
export const metadata = SHARE_METADATA;

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await getShowcaseByToken(token);
  if (!data) notFound();

  return (
    <main className="mx-auto max-w-5xl p-4 lg:p-6">
      <ShowcaseView data={data} />
      <p className="mt-8 text-xs text-muted-foreground">
        Read-only view shared from Dragon&apos;s Stash. Sign in to reserve a gift.
      </p>
    </main>
  );
}
