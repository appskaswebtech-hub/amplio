-- CreateTable
CREATE TABLE "TrackingLookup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "found" BOOLEAN NOT NULL,
    "status" TEXT NOT NULL DEFAULT '',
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
    "tyUpsellCompact" BOOLEAN NOT NULL DEFAULT false,
    "tyUpsellFillBestSellers" BOOLEAN NOT NULL DEFAULT true,
    "editEnabled" BOOLEAN NOT NULL DEFAULT true,
    "editWindowMinutes" INTEGER NOT NULL DEFAULT 60,
    "allowAddressChange" BOOLEAN NOT NULL DEFAULT true,
    "allowQuantityChange" BOOLEAN NOT NULL DEFAULT true,
    "allowCancel" BOOLEAN NOT NULL DEFAULT true,
    "allowContactChange" BOOLEAN NOT NULL DEFAULT true,
    "allowVariantSwap" BOOLEAN NOT NULL DEFAULT true,
    "allowDiscountCode" BOOLEAN NOT NULL DEFAULT false,
    "allowPickupChange" BOOLEAN NOT NULL DEFAULT false,
    "blockOrder" TEXT NOT NULL DEFAULT '[]',
    "discountMaxCredit" REAL,
    "discountMaxPercent" INTEGER,
    "discountExcludedCodes" TEXT NOT NULL DEFAULT '',
    "discountRefundMethod" TEXT NOT NULL DEFAULT 'STORE_CREDIT',
    "cancelGiftCardBonus" REAL,
    "webshipperAccount" TEXT NOT NULL DEFAULT '',
    "webshipperToken" TEXT NOT NULL DEFAULT '',
    "webshipperCheckedAt" DATETIME,
    "thankYouSeenAt" DATETIME,
    "orderStatusSeenAt" DATETIME,
    "welcomeDismissed" BOOLEAN NOT NULL DEFAULT false,
    "supportCostPerEdit" REAL NOT NULL DEFAULT 5,
    "trackingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "trackingHeading" TEXT NOT NULL DEFAULT 'Track your order',
    "brandColor" TEXT NOT NULL DEFAULT '#2563eb',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("allowAddressChange", "allowCancel", "allowContactChange", "allowDiscountCode", "allowPickupChange", "allowQuantityChange", "allowVariantSwap", "blockOrder", "brandColor", "cancelGiftCardBonus", "createdAt", "discountExcludedCodes", "discountMaxCredit", "discountMaxPercent", "discountRefundMethod", "editEnabled", "editWindowMinutes", "id", "orderStatusSeenAt", "recommendEnabled", "recommendHeading", "recommendProductIds", "rewardCode", "rewardEnabled", "rewardHeading", "rewardText", "shop", "surveyEnabled", "surveyOptions", "surveyQuestion", "thankYouEnabled", "thankYouSeenAt", "trackingEnabled", "trackingHeading", "tyUpsellButtonText", "tyUpsellCompact", "tyUpsellDiscount", "tyUpsellDiscountCode", "tyUpsellDiscountId", "tyUpsellEnabled", "tyUpsellFillBestSellers", "tyUpsellHeading", "tyUpsellProductIds", "tyUpsellSubheading", "tyUpsellSyncedKey", "updatedAt", "upsellEnabled", "webshipperAccount", "webshipperCheckedAt", "webshipperToken", "welcomeDismissed") SELECT "allowAddressChange", "allowCancel", "allowContactChange", "allowDiscountCode", "allowPickupChange", "allowQuantityChange", "allowVariantSwap", "blockOrder", "brandColor", "cancelGiftCardBonus", "createdAt", "discountExcludedCodes", "discountMaxCredit", "discountMaxPercent", "discountRefundMethod", "editEnabled", "editWindowMinutes", "id", "orderStatusSeenAt", "recommendEnabled", "recommendHeading", "recommendProductIds", "rewardCode", "rewardEnabled", "rewardHeading", "rewardText", "shop", "surveyEnabled", "surveyOptions", "surveyQuestion", "thankYouEnabled", "thankYouSeenAt", "trackingEnabled", "trackingHeading", "tyUpsellButtonText", "tyUpsellCompact", "tyUpsellDiscount", "tyUpsellDiscountCode", "tyUpsellDiscountId", "tyUpsellEnabled", "tyUpsellFillBestSellers", "tyUpsellHeading", "tyUpsellProductIds", "tyUpsellSubheading", "tyUpsellSyncedKey", "updatedAt", "upsellEnabled", "webshipperAccount", "webshipperCheckedAt", "webshipperToken", "welcomeDismissed" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
CREATE UNIQUE INDEX "ShopSettings_shop_key" ON "ShopSettings"("shop");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "TrackingLookup_shop_createdAt_idx" ON "TrackingLookup"("shop", "createdAt");

