-- Phase 2 tracking: contact form, ratings, invoice downloads, cancellation outcomes,
-- address validation (Analytics cards and their App blocks / Settings).

-- AlterTable
ALTER TABLE "ShopSettings" ADD COLUMN "notifyOnSupport" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ShopSettings" ADD COLUMN "allowSupportMessages" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ShopSettings" ADD COLUMN "supportInboxEmail" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ShopSettings" ADD COLUMN "askEditRating" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ShopSettings" ADD COLUMN "allowInvoiceDownload" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShopSettings" ADD COLUMN "invoiceCompanyNumber" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ShopSettings" ADD COLUMN "invoiceFooter" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ShopSettings" ADD COLUMN "addressValidationEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShopSettings" ADD COLUMN "googleAddressKey" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ShopSettings" ADD COLUMN "addressValidationCountries" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "ShopSettings" ADD COLUMN "addressValidationTag" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "SupportMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "context" TEXT NOT NULL DEFAULT 'GENERAL',
    "source" TEXT NOT NULL,
    "emailed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "EditRating" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT NOT NULL,
    "stars" INTEGER NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "CustomerEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "CancelOutcome" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "outcome" TEXT NOT NULL,
    "customerId" TEXT,
    "email" TEXT,
    "reorderId" TEXT,
    "checkedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AddressCheck" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "suggestion" TEXT NOT NULL DEFAULT '',
    "outcome" TEXT NOT NULL DEFAULT 'PENDING',
    "tagged" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "SupportMessage_shop_createdAt_idx" ON "SupportMessage"("shop", "createdAt");
CREATE INDEX "SupportMessage_shop_orderId_idx" ON "SupportMessage"("shop", "orderId");
CREATE UNIQUE INDEX "EditRating_shop_orderId_key" ON "EditRating"("shop", "orderId");
CREATE INDEX "EditRating_shop_createdAt_idx" ON "EditRating"("shop", "createdAt");
CREATE INDEX "CustomerEvent_shop_type_createdAt_idx" ON "CustomerEvent"("shop", "type", "createdAt");
CREATE INDEX "CancelOutcome_shop_createdAt_idx" ON "CancelOutcome"("shop", "createdAt");
CREATE INDEX "CancelOutcome_outcome_checkedAt_idx" ON "CancelOutcome"("outcome", "checkedAt");
CREATE UNIQUE INDEX "AddressCheck_shop_orderId_key" ON "AddressCheck"("shop", "orderId");
CREATE INDEX "AddressCheck_shop_createdAt_idx" ON "AddressCheck"("shop", "createdAt");
