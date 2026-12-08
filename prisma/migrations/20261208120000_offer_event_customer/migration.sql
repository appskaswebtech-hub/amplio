-- AlterTable
ALTER TABLE "OfferEvent" ADD COLUMN "customerRef" TEXT;
ALTER TABLE "OfferEvent" ADD COLUMN "productIds" TEXT NOT NULL DEFAULT '';

-- CreateIndex
CREATE INDEX "OfferEvent_offerId_customerRef_idx" ON "OfferEvent"("offerId", "customerRef");
