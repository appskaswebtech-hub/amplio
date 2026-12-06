-- CreateTable
CREATE TABLE "SplitTest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hypothesis" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL DEFAULT 'AB',
    "strategyId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL DEFAULT '',
    "split" INTEGER NOT NULL DEFAULT 50,
    "metric" TEXT NOT NULL DEFAULT 'CONVERSION',
    "winnerMode" TEXT NOT NULL DEFAULT 'MANUAL',
    "winnerDate" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "winner" TEXT NOT NULL DEFAULT '',
    "startedAt" DATETIME,
    "endedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "SplitTest_shop_status_idx" ON "SplitTest"("shop", "status");

