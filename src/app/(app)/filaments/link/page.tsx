import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { getFilamentLinkSuggestions } from "@/data/catalogue.queries";
import { FilamentLinkReview } from "./_components/filament-link-review";

export const dynamic = "force-dynamic";

export default async function FilamentLinkPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const suggestions = await getFilamentLinkSuggestions(session.user.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Match filaments to the catalogue"
        description="Confirm which catalogue spool each of your filaments is. Suggestions need the same brand, material, colour name, diameter and (when known) weight. Nothing is linked until you choose, and your own names, colours and prices are never changed."
      />
      <FilamentLinkReview suggestions={suggestions} />
    </div>
  );
}
