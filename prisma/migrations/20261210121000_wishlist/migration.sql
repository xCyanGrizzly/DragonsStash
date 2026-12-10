-- Round 2: per-user wishlist. Additive only: one enum, one table.

-- CreateEnum
CREATE TYPE "WishlistPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateTable
CREATE TABLE "wishlist_items" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "CatalogueKind",
    "catalogueVariantId" TEXT,
    "name" VARCHAR(160) NOT NULL,
    "brand" VARCHAR(128),
    "url" VARCHAR(2048),
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "priority" "WishlistPriority" NOT NULL DEFAULT 'MEDIUM',
    "note" VARCHAR(1024),
    "purchasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wishlist_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wishlist_items_userId_idx" ON "wishlist_items"("userId");

-- CreateIndex
CREATE INDEX "wishlist_items_catalogueVariantId_idx" ON "wishlist_items"("catalogueVariantId");

-- AddForeignKey
ALTER TABLE "wishlist_items" ADD CONSTRAINT "wishlist_items_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wishlist_items" ADD CONSTRAINT "wishlist_items_catalogueVariantId_fkey" FOREIGN KEY ("catalogueVariantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
