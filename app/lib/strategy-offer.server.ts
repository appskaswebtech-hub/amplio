import db from "../db.server";
import {
  isLive,
  matchStrategy,
  resolveDiscount,
  type OfferPick,
  type PurchaseContext,
} from "../models/offers.server";
import { parseDisplay, parseModules } from "./strategy-config";
import { fillVariables, quantityRange } from "./shared";
import { placementFilter, type Placement } from "./strategies";
import { parseFreeShipping, thresholdFor } from "./free-shipping";
import {
  loadUpsellProducts,
  type UpsellProduct,
} from "./thank-you-upsell.server";
import { recentlyViewed, type CustomerOrder } from "./order-edit.server";
import { prepareContent, resolveContent, type Device } from "./content-blocks.server";
import { acceptLinesJson, cleanAcceptLines, type AcceptLine } from "./analytics-metrics";

export type StrategyPlacement = Exclude<Placement, "POST_PURCHASE">;

/** A product of a strategy offer, with its discount. */
type OfferProduct = UpsellProduct & {
  mixMatch: boolean;
  discountPercent: number;
};

/** Most cards one offer shows once products are split. */
const SPLIT_LIMIT = 24;

/**
 * Group of Products → "Separate offers": a group product whose variants have
 * `option` (e.g. Color) in two or more values becomes one offer per value
 * ("Hydrogen - Red"), with only that value's variants (titled by their other
 * options). It keeps the product id, so adding (by variant), "already bought"
 * and stats work as before; `key` tells the cards apart.
 */
export function splitByOption(
  products: OfferProduct[],
  picks: OfferPick[],
  option: string,
): OfferProduct[] {
  const name = option.trim().toLowerCase();
  const isOption = (o: { name: string }) => o.name.toLowerCase() === name;
  const out: OfferProduct[] = [];
  for (const p of products) {
    const pick = picks.find((x) => x.productId === p.id);
    const values =
      name && pick?.kind === "GROUP"
        ? [
            ...new Set(
              p.variants
                .map((v) => v.options?.find(isOption)?.value)
                .filter((v): v is string => !!v),
            ),
          ]
        : [];
    if (values.length < 2) {
      out.push({ ...p, key: p.id });
      continue;
    }
    for (const value of values) {
      const variants = p.variants
        .filter((v) =>
          v.options?.some((o) => isOption(o) && o.value === value),
        )
        .map((v) => ({
          ...v,
          title: (v.options ?? [])
            .filter((o) => !isOption(o))
            .map((o) => o.value)
            .join(" / "),
        }));
      out.push({
        ...p,
        key: `${p.id}::${value}`,
        title: `${p.title} - ${value}`,
        image: variants.find((v) => v.image)?.image ?? p.image,
        variants,
      });
    }
  }
  return out.slice(0, SPLIT_LIMIT);
}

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
  const priced: OfferProduct[] = products.map((p) => {
    const pick = picks.find((x) => x.productId === p.id);
    // Mix and Match: customers tick several variants and add them together.
    const mixMatch = pick?.kind === "MIX_MATCH";
    // Products found only to reach free shipping get no strategy discount.
    if (pick?.freeShipping) return { ...p, mixMatch, discountPercent: 0 };
    const rule = resolveDiscount(strategy, p.id, settings);
    return {
      ...p,
      mixMatch,
      discountPercent:
        rule.discountType === "PERCENTAGE"
          ? Math.max(0, Math.min(100, rule.discountValue))
          : 0,
    };
  });
  // Message variables ({product_name} …) from the first product offered.
  const first = priced[0];
  const price = first?.variants[0]?.price;
  const vars = {
    product_name: first?.title,
    product_price:
      price != null
        ? (() => {
            try {
              return new Intl.NumberFormat("en", {
                style: "currency",
                currency: ctx.currencyCode || "USD",
              }).format(price);
            } catch {
              return price.toFixed(2);
            }
          })()
        : "",
    discount: first?.discountPercent ? `${Math.round(first.discountPercent)}%` : "",
    first_name: ctx.firstName ?? "",
  };
  const texts = {
    headline: fillVariables(strategy.headline, vars),
    description: fillVariables(strategy.description, vars),
    buttonText: fillVariables(strategy.buttonText, vars),
  };
  // "Separate offers" applies on the Thank you and Order status pages.
  const split =
    (placement === "THANK_YOU" || placement === "ORDER_STATUS") &&
    !!strategy.splitOption.trim();
  return {
    // Texts with their variables filled in.
    strategy: { ...strategy, ...texts },
    freeShippingGap,
    // "Products and content": blocks above the products, and how products show.
    content: await prepareContent(shop, await resolveContent(shop, strategy.content, ctx.device), ctx),
    display: parseDisplay(strategy.display),
    // Quantity picker: where it starts and what it allows ("Shoppers can change it" = display.quantity).
    quantity: quantityRange(strategy, parseDisplay(strategy.display).quantity),
    products: split
      ? splitByOption(priced, picks, strategy.splitOption)
      : priced,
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
  firstName: order.shippingAddress?.firstName ?? null,
  recentIds: recentlyViewed(order),
  variantIds: order.lineItems
    .map((l) => l.variantId)
    .filter((id): id is string => !!id),
  quantities: order.lineItems.reduce<Record<string, number>>((q, l) => {
    if (l.productId) q[l.productId] = (q[l.productId] ?? 0) + l.quantity;
    return q;
  }, {}),
  discountCodes: order.discountCodes,
  orderTags: order.tags,
  attributes: order.attributes,
  subscription: order.lineItems.some((l) => l.subscription),
  placed: true,
  subtotal:
    Math.round(order.lineItems.reduce((n, l) => n + l.price * l.quantity, 0) * 100) / 100,
  shopperCurrency: order.presentmentCurrency,
});

export const strategyOffer = (
  shop: string,
  order: CustomerOrder,
  placement: "THANK_YOU" | "ORDER_STATUS",
  device?: Device,
) => strategyOfferFor(shop, { ...orderContext(order), device }, placement);

/** One VIEW per order and strategy, however often the page reloads. */
/**
 * Views being written right now, per strategy + order. When the thank-you block
 * loads more than once at the same moment (e.g. placed twice), the loads would
 * all miss the "seen" check without this and count one order several times.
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
        // One id per product, also when it's split into several offers.
        productIds: [...new Set(offer.products.map((p) => p.id))].join(","),
      },
    })
    .catch((e) => console.error("strategy view event", e));
}

/**
 * Logs an accepted strategy offer with its revenue, the products bought and the
 * customer (numeric id or GID) and where it was accepted (Analytics: Top Products,
 * Most Recent Upsells, Repeat Purchase Rate).
 */
export async function recordAccept(
  shop: string,
  offerId: string,
  orderRef: string,
  revenue: number,
  orderTotal: number,
  lines: AcceptLine[] = [],
  customer: string | null = null,
  placement: "THANK_YOU" | "ORDER_STATUS" | "CHECKOUT" | "" = "",
) {
  const customerRef = customer ? String(customer).split("/").pop()!.slice(0, 100) : "";
  await db.offerEvent
    .create({
      data: {
        shop,
        offerId,
        type: "ACCEPT",
        orderRef,
        revenue,
        orderTotal,
        lines: acceptLinesJson(cleanAcceptLines(lines)),
        customerRef: /^\d+$/.test(customerRef) ? customerRef : null,
        placement,
      },
    })
    .catch((e) => console.error("strategy accept event", e));
}
