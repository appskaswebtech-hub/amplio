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
    "endsAt" DATETIME,
    "scheduleTz" TEXT NOT NULL DEFAULT '',
    "buildMode" TEXT NOT NULL DEFAULT 'ADVANCED',
    "conditions" TEXT NOT NULL DEFAULT '[]',
    "modules" TEXT NOT NULL DEFAULT '[]',
    "discountCode" TEXT NOT NULL DEFAULT '',
    "stackWithSale" BOOLEAN NOT NULL DEFAULT false,
    "buyQty" INTEGER NOT NULL DEFAULT 1,
    "getQty" INTEGER NOT NULL DEFAULT 1,
    "getPercent" REAL NOT NULL DEFAULT 100,
    "maxQuantity" INTEGER,
    "offerBehavior" TEXT NOT NULL DEFAULT 'RESHOW',
    "fallbackOfferId" TEXT NOT NULL DEFAULT '',
    "countdownMinutes" INTEGER,
    "productSelection" TEXT NOT NULL DEFAULT 'FIRST',
    "freeShippingPick" TEXT NOT NULL DEFAULT 'ANY',
    "content" TEXT NOT NULL DEFAULT '[]',
    "display" TEXT NOT NULL DEFAULT '{}',
    "checkoutDiscountId" TEXT NOT NULL DEFAULT '',
    "checkoutDiscountCode" TEXT NOT NULL DEFAULT '',
    "checkoutDiscountKey" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Offer" ("active", "buildMode", "buttonText", "buyQty", "checkoutDiscountCode", "checkoutDiscountId", "checkoutDiscountKey", "conditions", "countdownMinutes", "createdAt", "description", "discountCode", "discountType", "discountValue", "endsAt", "fallbackOfferId", "freeShippingPick", "getPercent", "getQty", "headline", "id", "market", "maxQuantity", "minOrderTotal", "modules", "offerBehavior", "placements", "priority", "productId", "productImage", "productSelection", "productTitle", "scheduleTz", "shop", "stackWithSale", "startsAt", "status", "title", "triggerProductIds", "triggerType", "updatedAt", "variantId") SELECT "active", "buildMode", "buttonText", "buyQty", "checkoutDiscountCode", "checkoutDiscountId", "checkoutDiscountKey", "conditions", "countdownMinutes", "createdAt", "description", "discountCode", "discountType", "discountValue", "endsAt", "fallbackOfferId", "freeShippingPick", "getPercent", "getQty", "headline", "id", "market", "maxQuantity", "minOrderTotal", "modules", "offerBehavior", "placements", "priority", "productId", "productImage", "productSelection", "productTitle", "scheduleTz", "shop", "stackWithSale", "startsAt", "status", "title", "triggerProductIds", "triggerType", "updatedAt", "variantId" FROM "Offer";
DROP TABLE "Offer";
ALTER TABLE "new_Offer" RENAME TO "Offer";
CREATE INDEX "Offer_shop_active_idx" ON "Offer"("shop", "active");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
