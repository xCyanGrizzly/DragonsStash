import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { ColorSwatch } from "@/components/shared/color-swatch";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getRangeDetail, type RangeDetailItem } from "@/data/range-progress.queries";
import { FollowButton } from "../_components/follow-button";
import { AddToWishlistButton } from "@/components/shared/add-to-wishlist-button";

export const dynamic = "force-dynamic";

function ItemRow({ item, action }: { item: RangeDetailItem; action?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-1 text-sm">
      {item.colorHex ? <ColorSwatch hex={item.colorHex} size="sm" /> : <div className="h-4 w-4 rounded-sm border border-dashed" />}
      <span className="flex-1 truncate">{item.name}</span>
      {item.code && <span className="text-xs text-muted-foreground">{item.code}</span>}
      {item.isNew && <Badge className="text-xs">New</Badge>}
      {item.status === "DISCONTINUED" && <Badge variant="outline" className="text-xs">Discontinued</Badge>}
      {action}
    </div>
  );
}

export default async function RangeDetailPage({ params }: { params: Promise<{ rangeId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { rangeId } = await params;

  const detail = await getRangeDetail(session.user.id, rangeId);
  if (!detail) notFound();

  const owned = detail.items.filter((i) => i.owned);
  const missing = detail.items.filter((i) => !i.owned);

  return (
    <div className="space-y-6">
      <PageHeader title={detail.rangeName} description={`${detail.brandName} · ${detail.owned} of ${detail.total} owned`}>
        <FollowButton rangeId={detail.rangeId} followed={detail.followed} />
      </PageHeader>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Missing ({missing.length})</CardTitle></CardHeader>
          <CardContent>
            {missing.map((i) => <ItemRow key={i.variantId} item={i} action={<AddToWishlistButton variantId={i.variantId} />} />)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Owned ({owned.length})</CardTitle></CardHeader>
          <CardContent>
            {owned.map((i) => <ItemRow key={i.variantId} item={i} />)}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
