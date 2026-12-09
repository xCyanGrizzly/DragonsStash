import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { getPaintLinkSuggestions } from "@/data/catalogue.queries";
import { LinkReview } from "./_components/link-review";

export const dynamic = "force-dynamic";

export default async function PaintLinkPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const suggestions = await getPaintLinkSuggestions(session.user.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Match paints to the catalogue"
        description="Confirm which catalogue paint each of your paints is. Nothing is linked until you choose. Your own names, colours and prices are never changed."
      />
      <LinkReview suggestions={suggestions} />
    </div>
  );
}
