import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { getWishlist } from "@/data/wishlist.queries";
import { getVendorOptions } from "@/data/vendor.queries";
import { getLocationOptions } from "@/data/location.queries";
import { WishlistView } from "./_components/wishlist-view";

export const dynamic = "force-dynamic";

export default async function WishlistPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const [entries, vendors, locations] = await Promise.all([
    getWishlist(session.user.id),
    getVendorOptions(session.user.id),
    getLocationOptions(session.user.id),
  ]);

  return (
    <div>
      <PageHeader title="Wishlist" description="Things you want. Marking one as bought never adds it to your inventory by itself." />
      <WishlistView entries={entries} vendors={vendors} locations={locations} />
    </div>
  );
}
