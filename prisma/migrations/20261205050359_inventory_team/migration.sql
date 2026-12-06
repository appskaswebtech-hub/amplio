-- CreateTable
CREATE TABLE "StaffRole" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "role" TEXT NOT NULL,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "StockThreshold" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "threshold" INTEGER NOT NULL
);

-- CreateTable
CREATE TABLE "StockAlert" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "locationName" TEXT NOT NULL DEFAULT '',
    "productTitle" TEXT NOT NULL DEFAULT '',
    "variantTitle" TEXT NOT NULL DEFAULT '',
    "sku" TEXT NOT NULL DEFAULT '',
    "available" INTEGER NOT NULL,
    "threshold" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" DATETIME
);

-- CreateTable
CREATE TABLE "InventorySnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "units" INTEGER NOT NULL,
    "value" REAL NOT NULL,
    "items" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ShopSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "upsellEnabled" BOOLEAN NOT NULL DEFAULT true,
    "thankYouEnabled" BOOLEAN NOT NULL DEFAULT true,
    "surveyEnabled" BOOLEAN NOT NULL DEFAULT true,
    "surveyQuestion" TEXT NOT NULL DEFAULT 'How did you hear about us?',
    "surveyOptions" TEXT NOT NULL DEFAULT '["Instagram","Facebook","Google search","Friend or family","YouTube","Other"]',
    "rewardEnabled" BOOLEAN NOT NULL DEFAULT false,
    "rewardHeading" TEXT NOT NULL DEFAULT 'A gift for your next order',
    "rewardCode" TEXT NOT NULL DEFAULT '',
    "rewardText" TEXT NOT NULL DEFAULT 'Use this code on your next purchase.',
    "recommendEnabled" BOOLEAN NOT NULL DEFAULT false,
    "recommendHeading" TEXT NOT NULL DEFAULT 'You may also like',
    "recommendProductIds" TEXT NOT NULL DEFAULT '[]',
    "tyUpsellEnabled" BOOLEAN NOT NULL DEFAULT false,
    "tyUpsellHeading" TEXT NOT NULL DEFAULT 'Your new order is on the way!',
    "tyUpsellSubheading" TEXT NOT NULL DEFAULT 'Why not add a few more picks?',
    "tyUpsellButtonText" TEXT NOT NULL DEFAULT 'Add to new order',
    "tyUpsellProductIds" TEXT NOT NULL DEFAULT '[]',
    "tyUpsellDiscount" INTEGER NOT NULL DEFAULT 10,
    "tyUpsellDiscountId" TEXT NOT NULL DEFAULT '',
    "tyUpsellDiscountCode" TEXT NOT NULL DEFAULT '',
    "tyUpsellSyncedKey" TEXT NOT NULL DEFAULT '',
    "editEnabled" BOOLEAN NOT NULL DEFAULT true,
    "editWindowMinutes" INTEGER NOT NULL DEFAULT 60,
    "allowAddressChange" BOOLEAN NOT NULL DEFAULT true,
    "allowQuantityChange" BOOLEAN NOT NULL DEFAULT true,
    "allowCancel" BOOLEAN NOT NULL DEFAULT true,
    "lowStockDefault" INTEGER NOT NULL DEFAULT 5,
    "staffDefaultRole" TEXT NOT NULL DEFAULT 'MANAGER',
    "trackingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "trackingHeading" TEXT NOT NULL DEFAULT 'Track your order',
    "brandColor" TEXT NOT NULL DEFAULT '#2563eb',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("allowAddressChange", "allowCancel", "allowQuantityChange", "brandColor", "createdAt", "editEnabled", "editWindowMinutes", "id", "recommendEnabled", "recommendHeading", "recommendProductIds", "rewardCode", "rewardEnabled", "rewardHeading", "rewardText", "shop", "surveyEnabled", "surveyOptions", "surveyQuestion", "thankYouEnabled", "trackingEnabled", "trackingHeading", "tyUpsellButtonText", "tyUpsellDiscount", "tyUpsellDiscountCode", "tyUpsellDiscountId", "tyUpsellEnabled", "tyUpsellHeading", "tyUpsellProductIds", "tyUpsellSubheading", "tyUpsellSyncedKey", "updatedAt", "upsellEnabled") SELECT "allowAddressChange", "allowCancel", "allowQuantityChange", "brandColor", "createdAt", "editEnabled", "editWindowMinutes", "id", "recommendEnabled", "recommendHeading", "recommendProductIds", "rewardCode", "rewardEnabled", "rewardHeading", "rewardText", "shop", "surveyEnabled", "surveyOptions", "surveyQuestion", "thankYouEnabled", "trackingEnabled", "trackingHeading", "tyUpsellButtonText", "tyUpsellDiscount", "tyUpsellDiscountCode", "tyUpsellDiscountId", "tyUpsellEnabled", "tyUpsellHeading", "tyUpsellProductIds", "tyUpsellSubheading", "tyUpsellSyncedKey", "updatedAt", "upsellEnabled" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
CREATE UNIQUE INDEX "ShopSettings_shop_key" ON "ShopSettings"("shop");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "StaffRole_shop_userId_key" ON "StaffRole"("shop", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "StockThreshold_shop_inventoryItemId_key" ON "StockThreshold"("shop", "inventoryItemId");

-- CreateIndex
CREATE INDEX "StockAlert_shop_status_idx" ON "StockAlert"("shop", "status");

-- CreateIndex
CREATE INDEX "StockAlert_shop_inventoryItemId_locationId_idx" ON "StockAlert"("shop", "inventoryItemId", "locationId");

-- CreateIndex
CREATE UNIQUE INDEX "InventorySnapshot_shop_date_key" ON "InventorySnapshot"("shop", "date");
