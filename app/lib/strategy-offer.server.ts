import db from "../db.server";
import { matchStrategy, resolveDiscount, type PurchaseContext } from "../models/offers.server";
import { loadUpsellProducts } from "./thank-you-upsell.server";
import type { CustomerOrder } from "./order-edit.server";

export type StrategyPlacement = "THANK_YOU" | "ORDER_STATUS" | "CHECKOUT";

/**
 * The upsell strategy for a placement (Strategies → Placement): its texts and
 * products, each with the discount it gets. Null when no strategy applies.
 */
export async function strategyOfferFor(shop: string, ctx: PurchaseContext, placement: StrategyPlacement) {
  const found = await matchStrategy(shop, ctx, placement);
  if (!found) return null;
  const { strategy, picks, settings } = found;
  const products = await loadUpsellProducts(
    shop,
    picks.map((p) => p.productId),
    // Prices in the customer's market currency.
    ctx.countryCode,
  );
  if (!products.length) return null;
  return {
    strategy,
    products: products.map((p) => {
      // Products found only to reach free shipping get no strategy discount.
      if (picks.find((x) => x.productId === p.id)?.freeShipping) return { ...p, discountPercent: 0 };
      const rule = resolveDiscount(strategy, p.id, settings);
      return { ...p, discountPercent: rule.discountType === "PERCENTAGE" ? Math.max(0, Math.min(100, rule.discountValue)) : 0 };
    }),
  };
}

/** Purchase context of an existing order. */
export const orderContext = (order: CustomerOrder): PurchaseContext => ({
  productIds: order.lineItems.map((l) => l.productId).filter((id): id is string => !!id),
  total: order.total,
  countryCode: order.countryCode,
  referenceId: order.id,
  customerRef: order.customerId ? (order.customerId.split("/").pop() ?? null) : null,
  currencyCode: order.currency,
});

export const strategyOffer = (shop: string, order: CustomerOrder, placement: "THANK_YOU" | "ORDER_STATUS") =>
  strategyOfferFor(shop, orderContext(order), placement);

/** One VIEW per order and strategy, however often the page reloads. */
export async function recordView(
  shop: string,
  offer: NonNullable<Awaited<ReturnType<typeof strategyOfferFor>>>,
  orderRef: string,
  orderTotal: number,
  customerRef: string | null,
) {
  const seen = await db.offerEvent.findFirst({ where: { offerId: offer.strategy.id, type: "VIEW", orderRef } });
  if (seen) return;
  await db.offerEvent
    .create({
      data: {
        shop,
        offerId: offer.strategy.id,
        type: "VIEW",
        orderRef,
        orderTotal,
        customerRef,
        productIds: offer.products.map((p) => p.id).join(","),
      },
    })
    .catch((e) => console.error("strategy view event", e));
}

/** Logs an accepted strategy product with its revenue. */
export async function recordAccept(shop: string, offerId: string, orderRef: string, revenue: number, orderTotal: number) {
  await db.offerEvent
    .create({ data: { shop, offerId, type: "ACCEPT", orderRef, revenue, orderTotal } })
    .catch((e) => console.error("strategy accept event", e));
}
