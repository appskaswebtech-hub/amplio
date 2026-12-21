import type { Offer } from "@prisma/client";
import db from "../db.server";
import { getSettings } from "./settings.server";
import { parseExcludedProducts, parseStrings } from "../lib/edit-rules";
import {
  conditionsMatch,
  marketMatches,
  parseConditions,
  parseMarkets,
  parseModules,
  parseRules,
  segmentIdsOf,
  CUSTOMER_FILTERS,
  FACT_FILTERS,
  type Condition,
  type CustomerFacts,
  type OfferModule,
  type OrderFacts,
  type RuleKind,
} from "../lib/strategy-config";
import {
  customerFacts,
  orderFacts,
  resolveRules,
} from "../lib/strategy-rules.server";
import { parseProductDiscounts } from "../lib/strategy-globals";
import { placementFilter, type Placement } from "../lib/strategies";
import { routeThroughTest, settleTests } from "./split-tests.server";
import { parseFreeShipping, thresholdFor } from "../lib/free-shipping";
import {
  bestSellerIds,
  loadUpsellProducts,
} from "../lib/thank-you-upsell.server";
export { discountedPrice } from "../lib/shared";

export type { Offer };

export async function listOffers(shop: string) {
  const offers = await db.offer.findMany({
    where: { shop },
    orderBy: [{ active: "desc" }, { priority: "desc" }, { createdAt: "desc" }],
  });
  const stats = await offerStats(shop);
  return offers.map((o) => ({ ...o, stats: stats[o.id] ?? emptyStats() }));
}

export function emptyStats() {
  return { views: 0, accepts: 0, declines: 0, revenue: 0, conversion: 0 };
}

/** Views / accepts / declines / revenue per offer, optionally since a date. */
export async function offerStats(shop: string, since?: Date, until?: Date) {
  const rows = await db.offerEvent.groupBy({
    by: ["offerId", "type"],
    where: {
      shop,
      ...(since || until
        ? {
            createdAt: {
              ...(since ? { gte: since } : {}),
              ...(until ? { lt: until } : {}),
            },
          }
        : {}),
    },
    _count: { _all: true },
    _sum: { revenue: true },
  });
  const out: Record<string, ReturnType<typeof emptyStats>> = {};
  for (const r of rows) {
    const s = (out[r.offerId] ??= emptyStats());
    if (r.type === "VIEW") s.views += r._count._all;
    if (r.type === "ACCEPT") {
      s.accepts += r._count._all;
      s.revenue += r._sum.revenue ?? 0;
    }
    if (r.type === "DECLINE") s.declines += r._count._all;
  }
  for (const s of Object.values(out)) {
    s.conversion = s.views ? (s.accepts / s.views) * 100 : 0;
  }
  return out;
}

export interface PurchaseContext {
  productIds: string[]; // product GIDs in the initial purchase
  total: number;
  countryCode?: string | null; // shipping country, for market targeting
  referenceId?: string | null; // checkout reference, keeps split test groups stable
  customerRef?: string | null; // numeric customer id: "Product Offer Behavior" remembers what they saw
  currencyCode?: string | null; // order currency, for the free-shipping threshold
  recentIds?: string[]; // product GIDs the shopper viewed (Recently Viewed rule)
  variantIds?: string[]; // variant GIDs in the order, when known (filters on sizes/colours)
  quantities?: Record<string, number>; // units per product GID, when known (quantity filters)
  discountCodes?: string[]; // codes used on the order, when known (Discount Code Used filter)
  orderTags?: string[]; // tags on the placed order (Order tags filter)
  attributes?: Array<{ key: string; value: string | null }>; // order attributes (Cart attribute filter)
  subscription?: boolean; // a line has a selling plan (Subscription in cart filter)
  placed?: boolean; // the order exists, so the customer's order count includes it (First order filter)
  firstName?: string | null; // the customer's first name, for the {first_name} message variable
  subtotal?: number; // placed order: line items before shipping and taxes, store currency (Rewards bar)
  shopperCurrency?: string | null; // the currency the shopper pays in, when it isn't currencyCode (Rewards bar)
  device?: "MOBILE" | "DESKTOP"; // the shopper's device (content blocks' "Show on")
}

/** A product a strategy can offer. `freeShipping` = found by "Any product" to reach free shipping (no strategy discount). */
export type OfferPick = OfferModule & {
  freeShipping?: boolean;
  rule?: RuleKind;
};

/**
 * The live strategy for a placement (highest priority first) that matches
 * the order - markets, customer filters, split tests - with every product it
 * can still offer (not already in the order, not excluded), in module order.
 */
