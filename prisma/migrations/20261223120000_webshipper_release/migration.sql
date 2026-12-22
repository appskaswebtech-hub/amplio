-- AlterTable
ALTER TABLE "ShopSettings" ADD COLUMN "webshipperReleaseOnClose" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShopSettings" ADD COLUMN "webshipperReleaseSince" DATETIME;
ALTER TABLE "ShopSettings" ADD COLUMN "webshipperReleaseError" TEXT NOT NULL DEFAULT '';
