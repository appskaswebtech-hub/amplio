-- Custom strategies got the model's default 10% discount; drafts that still carry
-- that untouched default start with no discount.
UPDATE "Offer" SET "discountValue" = 0
WHERE "status" = 'DRAFT'
  AND "discountType" = 'PERCENTAGE'
  AND "discountValue" = 10
  AND "discountCode" = ''
  AND "checkoutDiscountId" = ''
  AND "title" <> 'One Click AOV Booster'
  AND "id" NOT IN (SELECT "variantId" FROM "SplitTest" WHERE "variantId" <> '');
