-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Offer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "headline" TEXT NOT NULL DEFAULT 'Wait! Add this to your order',
    "description" TEXT NOT NULL DEFAULT '',
    "buttonText" TEXT NOT NULL DEFAULT 'Pay now',
    "productId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "productTitle" TEXT NOT NULL,
    "productImage" TEXT,
    "discountType" TEXT NOT NULL DEFAULT 'PERCENTAGE',
    "discountValue" REAL NOT NULL DEFAULT 10,
    "triggerType" TEXT NOT NULL DEFAULT 'ALL',
    "triggerProductIds" TEXT NOT NULL DEFAULT '[]',
    "minOrderTotal" REAL NOT NULL DEFAULT 0,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "placements" TEXT NOT NULL DEFAULT '["POST_PURCHASE"]',
    "market" TEXT NOT NULL DEFAULT 'ALL',
    "startsAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Offer" ("active", "buttonText", "createdAt", "description", "discountType", "discountValue", "headline", "id", "minOrderTotal", "priority", "productId", "productImage", "productTitle", "shop", "title", "triggerProductIds", "triggerType", "updatedAt", "variantId") SELECT "active", "buttonText", "createdAt", "description", "discountType", "discountValue", "headline", "id", "minOrderTotal", "priority", "productId", "productImage", "productTitle", "shop", "title", "triggerProductIds", "triggerType", "updatedAt", "variantId" FROM "Offer";
DROP TABLE "Offer";
ALTER TABLE "new_Offer" RENAME TO "Offer";
CREATE INDEX "Offer_shop_active_idx" ON "Offer"("shop", "active");
CREATE TABLE "new_OfferEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "orderRef" TEXT,
    "revenue" REAL NOT NULL DEFAULT 0,
    "orderTotal" REAL NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OfferEvent_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_OfferEvent" ("createdAt", "id", "offerId", "orderRef", "revenue", "shop", "type") SELECT "createdAt", "id", "offerId", "orderRef", "revenue", "shop", "type" FROM "OfferEvent";
DROP TABLE "OfferEvent";
ALTER TABLE "new_OfferEvent" RENAME TO "OfferEvent";
CREATE INDEX "OfferEvent_shop_type_createdAt_idx" ON "OfferEvent"("shop", "type", "createdAt");
CREATE INDEX "OfferEvent_offerId_idx" ON "OfferEvent"("offerId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;


-- Existing offers: inactive ones become drafts.
UPDATE "Offer" SET "status" = CASE WHEN "active" THEN 'ACTIVE' ELSE 'DRAFT' END;