export async function matchStrategy(
  shop: string,
  ctx: PurchaseContext,
  placement: Placement,
) {
  const settings = await getSettings(shop);
  // Settings → Post-Purchase Editing: no upsells for these countries.
  const noCountry = parseStrings(settings.noEditCountries).map((c) =>
    c.toUpperCase(),
  );
  if (ctx.countryCode && noCountry.includes(ctx.countryCode.toUpperCase()))
    return null;
  const excluded = new Set(
    parseExcludedProducts(settings.productExclusions).map((p) => p.id),
  );
  const now = new Date();

  const offers = await db.offer.findMany({
    where: {
      shop,
      placements: placementFilter(placement),
      OR: [
        { status: "ACTIVE" },
        { status: "SCHEDULED", startsAt: { lte: now } },
      ],
      AND: [{ OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
    },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
  });

  // Automatic split test winners that are due.
  settleTests(shop).catch((e) => console.error("split test settle", e));

  // Modules that aren't already in the order and aren't excluded, then the
  // products the strategy's rules pick for this order. Once per strategy.
  const picked = new Map<string, Promise<OfferPick[]>>();
  const pickFrom = (o: Offer) => {
    let p = picked.get(o.id);
    if (!p) {
      p = picksOf(o);
      picked.set(o.id, p);
    }
    return p;
  };
  const picksOf = async (o: Offer): Promise<OfferPick[]> => {
    const modules = parseModules(o.modules);
    const candidates = modules.length
      ? modules
      : o.productId
        ? [
            {
              productId: o.productId,
              variantId: o.variantId,
              title: o.productTitle,
              image: o.productImage,
              price: 0,
            },
          ]
        : [];
    const fixed: OfferPick[] = candidates.filter(
      (m) =>
        m.variantId &&
        !ctx.productIds.includes(m.productId) &&
        !excluded.has(m.productId),
    );
    const rules = parseRules(o.modules);
    if (!rules.length) return fixed;
    const ruled = await resolveRules(shop, rules, ctx, placement);
    const ids = new Set(fixed.map((m) => m.productId));
    return [
      ...fixed,
      ...ruled.filter(
        (m) =>
          !ids.has(m.productId) &&
          !excluded.has(m.productId) &&
          // "Upsell Products from Cart" offers what was just bought; the rest never do.
          (m.rule === "CART" || !ctx.productIds.includes(m.productId)),
      ),
    ];
  };

  // Product Offer Behavior: products this customer was already shown, per strategy.
  const seenBy = async (offerId: string) => {
    if (!ctx.customerRef) return new Set<string>();
    const rows = await db.offerEvent.findMany({
      // Views from this same order don't count (the page may reload, or the customer adds one).
      where: {
        shop,
        offerId,
        type: "VIEW",
        customerRef: ctx.customerRef,
        ...(ctx.referenceId ? { NOT: { orderRef: ctx.referenceId } } : {}),
      },
      select: { productIds: true },
      take: 200,
    });
    return new Set(
      rows.flatMap((r) => r.productIds.split(",").filter(Boolean)),
    );
  };

  // Tags, types and collections of the order's products: looked up once, if a filter needs them.
  let facts: Promise<OrderFacts | null> | null = null;
  const factsFor = (conditions: Condition[]) =>
    conditions.some((c) => FACT_FILTERS.includes(c.type))
      ? (facts ??= orderFacts(shop, ctx.productIds).catch((e) => {
          console.error("strategy order facts", e);
          return null;
        }))
      : null;

  // The shopper's tags, order count and segments: looked up once, if a filter needs them.
  const segmentIds = segmentIdsOf(
    offers.flatMap((o) => parseConditions(o.conditions)),
  );
  let customer: Promise<CustomerFacts | null> | null = null;
  const customerFor = (conditions: Condition[]) =>
    conditions.some((c) => CUSTOMER_FILTERS.includes(c.type))
      ? (customer ??= customerFacts(shop, ctx.customerRef, segmentIds).catch(
          (e) => {
            console.error("strategy customer facts", e);
            return null;
          },
        ))
      : null;

  for (const strategy of offers) {
    // Market-limited strategies need a known shipping country inside the market.
    if (!marketMatches(parseMarkets(strategy.market), ctx.countryCode))
      continue;
    const conditions = parseConditions(strategy.conditions);
    if (
      !conditionsMatch(
        conditions,
        ctx,
        await factsFor(conditions),
        await customerFor(conditions),
      )
    )
      continue;
    if (!(await pickFrom(strategy)).length) continue;

    // Split test: this order may see Variant B, or nothing (holdout).
    const routed = await routeThroughTest(shop, strategy, ctx);
    if (routed === "HOLDOUT") return null;
    let o = routed ?? strategy;
    let picks: OfferPick[] = await pickFrom(o);
    if (!picks.length) return null;

    // Not-yet-seen products first. Once all were shown: re-show, fallback or nothing.
    const seen = await seenBy(o.id);
    const unseen = picks.filter((p) => !seen.has(p.productId));
    if (unseen.length) {
      picks = [...unseen, ...picks.filter((p) => seen.has(p.productId))];
    } else if (o.offerBehavior === "NONE") {
      continue;
    } else if (o.offerBehavior === "FALLBACK") {
      const fallback = o.fallbackOfferId
        ? await db.offer.findFirst({
            where: {
              id: o.fallbackOfferId,
              shop,
              placements: placementFilter(placement),
            },
          })
        : null;
      const fallbackPicks =
        fallback && isLive(fallback, now) ? await pickFrom(fallback) : [];
      if (!fallback || !fallbackPicks.length) continue;
      o = fallback;
      picks = fallbackPicks;
    }

    picks = await freeShippingFirst(
      shop,
      o,
      picks,
      ctx,
      settings.freeShipping,
      excluded,
    );
    return { strategy: o, picks, settings };
  }
  return null;
}

/**
 * Free Shipping Product Selection: when the order is below the free-shipping
 * threshold (Settings → Checkout), put first the cheapest product that
 * reaches it - from the modules ("Only selected products"), or from the
 * modules and the best sellers ("Any product"). Otherwise the order stays.
 */
async function freeShippingFirst(
  shop: string,
  o: Offer,
  picks: OfferPick[],
  ctx: PurchaseContext,
  freeShippingJson: string,
  excluded: Set<string>,
): Promise<OfferPick[]> {
  if (!ctx.countryCode || !ctx.currencyCode) return picks;
  const threshold = thresholdFor(
    parseFreeShipping(freeShippingJson),
    ctx.countryCode,
    ctx.currencyCode,
  );
  if (threshold === null || ctx.total >= threshold) return picks;
  const gap = threshold - ctx.total;

  const fills = (p: { price: number }) => p.price >= gap;
  let best =
    picks
      .filter((p) => p.price > 0 && fills(p))
      .sort((a, b) => a.price - b.price)[0] ?? null;

  if (o.freeShippingPick === "ANY") {
    const skip = new Set([
      ...picks.map((p) => p.productId),
      ...ctx.productIds,
      ...excluded,
    ]);
    const ids = (
      await bestSellerIds(shop, 12).catch(() => [] as string[])
    ).filter((id) => !skip.has(id));
    const products = await loadUpsellProducts(shop, ids).catch(() => []);
    for (const p of products) {
      const v = p.variants.filter(fills).sort((a, b) => a.price - b.price)[0];
      if (v && (!best || v.price < best.price)) {
        best = {
          productId: p.id,
          variantId: `gid://shopify/ProductVariant/${v.id}`,
          title: p.title,
          image: p.image,
          price: v.price,
          freeShipping: true,
        };
      }
    }
  }
  if (!best) return picks;
  const chosen = best;
  return [chosen, ...picks.filter((p) => p.productId !== chosen.productId)];
}

/**
 * The discount that applies when `productId` is added from strategy `o`:
 * the strategy's own, else a product-specific one, else the global one
 * (Strategies → Global Settings).
 */
export function resolveDiscount(
  o: Pick<
    Offer,
    | "discountType"
    | "discountValue"
    | "stackWithSale"
    | "buyQty"
    | "getQty"
    | "getPercent"
  >,
  productId: string,
  settings: { productDiscounts: string; globalDiscount: number | null },
) {
  const own = {
    discountType: o.discountType,
    discountValue: o.discountValue,
    stackWithSale: o.stackWithSale,
    buyQty: o.buyQty,
    getQty: o.getQty,
    getPercent: o.getPercent,
  };
  if (o.discountType === "BUY_X_GET_Y" || o.discountValue > 0) return own;
  const specific = parseProductDiscounts(settings.productDiscounts).find(
    (p) => p.id === productId,
  );
  const pct = specific?.percent ?? settings.globalDiscount ?? 0;
  return pct > 0
    ? {
        ...own,
        discountType: "PERCENTAGE",
        discountValue: Math.min(100, pct),
        stackWithSale: false,
      }
    : own;
}

/**
 * Same rule as matchOffer: active, or scheduled and started, and not ended.
 * `graceMs` lets a customer accept an offer they saw just before it ended.
 */
export function isLive(
  o: Pick<Offer, "status" | "startsAt" | "endsAt">,
  now = new Date(),
  graceMs = 0,
) {
  const started =
    o.status === "ACTIVE" ||
    (o.status === "SCHEDULED" && !!o.startsAt && o.startsAt <= now);
  return started && (!o.endsAt || o.endsAt.getTime() + graceMs > now.getTime());
}

export const gidToId = (gid: string) => gid.split("/").pop() ?? gid;
