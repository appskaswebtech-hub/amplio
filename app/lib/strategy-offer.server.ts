import db from "../db.server";
import {
  isLive,
  matchStrategy,
  resolveDiscount,
  type PurchaseContext,
} from "../models/offers.server";
import { parseModules } from "./strategy-config";
import { placementFilter, type Placement } from "./strategies";
import { parseFreeShipping, thresholdFor } from "./free-shipping";
import { loadUpsellProducts } from "./thank-you-upsell.server";
import { recentlyViewed, type CustomerOrder } from "./order-edit.server";

export type StrategyPlacement = Exclude<Placement, "POST_PURCHASE">;

/**
 * The upsell strategy for a placement (Strategies → Placement): its texts and
 * products, each with the discount it gets. Null when no strategy applies.
 */
export async function strategyOfferFor(
  shop: string,
  ctx: PurchaseContext,
  placement: StrategyPlacement,
) {
  const found = await matchStrategy(shop, ctx, placement);
  if (!found) return null;
  const { strategy, picks, settings } = found;
  // Amount still missing for free shipping (Settings → Checkout); null if there's no threshold or it's reached.
  const threshold =
    ctx.countryCode && ctx.currencyCode
      ? thresholdFor(
          parseFreeShipping(settings.freeShipping),
          ctx.countryCode,
          ctx.currencyCode,
        )
      : null;
  const freeShippingGap =
    threshold !== null && ctx.total < threshold ? threshold - ctx.total : null;
  const products = await loadUpsellProducts(
    shop,
    picks.map((p) => p.productId),
    // Prices in the customer's market currency.
    ctx.countryCode,
  );
  if (!products.length) return null;
  return {
    strategy,
    freeShippingGap,
    products: products.map((p) => {
      // Products found only to reach free shipping get no strategy discount.
      if (picks.find((x) => x.productId === p.id)?.freeShipping)
        return { ...p, discountPercent: 0 };
      const rule = resolveDiscount(strategy, p.id, settings);
      return {
        ...p,
        discountPercent:
          rule.discountType === "PERCENTAGE"
            ? Math.max(0, Math.min(100, rule.discountValue))
            : 0,
      };
    }),
  };
}

/**
 * Products of the live strategies for a placement. They only show through
 * their strategy (its filters, markets and discount), never as best-seller or
 * recently-viewed fill-ins - else a strategy's "Order total ≥ 700" would seem
 * to be ignored.
 */
export async function strategyProductIds(
  shop: string,
  placement: StrategyPlacement,
) {
  const offers = await db.offer.findMany({
    where: {
      shop,
      placements: placementFilter(placement),
      status: { in: ["ACTIVE", "SCHEDULED"] },
    },
    select: {
      modules: true,
      productId: true,
      status: true,
      startsAt: true,
      endsAt: true,
    },
  });
  const ids = new Set<string>();
  for (const o of offers) {
    if (!isLive(o)) continue;
    for (const m of parseModules(o.modules)) ids.add(m.productId);
    if (o.productId) ids.add(o.productId);
  }
  return ids;
}

/** Purchase context of an existing order. */
export const orderContext = (order: CustomerOrder): PurchaseContext => ({
  productIds: order.lineItems
    .map((l) => l.productId)
    .filter((id): id is string => !!id),
  total: order.total,
  countryCode: order.countryCode,
  referenceId: order.id,
  customerRef: order.customerId
    ? (order.customerId.split("/").pop() ?? null)
    : null,
  currencyCode: order.currency,
  recentIds: recentlyViewed(order),
  variantIds: order.lineItems
    .map((l) => l.variantId)
    .filter((id): id is string => !!id),
  quantities: order.lineItems.reduce<Record<string, number>>((q, l) => {
    if (l.productId) q[l.productId] = (q[l.productId] ?? 0) + l.quantity;
    return q;
  }, {}),
  discountCodes: order.discountCodes,
});

export const strategyOffer = (
  shop: string,
  order: CustomerOrder,
  placement: "THANK_YOU" | "ORDER_STATUS",
) => strategyOfferFor(shop, orderContext(order), placement);

/** One VIEW per order and strategy, however often the page reloads. */
/**
 * Views being written right now, per strategy + order. Several thank-you blocks
 * (thank-you, Complete Your Order, Info Banner) load at the same moment; without
 * this they would all miss the "seen" check and count one order several times.
 */
const viewsInFlight = new Map<string, Promise<void>>();

export function recordView(
  shop: string,
  offer: NonNullable<Awaited<ReturnType<typeof strategyOfferFor>>>,
  orderRef: string,
  orderTotal: number,
  customerRef: string | null,
) {
  const key = `${offer.strategy.id}:${orderRef}`;
  const pending = viewsInFlight.get(key);
  if (pending) return pending;
  const run = writeView(shop, offer, orderRef, orderTotal, customerRef).finally(
    () => viewsInFlight.delete(key),
  );
  viewsInFlight.set(key, run);
  return run;
}

async function writeView(
  shop: string,
  offer: NonNullable<Awaited<ReturnType<typeof strategyOfferFor>>>,
  orderRef: string,
  orderTotal: number,
  customerRef: string | null,
) {
  const seen = await db.offerEvent.findFirst({
    where: { offerId: offer.strategy.id, type: "VIEW", orderRef },
  });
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
export async function recordAccept(
  shop: string,
  offerId: string,
  orderRef: string,
  revenue: number,
  orderTotal: number,
) {
  await db.offerEvent
    .create({
      data: { shop, offerId, type: "ACCEPT", orderRef, revenue, orderTotal },
    })
    .catch((e) => console.error("strategy accept event", e));
}
