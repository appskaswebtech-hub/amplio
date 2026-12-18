import type { Offer } from "@prisma/client";
import db from "../db.server";
import type { unauthenticated } from "../shopify.server";
import type { DiscountBuyerSelection } from "../types/admin.types";
import { parseModules, parseRules } from "./strategy-config";

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

/**
 * Checkout placement: a cart can't take a per-line discount from an app, so
 * the strategy's discount becomes a Shopify discount code on the strategy's
 * products. The checkout block applies it when the customer adds one.
 * Made on first use, remade when the discount or the products change.
 * Returns the code, or "" when the strategy has no discount.
 */
export async function checkoutDiscountCode(admin: Admin, offer: Offer): Promise<string> {
  const productIds = parseModules(offer.modules).map((m) => m.productId);
  // Store-Wide Discount: the code works on every product.
  const storeWide = parseRules(offer.modules).some((r) => r.rule === "STORE_WIDE");
  const value =
    offer.discountType === "PERCENTAGE" && offer.discountValue > 0
      ? { percentage: Math.min(offer.discountValue, 100) / 100 }
      : offer.discountType === "FIXED_AMOUNT" && offer.discountValue > 0
        ? { discountAmount: { amount: offer.discountValue.toFixed(2), appliesOnEachItem: true } }
        : null;
  // "Combines with" from the strategy. In the key only when changed from the
  // defaults (shipping only), so codes made before this setting aren't remade.
  const combine = `${+offer.combineProduct}${+offer.combineOrder}${+offer.combineShipping}`;
  const wanted =
    value && (storeWide || productIds.length)
      ? `${offer.discountType}|${offer.discountValue}|${storeWide ? "ALL" : [...productIds].sort().join(",")}${combine === "001" ? "" : `|C${combine}`}`
      : "";

  if (wanted === offer.checkoutDiscountKey && (!wanted || offer.checkoutDiscountCode)) return offer.checkoutDiscountCode;

  if (offer.checkoutDiscountId) {
    const res = await admin.graphql(
      `#graphql
      mutation CheckoutStrategyDiscountDelete($id: ID!) {
        discountCodeDelete(id: $id) { deletedCodeDiscountId userErrors { field message } }
      }`,
      { variables: { id: offer.checkoutDiscountId } },
    );
    await res.json(); // already deleted in admin is fine
  }
  if (!wanted || !value) {
    await db.offer.update({ where: { id: offer.id }, data: { checkoutDiscountId: "", checkoutDiscountCode: "", checkoutDiscountKey: "" } });
    return "";
  }

  const base = (offer.discountCode || "UPSELL").toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 20) || "UPSELL";
  const code = `${base}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const res = await admin.graphql(
    `#graphql
    mutation CheckoutStrategyDiscountCreate($discount: DiscountCodeBasicInput!) {
      discountCodeBasicCreate(basicCodeDiscount: $discount) {
        codeDiscountNode { id }
        userErrors { field message }
      }
    }`,
    {
      variables: {
        discount: {
          title: `Amplio checkout upsell: ${offer.title}`.slice(0, 255),
          code,
          startsAt: new Date().toISOString(),
          context: { all: "ALL" as DiscountBuyerSelection },
          customerGets: { value, items: storeWide ? { all: true } : { products: { productsToAdd: productIds } } },
          combinesWith: {
            productDiscounts: offer.combineProduct,
            orderDiscounts: offer.combineOrder,
            shippingDiscounts: offer.combineShipping,
          },
        },
      },
    },
  );
  const { data } = await res.json();
  const id = data?.discountCodeBasicCreate?.codeDiscountNode?.id;
  if (!id) {
    console.error("checkout discount create failed", data?.discountCodeBasicCreate?.userErrors);
    return "";
  }
  await db.offer.update({ where: { id: offer.id }, data: { checkoutDiscountId: id, checkoutDiscountCode: code, checkoutDiscountKey: wanted } });
  return code;
}
