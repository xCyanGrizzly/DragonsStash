-- Catalogue v2: global catalogue tables + optional Paint → variant link.
-- Additive only: new enums/tables, two nullable columns on "Paint".

-- CreateEnum
CREATE TYPE "CatalogueKind" AS ENUM ('PAINT', 'FILAMENT', 'RESIN', 'SUPPLY');

-- CreateEnum
CREATE TYPE "CatalogueStatus" AS ENUM ('ACTIVE', 'DISCONTINUED', 'UNLISTED');

-- CreateEnum
CREATE TYPE "CatalogueSyncStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "Paint" ADD COLUMN     "catalogueLinkDismissedAt" TIMESTAMP(3),
ADD COLUMN     "catalogueVariantId" TEXT;

-- CreateTable
CREATE TABLE "catalogue_sources" (
    "id" TEXT NOT NULL,
    "key" VARCHAR(64) NOT NULL,
    "name" VARCHAR(128) NOT NULL,
    "homepage" VARCHAR(512),
    "license" VARCHAR(64) NOT NULL,
    "attribution" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalogue_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_brands" (
    "id" TEXT NOT NULL,
    "slug" VARCHAR(64) NOT NULL,
    "name" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalogue_brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_ranges" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "kind" "CatalogueKind" NOT NULL,
    "slug" VARCHAR(96) NOT NULL,
    "name" VARCHAR(128) NOT NULL,
    "line" VARCHAR(64),
    "format" VARCHAR(32),
    "discontinued" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_ranges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_products" (
    "id" TEXT NOT NULL,
    "kind" "CatalogueKind" NOT NULL,
    "brandId" TEXT NOT NULL,
    "rangeId" TEXT,
    "name" VARCHAR(160) NOT NULL,
    "status" "CatalogueStatus" NOT NULL DEFAULT 'ACTIVE',
    "paintType" VARCHAR(16),
    "metallic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalogue_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_variants" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "label" VARCHAR(128),
    "code" VARCHAR(64),
    "gtin" VARCHAR(14),
    "colorHex" VARCHAR(7),
    "volumeMl" DOUBLE PRECISION,
    "netWeightG" DOUBLE PRECISION,
    "status" "CatalogueStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_source_records" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "externalId" VARCHAR(191) NOT NULL,
    "variantId" TEXT NOT NULL,
    "contentHash" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "missingSince" TIMESTAMP(3),

    CONSTRAINT "catalogue_source_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_sync_runs" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "status" "CatalogueSyncStatus" NOT NULL DEFAULT 'RUNNING',
    "trigger" VARCHAR(16) NOT NULL,
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "upstreamRef" VARCHAR(64),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "created" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "unchanged" INTEGER NOT NULL DEFAULT 0,
    "unlisted" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,

    CONSTRAINT "catalogue_sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_sources_key_key" ON "catalogue_sources"("key");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_brands_slug_key" ON "catalogue_brands"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "product_ranges_brandId_kind_slug_key" ON "product_ranges"("brandId", "kind", "slug");

-- CreateIndex
CREATE INDEX "catalogue_products_kind_brandId_idx" ON "catalogue_products"("kind", "brandId");

-- CreateIndex
CREATE INDEX "catalogue_products_rangeId_idx" ON "catalogue_products"("rangeId");

-- CreateIndex
CREATE INDEX "catalogue_products_name_idx" ON "catalogue_products"("name");

-- CreateIndex
CREATE INDEX "product_variants_productId_idx" ON "product_variants"("productId");

-- CreateIndex
CREATE INDEX "product_variants_gtin_idx" ON "product_variants"("gtin");

-- CreateIndex
CREATE INDEX "catalogue_source_records_variantId_idx" ON "catalogue_source_records"("variantId");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_source_records_sourceId_externalId_key" ON "catalogue_source_records"("sourceId", "externalId");

-- CreateIndex
CREATE INDEX "catalogue_sync_runs_sourceId_startedAt_idx" ON "catalogue_sync_runs"("sourceId", "startedAt");

-- CreateIndex
CREATE INDEX "catalogue_sync_runs_status_idx" ON "catalogue_sync_runs"("status");

-- CreateIndex
CREATE INDEX "Paint_catalogueVariantId_idx" ON "Paint"("catalogueVariantId");

-- AddForeignKey
ALTER TABLE "Paint" ADD CONSTRAINT "Paint_catalogueVariantId_fkey" FOREIGN KEY ("catalogueVariantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_ranges" ADD CONSTRAINT "product_ranges_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "catalogue_brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_products" ADD CONSTRAINT "catalogue_products_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "catalogue_brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_products" ADD CONSTRAINT "catalogue_products_rangeId_fkey" FOREIGN KEY ("rangeId") REFERENCES "product_ranges"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_productId_fkey" FOREIGN KEY ("productId") REFERENCES "catalogue_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_source_records" ADD CONSTRAINT "catalogue_source_records_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "catalogue_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_source_records" ADD CONSTRAINT "catalogue_source_records_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_sync_runs" ADD CONSTRAINT "catalogue_sync_runs_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "catalogue_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
