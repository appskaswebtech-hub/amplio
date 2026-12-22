-- AlterTable
ALTER TABLE "ShopSettings" ADD COLUMN "slackEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ShopSettings" ADD COLUMN "notifyOnUpsell" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ShopSettings" ADD COLUMN "notifyOnSurvey" BOOLEAN NOT NULL DEFAULT false;
