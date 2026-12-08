-- AlterTable
ALTER TABLE "Offer" ADD COLUMN "checkoutDiscountId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Offer" ADD COLUMN "checkoutDiscountCode" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Offer" ADD COLUMN "checkoutDiscountKey" TEXT NOT NULL DEFAULT '';
