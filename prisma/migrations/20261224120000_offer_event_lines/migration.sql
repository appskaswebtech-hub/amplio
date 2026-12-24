-- Accepted upsells record the products bought (Analytics: Top Upsell Products, Top Collections).
ALTER TABLE "OfferEvent" ADD COLUMN "lines" TEXT NOT NULL DEFAULT '';
