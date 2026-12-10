-- AlterTable
ALTER TABLE "catalogue_products" ADD COLUMN     "material" VARCHAR(32);

-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "diameterMm" DOUBLE PRECISION,
ADD COLUMN     "emptySpoolWeightG" DOUBLE PRECISION;
