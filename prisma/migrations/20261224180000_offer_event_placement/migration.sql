-- Accepted upsells record where they were accepted (Analytics: Most Recent Upsells → Placement).
ALTER TABLE "OfferEvent" ADD COLUMN "placement" TEXT NOT NULL DEFAULT '';
