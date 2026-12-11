-- AlterTable
ALTER TABLE "Filament" ADD COLUMN     "catalogueVariantId" TEXT;

-- CreateIndex
CREATE INDEX "Filament_catalogueVariantId_idx" ON "Filament"("catalogueVariantId");

-- AddForeignKey
ALTER TABLE "Filament" ADD CONSTRAINT "Filament_catalogueVariantId_fkey" FOREIGN KEY ("catalogueVariantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
