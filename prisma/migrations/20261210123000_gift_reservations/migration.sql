-- Round 2: gift reservations on wishlist items (one per item). Additive only.

-- CreateTable
CREATE TABLE "gift_reservations" (
    "id" TEXT NOT NULL,
    "wishlistItemId" TEXT NOT NULL,
    "reserverId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gift_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gift_reservations_wishlistItemId_key" ON "gift_reservations"("wishlistItemId");

-- CreateIndex
CREATE INDEX "gift_reservations_reserverId_idx" ON "gift_reservations"("reserverId");

-- AddForeignKey
ALTER TABLE "gift_reservations" ADD CONSTRAINT "gift_reservations_wishlistItemId_fkey" FOREIGN KEY ("wishlistItemId") REFERENCES "wishlist_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gift_reservations" ADD CONSTRAINT "gift_reservations_reserverId_fkey" FOREIGN KEY ("reserverId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
