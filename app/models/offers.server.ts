import type { Offer } from "@prisma/client";
import db from "../db.server";
import { getSettings } from "./settings.server";
import { parseExcludedProducts, parseStrings } from "../lib/edit-rules";
import { conditionsMatch, parseConditions, parseMarkets, parseModules } from "../lib/strategy-config";
import { parseProductDiscounts } from "../lib/strategy-globals";
import { routeThroughTest, settleTests } from "./split-tests.server";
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
export async function offerStats(shop: string, since?: Date) {
  const rows = await db.offerEvent.groupBy({
    by: ["offerId", "type"],
    where: { shop, ...(since ? { createdAt: { gte: since } } : {}) },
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
}

/**
 * Picks the best live strategy for a purchase (highest priority first) and the
 * product to offer from it: the first module that isn't already in the order
 * and isn't excluded. The returned offer carries that product and the
 * discount to use (the strategy's own, else a product-specific or global one).
 */
export async function matchOffer(shop: string, ctx: PurchaseContext) {
  const found = await matchStrategy(shop, ctx, "POST_PURCHASE");
  if (!found) return null;
  const { strategy: o, picks } = found;
  const pick = picks[0];
  const rule = resolveDiscount(o, pick.productId, found.settings);
  return {
    ...o,
    productId: pick.productId,
    variantId: pick.variantId,
    productTitle: pick.title,
    productImage: pick.image,
    ...rule,
  };
}

/**
 * The live strategy for a placement (highest priority first) that matches
 * the order - markets, customer filters, split tests - with every product it
 * can still offer (not already in the order, not excluded), in module order.
 */
export async function matchStrategy(shop: string, ctx: PurchaseContext, placement: "POST_PURCHASE" | "THANK_YOU" | "ORDER_STATUS") {
  const settings = await getSettings(shop);
  // Settings → Post-Purchase Editing: no upsells for these countries.
  const noCountry = parseStrings(settings.noEditCountries).map((c) => c.toUpperCase());
  if (ctx.countryCode && noCountry.includes(ctx.countryCode.toUpperCase())) return null;
  const excluded = new Set(parseExcludedProducts(settings.productExclusions).map((p) => p.id));
  const now = new Date();

  const offers = await db.offer.findMany({
    where: {
      shop,
      placements: { contains: placement },
      OR: [{ status: "ACTIVE" }, { status: "SCHEDULED", startsAt: { lte: now } }],
      AND: [{ OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
    },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
  });

  // Automatic split test winners that are due.
  settleTests(shop).catch((e) => console.error("split test settle", e));

  // Modules that aren't already in the order and aren't excluded.
  const pickFrom = (o: Offer) => {
    const modules = parseModules(o.modules);
    const candidates = modules.length
      ? modules
      : o.productId
        ? [{ productId: o.productId, variantId: o.variantId, title: o.productTitle, image: o.productImage, price: 0 }]
        : [];
    return candidates.filter((m) => m.variantId && !ctx.productIds.includes(m.productId) && !excluded.has(m.productId));
  };

  for (const strategy of offers) {
    const markets = parseMarkets(strategy.market);
    // Market-limited strategies need a known shipping country inside the market.
    if (markets.length && (!ctx.countryCode || !markets.includes(ctx.countryCode.toUpperCase()))) continue;
    if (!conditionsMatch(parseConditions(strategy.conditions), ctx)) continue;
    if (!pickFrom(strategy).length) continue;

    // Split test: this order may see Variant B, or nothing (holdout).
    const routed = await routeThroughTest(shop, strategy, ctx);
    if (routed === "HOLDOUT") return null;
    const o = routed ?? strategy;
    const picks = pickFrom(o);
    if (!picks.length) return null;
    return { strategy: o, picks, settings };
  }
  return null;
}

/**
 * The discount that applies when `productId` is added from strategy `o`:
 * the strategy's own, else a product-specific one, else the global one
 * (Strategies → Global Settings).
 */
export function resolveDiscount(
  o: Pick<Offer, "discountType" | "discountValue" | "stackWithSale" | "buyQty" | "getQty" | "getPercent">,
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
  const specific = parseProductDiscounts(settings.productDiscounts).find((p) => p.id === productId);
  const pct = specific?.percent ?? settings.globalDiscount ?? 0;
  return pct > 0 ? { ...own, discountType: "PERCENTAGE", discountValue: Math.min(100, pct), stackWithSale: false } : own;
}

/**
 * Same rule as matchOffer: active, or scheduled and started, and not ended.
 * `graceMs` lets a customer accept an offer they saw just before it ended.
 */
export function isLive(o: Pick<Offer, "status" | "startsAt" | "endsAt">, now = new Date(), graceMs = 0) {
  const started = o.status === "ACTIVE" || (o.status === "SCHEDULED" && !!o.startsAt && o.startsAt <= now);
  return started && (!o.endsAt || o.endsAt.getTime() + graceMs > now.getTime());
}

export const gidToId = (gid: string) => gid.split("/").pop() ?? gid;
