import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getShowcaseByUserId } from "@/data/showcase.queries";
import { ShowcaseView } from "@/components/showcase/showcase-view";
import { ReserveButton } from "../_components/reserve-button";

export const dynamic = "force-dynamic";

export default async function UserShowcasePage({ params }: { params: Promise<{ userId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { userId } = await params;

  const data = await getShowcaseByUserId(userId, session.user.id);
  if (!data) notFound();
  const isOwner = data.ownerId === session.user.id;

  return (
    <ShowcaseView
      data={data}
      wishlistAction={isOwner ? undefined : (item) => (
        <ReserveButton itemId={item.id} reserved={item.reserved} reservedByViewer={item.reservedByViewer} />
      )}
    />
  );
}
