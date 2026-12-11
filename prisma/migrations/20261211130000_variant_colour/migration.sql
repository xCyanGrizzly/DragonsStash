-- Round 3: colour intelligence. Additive: nullable columns filled by the worker after its next sync
-- (or `npx tsx src/catalogue/cli.ts --fill-colours`), plus one index.

-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "colourComputedFrom" VARCHAR(7),
ADD COLUMN     "colourFamily" VARCHAR(16),
ADD COLUMN     "lightnessBand" VARCHAR(8),
ADD COLUMN     "oklabA" DOUBLE PRECISION,
ADD COLUMN     "oklabB" DOUBLE PRECISION,
ADD COLUMN     "oklabL" DOUBLE PRECISION,
ADD COLUMN     "oklchC" DOUBLE PRECISION,
ADD COLUMN     "oklchH" DOUBLE PRECISION;

-- CreateIndex
CREATE INDEX "product_variants_colourFamily_lightnessBand_idx" ON "product_variants"("colourFamily", "lightnessBand");
