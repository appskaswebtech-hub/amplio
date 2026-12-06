-- CreateTable
CREATE TABLE "ShopSettings" (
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
    "editEnabled" BOOLEAN NOT NULL DEFAULT true,
    "editWindowMinutes" INTEGER NOT NULL DEFAULT 60,
    "allowAddressChange" BOOLEAN NOT NULL DEFAULT true,
    "allowQuantityChange" BOOLEAN NOT NULL DEFAULT true,
    "allowCancel" BOOLEAN NOT NULL DEFAULT true,
    "trackingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "trackingHeading" TEXT NOT NULL DEFAULT 'Track your order',
    "brandColor" TEXT NOT NULL DEFAULT '#2563eb',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Offer" (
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "OfferEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "orderRef" TEXT,
    "revenue" REAL NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OfferEvent_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SurveyResponse" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "OrderEditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "details" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopSettings_shop_key" ON "ShopSettings"("shop");

-- CreateIndex
CREATE INDEX "Offer_shop_active_idx" ON "Offer"("shop", "active");

-- CreateIndex
CREATE INDEX "OfferEvent_shop_type_createdAt_idx" ON "OfferEvent"("shop", "type", "createdAt");

-- CreateIndex
CREATE INDEX "OfferEvent_offerId_idx" ON "OfferEvent"("offerId");

-- CreateIndex
CREATE INDEX "SurveyResponse_shop_createdAt_idx" ON "SurveyResponse"("shop", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SurveyResponse_shop_orderId_key" ON "SurveyResponse"("shop", "orderId");

-- CreateIndex
CREATE INDEX "OrderEditLog_shop_createdAt_idx" ON "OrderEditLog"("shop", "createdAt");

