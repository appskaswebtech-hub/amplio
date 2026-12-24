/**
 * Analytics page numbers, computed from what the loader read (Amplio's events and
 * edit logs, plus a few Shopify lookups). Pure and client-safe, so it can be tested
 * without Shopify. Every series is per chart bucket: hourly for a single day, else daily.
 */
import type { SupportCosts, EditTypeKey } from "./support-costs";

// ---------------------------------------------------------------------------
// Products bought with an accepted upsell (OfferEvent.lines)
// ---------------------------------------------------------------------------

/** One product of an accepted upsell: units bought and the revenue they brought. */
export interface AcceptLine {
  id: string; // gid://shopify/Product/…
  units: number;
  revenue: number;
}

const PRODUCT_GID = /^gid:\/\/shopify\/Product\/\d+$/;
const ORDER_GID = /^gid:\/\/shopify\/Order\/\d+$/;
const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Lines sent by an extension (checkout, post-purchase): product GIDs (or bare ids)
 * with sane units and revenue; anything else is dropped. The same product twice is merged.
 */
export function cleanAcceptLines(raw: unknown): AcceptLine[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, AcceptLine>();
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const rawId = String(r.id ?? r.productId ?? "");
    const id = /^\d+$/.test(rawId) ? `gid://shopify/Product/${rawId}` : rawId;
    if (!PRODUCT_GID.test(id)) continue;
    const units = Math.floor(Number(r.units ?? r.quantity));
    const revenue = Number(r.revenue);
    if (!Number.isFinite(units) || units < 1 || units > 1000) continue;
    if (!Number.isFinite(revenue) || revenue < 0 || revenue > 10_000_000) continue;
    const had = byId.get(id);
    byId.set(id, {
      id,
      units: (had?.units ?? 0) + units,
      revenue: cents((had?.revenue ?? 0) + revenue),
    });
  }
  return [...byId.values()];
}

/** The stored column: "" when there are no lines. */
export const acceptLinesJson = (lines: AcceptLine[]) => (lines.length ? JSON.stringify(lines) : "");

/** Lines stored on an ACCEPT event ("" from before they were recorded, or bad JSON → none). */
export function parseAcceptLines(json: string | null | undefined): AcceptLine[] {
  if (!json) return [];
  try {
    return cleanAcceptLines(JSON.parse(json));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface MetricEvent {
  type: string; // VIEW | ACCEPT | DECLINE | HOLDOUT
  revenue: number;
  orderTotal: number;
  orderRef: string | null;
  lines: string;
  /** ACCEPT: THANK_YOU | ORDER_STATUS | CHECKOUT | POST_PURCHASE ("" for older ones). */
  placement?: string;
  createdAt: Date | string;
  offer: { id: string; title: string; productId: string; productTitle: string; productImage: string | null };
}

export interface MetricEdit {
  orderId: string;
  orderName: string;
  action: string;
  details: string;
  createdAt: Date | string;
}

/** Shopify orders placed in one UTC hour ("2026-12-16T14"). */
export interface HourOrders {
  n: number;
  sales: number; // order totals (shop currency)
  nonPos: number; // orders not placed on Point of Sale
}

/** An order customers edited, from Shopify. */
export interface OrderInfo {
  createdAt: string;
  sourceName: string | null;
  total: number;
  /** Shopify's displayFinancialStatus (PAID, PENDING, PARTIALLY_PAID…). */
  financialStatus?: string | null;
}

/** A product from Shopify (title and image as they are today, its collections). */
export interface ProductInfo {
  title: string;
  image: string | null;
  collections: { id: string; title: string }[];
}

export interface AnalyticsInput {
  events: MetricEvent[];
  edits: MetricEdit[];
  ordersPerHour: Record<string, HourOrders>;
  /** Orders edited in the range, by order GID; null when Shopify couldn't be asked. */
  editedOrders: Map<string, OrderInfo> | null;
  /** Products of the top upsells and the recent ones, by product GID; null when Shopify couldn't be asked. */
  products: Map<string, ProductInfo> | null;
  costs: SupportCosts;
  installedAt: Date;
  since: Date;
  until: Date;
  buckets: { keys: string[]; of: (at: Date | string) => string };
}

// ---------------------------------------------------------------------------
// Edit types (Edit Types donut; order and colours of its legend)
// ---------------------------------------------------------------------------

export const EDIT_TYPES = [
  { key: "ADDRESS", label: "Shipping address", color: "#257de0" },
  { key: "VARIANT", label: "Size or colour swap", color: "#6a4ce2" },
  { key: "CONTACT", label: "Contact details", color: "#008a17" },
  { key: "QUANTITY", label: "Quantity", color: "#f2a600" },
  { key: "CANCEL", label: "Cancellation", color: "#f47230" },
  { key: "PRODUCT", label: "Products added", color: "#00b894" },
  { key: "DISCOUNT", label: "Discount codes", color: "#8a8a8a" },
  { key: "BUNDLE", label: "Bundle upgrades", color: "#ee7fac" },
  { key: "GIFT_CARD", label: "Gift card cancellations", color: "#ec4647" },
  { key: "PICKUP", label: "Pickup point changes", color: "#b5b5b5" },
] as const;

/** Edit types with a card of their own (count + chart). */
const COUNTED = ["ADDRESS", "CONTACT", "QUANTITY", "VARIANT", "DISCOUNT", "CANCEL"] as const;
type Counted = (typeof COUNTED)[number];

/** How many products Top Upsell Products ranks (by units), and how many recent upsells show. */
export const TOP_PRODUCTS = 50;
export const RECENT_UPSELLS = 8;

// ---------------------------------------------------------------------------
// Lookups the loader makes before computing
// ---------------------------------------------------------------------------

/** Distinct orders edited in the range (order GIDs), newest edit first, at most `max`. */
export function editedOrderIds(edits: MetricEdit[], max = 1000): string[] {
  const seen = new Set<string>();
  const sorted = [...edits].sort((a, b) => time(b.createdAt) - time(a.createdAt));
  for (const e of sorted) {
    if (ORDER_GID.test(e.orderId)) seen.add(e.orderId);
    if (seen.size >= max) break;
  }
  return [...seen];
}

interface ProductTotal {
  key: string;
  id: string | null; // product GID; null when only the strategy is known
  units: number;
  revenue: number;
  fallbackTitle: string;
  fallbackImage: string | null;
  strategyOnly: boolean;
}

/** Revenue and units per product over the accepted upsells (older ones without lines count once, by strategy). */
function productTotals(events: MetricEvent[]): ProductTotal[] {
  const map = new Map<string, ProductTotal>();
  const add = (key: string, base: Omit<ProductTotal, "units" | "revenue">, units: number, revenue: number) => {
    const p = map.get(key) ?? { ...base, units: 0, revenue: 0 };
    p.units += units;
    p.revenue += revenue;
    map.set(key, p);
  };
  for (const e of events) {
    if (e.type !== "ACCEPT") continue;
    const lines = parseAcceptLines(e.lines);
    if (lines.length) {
      for (const l of lines)
        add(l.id, { key: l.id, id: l.id, fallbackTitle: "", fallbackImage: null, strategyOnly: false }, l.units, l.revenue);
    } else if (PRODUCT_GID.test(e.offer.productId)) {
      // Older single-product offer: the offer's own product.
      add(
        e.offer.productId,
        {
          key: e.offer.productId,
          id: e.offer.productId,
          fallbackTitle: e.offer.productTitle,
          fallbackImage: e.offer.productImage,
          strategyOnly: false,
        },
        1,
        e.revenue,
      );
    } else {
      // Accepted before products were recorded: only the strategy is known.
      add(
        `offer:${e.offer.id}`,
        {
          key: `offer:${e.offer.id}`,
          id: null,
          fallbackTitle: e.offer.title || "Upsell strategy",
          fallbackImage: e.offer.productImage,
          strategyOnly: true,
        },
        1,
        e.revenue,
      );
    }
  }
  return [...map.values()];
}

/** The top products by units, then ranked by revenue. */
function topProducts(events: MetricEvent[]) {
  return productTotals(events)
    .sort((a, b) => b.units - a.units || b.revenue - a.revenue)
    .slice(0, TOP_PRODUCTS)
    .sort((a, b) => b.revenue - a.revenue);
}

/** Accepted upsells with revenue, newest first. */
function recentAccepts(events: MetricEvent[]) {
  return events
    .filter((e) => e.type === "ACCEPT" && e.revenue > 0)
    .sort((a, b) => time(b.createdAt) - time(a.createdAt))
    .slice(0, RECENT_UPSELLS);
}

/** Products to read from Shopify: the top products and those in the recent upsells. */
export function productIdsToLookUp(events: MetricEvent[]): string[] {
  const ids = new Set<string>();
  for (const p of topProducts(events)) if (p.id) ids.add(p.id);
  for (const e of recentAccepts(events)) for (const l of parseAcceptLines(e.lines)) ids.add(l.id);
  return [...ids];
}

// ---------------------------------------------------------------------------
// The numbers
// ---------------------------------------------------------------------------

function time(at: Date | string) {
  return typeof at === "string" ? new Date(at).getTime() : at.getTime();
}
const hourKey = (d: Date) => d.toISOString().slice(0, 13);
const div = (a: number, b: number) => (b ? a / b : 0);

export function computeAnalytics(input: AnalyticsInput) {
  const { events, edits, ordersPerHour, editedOrders, products, costs, buckets } = input;
  const labels = buckets.keys;
  const blank = () => new Map(labels.map((l) => [l, 0]));
  const inc = (m: Map<string, number>, k: string, by = 1) => {
    if (m.has(k)) m.set(k, m.get(k)! + by);
  };
  const series = (f: (l: string) => number) => labels.map((l) => cents(f(l)));

  // Shopify orders per bucket.
  const orders = blank(),
    sales = blank();
  for (const [hour, o] of Object.entries(ordersPerHour)) {
    const b = buckets.of(hour);
    inc(orders, b, o.n);
    inc(sales, b, o.sales);
  }
  const orderTotal = labels.reduce((n, l) => n + orders.get(l)!, 0);
  const salesTotal = labels.reduce((n, l) => n + sales.get(l)!, 0);

  // Upsell events.
  const revenue = blank(),
    accepts = blank(),
    declines = blank(),
    upsellSum = blank(),
    totalSum = blank();
  const upsellOrders = new Map(labels.map((l) => [l, new Set<string>()]));
  const allUpsellOrders = new Set<string>();
  let revenueTotal = 0,
    acceptTotal = 0,
    declineTotal = 0,
    cartSum = 0,
    cartUpsell = 0,
    cartOrders = 0;
  events.forEach((e, i) => {
    const k = buckets.of(e.createdAt);
    if (e.type === "ACCEPT") {
      acceptTotal++;
      revenueTotal += e.revenue;
      inc(revenue, k, e.revenue);
      inc(accepts, k);
      // An accept without an order reference counts as an order of its own.
      const order = e.orderRef || `accept-${i}`;
      allUpsellOrders.add(order);
      upsellOrders.get(k)?.add(order);
      if (e.orderTotal > 0) {
        cartSum += e.orderTotal;
        cartUpsell += e.revenue;
        cartOrders++;
        inc(upsellSum, k, e.revenue);
        inc(totalSum, k, e.orderTotal);
      }
    } else if (e.type === "DECLINE") {
      declineTotal++;
      inc(declines, k);
    }
  });

  // Order edits. Minutes and cost saved per edit type come from Settings → Analytics.
  const typeCost = (action: string) => costs.types[action as EditTypeKey] ?? { on: false, minutes: 0, cost: 0 };
  const editsPer = blank(),
    minutesPer = blank(),
    costPer = blank();
  const editedPer = new Map(labels.map((l) => [l, new Set<string>()]));
  const counted = Object.fromEntries(COUNTED.map((t) => [t, blank()])) as Record<Counted, Map<string, number>>;
  const countedTotal = Object.fromEntries(COUNTED.map((t) => [t, 0])) as Record<Counted, number>;
  const typeCounts = new Map<string, number>();
  const reasons = new Map<string, number>();
  const firstEdit = new Map<string, number>(); // order → time of its first edit in the range
  const orderNames = new Map<string, string>();
  let supportEdits = 0,
    minutesTotal = 0,
    costTotal = 0,
    withReason = 0;
  for (const e of edits) {
    const k = buckets.of(e.createdAt);
    const tc = typeCost(e.action);
    if (tc.on) {
      supportEdits++;
      minutesTotal += tc.minutes;
      costTotal += tc.cost;
      inc(minutesPer, k, tc.minutes);
      inc(costPer, k, tc.cost);
    }
    inc(editsPer, k);
    editedPer.get(k)?.add(e.orderId);
    typeCounts.set(e.action, (typeCounts.get(e.action) ?? 0) + 1);
    if ((COUNTED as readonly string[]).includes(e.action)) {
      countedTotal[e.action as Counted]++;
      inc(counted[e.action as Counted], k);
    }
    if (e.action === "CANCEL") {
      const r = e.details.trim();
      if (r) withReason++;
      const label = r || "No reason given";
      reasons.set(label, (reasons.get(label) ?? 0) + 1);
    }
    const t = time(e.createdAt);
    if (!firstEdit.has(e.orderId) || t < firstEdit.get(e.orderId)!) firstEdit.set(e.orderId, t);
    if (e.orderName) orderNames.set(e.orderId, e.orderName);
  }
  const editedOrderCount = firstEdit.size;

  // Edited orders' sales (by the bucket of each order's first edit) and time to cancel.
  const editedSales = blank();
  let editedSalesTotal = 0,
    editedLookedUp = 0;
  const cancelMinutes = blank(),
    cancelTimed = blank();
  let cancelMinutesTotal = 0,
    cancelTimedTotal = 0;
  if (editedOrders) {
    for (const [orderId, first] of firstEdit) {
      const o = editedOrders.get(orderId);
      if (!o) continue;
      editedLookedUp++;
      editedSalesTotal += o.total;
      inc(editedSales, buckets.of(new Date(first)), o.total);
    }
    for (const e of edits) {
      if (e.action !== "CANCEL") continue;
      const o = editedOrders.get(e.orderId);
      if (!o) continue;
      const minutes = Math.max(0, (time(e.createdAt) - time(o.createdAt)) / 60_000);
      cancelMinutesTotal += minutes;
      cancelTimedTotal++;
      const k = buckets.of(e.createdAt);
      inc(cancelMinutes, k, minutes);
      inc(cancelTimed, k);
    }
  }

  // Self-serve edit rate: unique non-POS orders placed from the install date (or the
  // range start, if later), on both sides.
  const windowStart = new Date(Math.max(input.since.getTime(), input.installedAt.getTime()));
  const startHour = hourKey(windowStart);
  let selfServeTotal = 0;
  for (const [hour, o] of Object.entries(ordersPerHour)) if (hour >= startHour) selfServeTotal += o.nonPos;
  const selfServeOrders = blank(),
    selfServeEdits = blank();
  for (const [hour, o] of Object.entries(ordersPerHour)) if (hour >= startHour) inc(selfServeOrders, buckets.of(hour), o.nonPos);
  let selfServeEdited = 0;
  if (editedOrders) {
    for (const orderId of firstEdit.keys()) {
      const o = editedOrders.get(orderId);
      if (!o || o.sourceName === "pos") continue;
      const placed = time(o.createdAt);
      if (placed >= windowStart.getTime() && placed < input.until.getTime()) {
        selfServeEdited++;
        inc(selfServeEdits, buckets.of(o.createdAt));
      }
    }
  } else {
    selfServeEdited = editedOrderCount; // Shopify didn't answer: every order edited in the range
  }

  // Ticket cost: one cost for every counted edit type, or an average when they differ.
  const enabledCosts = new Set(Object.values(costs.types).filter((t) => t.on).map((t) => t.cost));
  const uniformCost = enabledCosts.size === 1 ? [...enabledCosts][0] : null;

  // Top Upsell Products and Top Collections. A product Shopify doesn't know any more is
  // deleted; when Shopify couldn't be asked, it's just unnamed.
  const unnamed = products ? "Deleted product" : "Product";
  const top = topProducts(events);
  const productsShown = top.map((p) => {
    const info = p.id ? products?.get(p.id) : undefined;
    return {
      key: p.key,
      id: p.id,
      title: info?.title || p.fallbackTitle || unnamed,
      image: info?.image ?? p.fallbackImage,
      units: p.units,
      revenue: cents(p.revenue),
      strategyOnly: p.strategyOnly,
    };
  });
  const unitsShown = productsShown.reduce((n, p) => n + p.units, 0);
  const revenueShown = productsShown.reduce((n, p) => n + p.revenue, 0);
  const avgPerUnit = div(revenueShown, unitsShown);
  const collections = new Map<string, { id: string; title: string; revenue: number; products: number }>();
  let collectionProducts = 0,
    collectionRevenue = 0;
  for (const p of top) {
    const info = p.id ? products?.get(p.id) : undefined;
    if (!info) continue;
    collectionProducts++;
    collectionRevenue += p.revenue;
    const list = info.collections.length ? info.collections : [{ id: "uncategorized", title: "Uncategorized" }];
    for (const c of list) {
      const had = collections.get(c.id) ?? { id: c.id, title: c.title, revenue: 0, products: 0 };
      had.revenue += p.revenue;
      had.products++;
      collections.set(c.id, had);
    }
  }

  // Recent paid upsells.
  const recent = recentAccepts(events).map((e) => {
    const lines = parseAcceptLines(e.lines);
    const titles = lines.length
      ? lines.map((l) => products?.get(l.id)?.title || unnamed)
      : e.offer.productTitle
        ? [e.offer.productTitle]
        : [];
    const orderId = e.orderRef && ORDER_GID.test(e.orderRef) ? e.orderRef : null;
    return {
      at: new Date(time(e.createdAt)).toISOString(),
      revenue: cents(e.revenue),
      strategy: e.offer.title,
      order: orderId ? (orderNames.get(orderId) ?? null) : null,
      orderId,
      products: titles,
      placement: e.placement || "",
      payment: upsellPayment(e.placement || "", orderId ? editedOrders?.get(orderId)?.financialStatus : null),
    };
  });

  const pctCapped = (a: number, b: number) => (b ? Math.min(100, (a / b) * 100) : 0);

  return {
    labels,
    kpis: {
      revenue: cents(revenueTotal),
      upsells: acceptTotal,
      declines: declineTotal,
      edits: edits.length,
      minutes: Math.round(minutesTotal),
      supportEdits,
      supportCost: cents(costTotal),
      editedOrders: editedOrderCount,
      perEdit: cents(div(revenueTotal, editedOrderCount)),
      orders: orderTotal,
      sales: cents(salesTotal),
    },
    lines: {
      revenue: series((l) => revenue.get(l)!),
      minutes: series((l) => minutesPer.get(l)!),
      perEdit: series((l) => div(revenue.get(l)!, editedPer.get(l)!.size)),
      editedOrders: series((l) => editedPer.get(l)!.size),
      conversion: series((l) => pctCapped(accepts.get(l)!, orders.get(l)!)),
      capture: series((l) => pctCapped(accepts.get(l)!, accepts.get(l)! + declines.get(l)!)),
      editToUpsell: series((l) => pctCapped(accepts.get(l)!, editedPer.get(l)!.size)),
      avgUpsell: series((l) => div(revenue.get(l)!, accepts.get(l)!)),
      aovIncrease: series((l) => div(upsellSum.get(l)!, totalSum.get(l)!) * 100),
      selfServe: series((l) => pctCapped(selfServeEdits.get(l)!, selfServeOrders.get(l)!)),
      aovImpact: series((l) => div(revenue.get(l)!, orders.get(l)!)),
      aovImpactPct: series((l) => div(revenue.get(l)!, sales.get(l)!) * 100),
      aovImpactEditedPct: series((l) => div(revenue.get(l)!, editedSales.get(l)!) * 100),
      aovLift: series((l) => div(revenue.get(l)!, upsellOrders.get(l)!.size)),
      supportCost: series((l) => costPer.get(l)!),
      address: series((l) => counted.ADDRESS.get(l)!),
      contact: series((l) => counted.CONTACT.get(l)!),
      quantity: series((l) => counted.QUANTITY.get(l)!),
      variant: series((l) => counted.VARIANT.get(l)!),
      discount: series((l) => counted.DISCOUNT.get(l)!),
      cancel: series((l) => counted.CANCEL.get(l)!),
      cancelMinutes: series((l) => div(cancelMinutes.get(l)!, cancelTimed.get(l)!)),
    },
    aov: {
      impact: cents(div(revenueTotal, orderTotal)),
      impactPct: div(revenueTotal, salesTotal) * 100,
      editedImpact: cents(div(revenueTotal, editedOrderCount)),
      editedSales: cents(editedSalesTotal),
      editedImpactPct: div(revenueTotal, editedSalesTotal) * 100,
      /** Edited orders Shopify told us about (sales and timings cover these). */
      editedLookedUp,
      liftOrders: allUpsellOrders.size,
      lift: cents(div(revenueTotal, allUpsellOrders.size)),
      /** Upsell revenue ÷ the original order total, for accepts that know the total; null without any. */
      share: cartSum ? (cartUpsell / cartSum) * 100 : null,
      /** Average original order, and with the upsell added, over upsells that know the total. */
      avgBefore: cents(div(cartSum, cartOrders)),
      avgWith: cents(div(cartSum + cartUpsell, cartOrders)),
      /** Revenue ÷ accepted upsells. */
      avgUpsell: cents(div(revenueTotal, acceptTotal)),
    },
    rates: {
      conversion: div(acceptTotal, orderTotal) * 100,
      capture: div(acceptTotal, acceptTotal + declineTotal) * 100,
      editToUpsell: div(acceptTotal, editedOrderCount) * 100,
    },
    selfServe: {
      edited: selfServeEdited,
      total: selfServeTotal,
      rate: pctCapped(selfServeEdited, selfServeTotal),
      from: windowStart.toISOString(),
      /** The install date is inside the range (the count starts there). */
      installInRange: input.installedAt.getTime() > input.since.getTime(),
    },
    costs: {
      uniform: uniformCost,
      avgPerEdit: supportEdits ? cents(costTotal / supportEdits) : null,
    },
    counts: countedTotal,
    editTypes: EDIT_TYPES.map((t) => ({ ...t, value: typeCounts.get(t.key) ?? 0 })),
    cancel: {
      count: countedTotal.CANCEL,
      withReason,
      timed: cancelTimedTotal,
      avgMinutes: cancelTimedTotal ? cancelMinutesTotal / cancelTimedTotal : null,
      reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    },
    products: productsShown.map((p) => ({
      ...p,
      benchmark: p.units && avgPerUnit ? (p.revenue / p.units / avgPerUnit - 1) * 100 : 0,
    })),
    productTotals: {
      revenue: cents(revenueShown),
      units: unitsShown,
      count: productsShown.length,
      avgPerUnit: cents(avgPerUnit),
    },
    collections: [...collections.values()]
      .map((c) => ({ ...c, revenue: cents(c.revenue) }))
      .sort((a, b) => b.revenue - a.revenue),
    collectionTotals: {
      revenue: cents(collectionRevenue),
      products: collectionProducts,
    },
    recent,
  };
}

export type AnalyticsResult = ReturnType<typeof computeAnalytics>;

/**
 * Payment of a recent upsell. Added by an order edit (thank-you / order status): the
 * order's payment status. Post-purchase is charged at once. Checkout and older upsells:
 * unknown (the order may not exist yet).
 */
export function upsellPayment(placement: string, financialStatus: string | null | undefined): "PAID" | "PENDING" | "REFUNDED" | null {
  if (placement === "POST_PURCHASE") return "PAID";
  if (placement !== "THANK_YOU" && placement !== "ORDER_STATUS") return null;
  if (!financialStatus) return null;
  if (financialStatus === "PAID") return "PAID";
  if (financialStatus === "REFUNDED" || financialStatus === "PARTIALLY_REFUNDED" || financialStatus === "VOIDED") return "REFUNDED";
  return "PENDING";
}

/**
 * Discount Codes Applied: forgotten codes customers applied after checkout. The edit's
 * details read "CODE: 12.50 DKK as store credit".
 */
export function computeDiscountCodes(edits: Array<{ action: string; details: string }>) {
  const byCode = new Map<string, { code: string; uses: number; amount: number; currency: string | null }>();
  const currencies = new Set<string>();
  let count = 0,
    amount = 0;
  for (const e of edits) {
    if (e.action !== "DISCOUNT") continue;
    count++;
    const m = /^\s*([^:]+?)\s*:\s*(\d+(?:\.\d+)?)\s*([A-Z]{3})?/.exec(e.details);
    const code = (m?.[1] ?? e.details.trim()).toUpperCase() || "Unknown code";
    const value = m ? Number(m[2]) : 0;
    const currency = m?.[3] ?? null;
    if (currency) currencies.add(currency);
    amount += value;
    const row = byCode.get(code) ?? { code, uses: 0, amount: 0, currency };
    row.uses++;
    row.amount += value;
    byCode.set(code, row);
  }
  return {
    count,
    amount: cents(amount),
    /** The currency of every discount, or null when they differ (no total then). */
    currency: currencies.size === 1 ? [...currencies][0] : null,
    mixed: currencies.size > 1,
    codes: [...byCode.values()]
      .map((c) => ({ ...c, amount: cents(c.amount) }))
      .sort((x, y) => y.uses - x.uses || y.amount - x.amount),
  };
}

// ---------------------------------------------------------------------------
// Phase 2 cards: support messages, ratings, invoice downloads, cancellation
// outcomes, repeat purchases and address checks
// ---------------------------------------------------------------------------

type Buckets = AnalyticsInput["buckets"];
const perBucket = (buckets: Buckets, rows: Array<{ createdAt: Date | string }>, value: (i: number) => number = () => 1) => {
  const m = new Map(buckets.keys.map((k) => [k, 0]));
  rows.forEach((r, i) => {
    const k = buckets.of(r.createdAt);
    if (m.has(k)) m.set(k, m.get(k)! + value(i));
  });
  return buckets.keys.map((k) => cents(m.get(k)!));
};

/** Support messages: how many, and the latest ones. */
export function computeSupport(
  rows: Array<{ orderName: string; email: string; message: string; context: string; createdAt: Date | string }>,
  max = 10,
) {
  return {
    count: rows.length,
    recent: [...rows]
      .sort((a, b) => time(b.createdAt) - time(a.createdAt))
      .slice(0, max)
      .map((r) => ({
        orderName: r.orderName,
        email: r.email,
        message: r.message,
        context: r.context,
        at: new Date(time(r.createdAt)).toISOString(),
      })),
  };
}

/** Ratings (1–5 stars): count, average, how many of each, and the latest comments. */
export function computeRatings(
  rows: Array<{ stars: number; comment: string; orderName: string; createdAt: Date | string }>,
  buckets: Buckets,
) {
  const valid = rows.filter((r) => Number.isInteger(r.stars) && r.stars >= 1 && r.stars <= 5);
  const sum = valid.reduce((n, r) => n + r.stars, 0);
  const sums = perBucket(buckets, valid, (i) => valid[i].stars);
  const counts = perBucket(buckets, valid);
  return {
    count: valid.length,
    average: valid.length ? sum / valid.length : null,
    withComment: valid.filter((r) => r.comment.trim()).length,
    /** Ratings with 5, 4, 3, 2 and 1 stars. */
    distribution: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: valid.filter((r) => r.stars === stars).length })),
    comments: valid
      .filter((r) => r.comment.trim())
      .sort((a, b) => time(b.createdAt) - time(a.createdAt))
      .slice(0, 3)
      .map((r) => ({ stars: r.stars, comment: r.comment, orderName: r.orderName })),
    /** Average stars per bucket (0 where nobody rated). */
    series: sums.map((s, i) => (counts[i] ? Math.round((s / counts[i]) * 100) / 100 : 0)),
  };
}

/** Invoice downloads per bucket. */
export function computeInvoices(rows: Array<{ createdAt: Date | string }>, buckets: Buckets) {
  return { count: rows.length, series: perBucket(buckets, rows) };
}

/**
 * Cancellation outcomes by reason. Retained = kept orders + cancellations followed by a
 * reorder within 24 hours; Cancelled = no reorder found. Cancellations whose reorder check
 * hasn't run yet are pending, and outcomes without a reason are left out, as in the reference.
 * `cancels` (the CANCEL edits) give the Cancellations card: cancelled orders minus reordered ones.
 */
export function computeCancelOutcomes(
  rows: Array<{ orderId: string; reason: string; outcome: string; checkedAt: Date | string | null; createdAt: Date | string }>,
  cancels: Array<{ orderId: string; createdAt: Date | string }>,
  buckets: Buckets,
) {
  const reordered = new Set(rows.filter((r) => r.outcome === "REORDERED").map((r) => r.orderId));
  const pending = rows.filter((r) => r.outcome === "CANCELLED" && !r.checkedAt);
  const settled = rows.filter((r) => r.reason.trim() && !(r.outcome === "CANCELLED" && !r.checkedAt));
  const byReason = new Map<string, { reason: string; retained: number; cancelled: number }>();
  for (const r of settled) {
    const row = byReason.get(r.reason) ?? { reason: r.reason, retained: 0, cancelled: 0 };
    if (r.outcome === "CANCELLED") row.cancelled++;
    else if (r.outcome === "KEPT" || r.outcome === "REORDERED") row.retained++;
    byReason.set(r.reason, row);
  }
  const reasons = [...byReason.values()].sort((a, b) => b.retained + b.cancelled - (a.retained + a.cancelled));
  const stillCancelled = cancels.filter((c) => !reordered.has(c.orderId));
  return {
    reasons,
    retained: reasons.reduce((n, r) => n + r.retained, 0),
    cancelled: reasons.reduce((n, r) => n + r.cancelled, 0),
    pending: pending.length,
    /** Cancelled orders without a recorded reorder (the Cancellations card). */
    cancellations: stillCancelled.length,
    cancellationSeries: perBucket(buckets, stillCancelled),
  };
}

/**
 * Repeat Purchase Rate: customers who accepted an upsell in the range (by their first
 * upsell) and whose last order is at least a day later. `lastOrders`: customer id →
 * their last order's time (null: none); null when Shopify couldn't be asked.
 */
export function computeRepeat(
  events: Array<{ type: string; customerRef: string | null; createdAt: Date | string }>,
  lastOrders: Map<string, string | null> | null,
  buckets: Buckets,
) {
  const first = new Map<string, number>();
  for (const e of events) {
    if (e.type !== "ACCEPT" || !e.customerRef) continue;
    const t = time(e.createdAt);
    if (!first.has(e.customerRef) || t < first.get(e.customerRef)!) first.set(e.customerRef, t);
  }
  const customers = [...first.entries()].map(([id, at]) => {
    const last = lastOrders?.get(id);
    return { id, at, again: !!last && time(last) >= at + 24 * 60 * 60 * 1000 };
  });
  const again = customers.filter((c) => c.again).length;
  const all = perBucket(buckets, customers.map((c) => ({ createdAt: new Date(c.at) })));
  const repeat = perBucket(buckets, customers.filter((c) => c.again).map((c) => ({ createdAt: new Date(c.at) })));
  return {
    known: lastOrders !== null,
    customers: customers.length,
    again,
    rate: customers.length ? (again / customers.length) * 100 : 0,
    series: all.map((n, i) => (n ? Math.round((repeat[i] / n) * 10000) / 100 : 0)),
  };
}

/** Customer ids (numeric) to ask Shopify about for the Repeat Purchase Rate. */
export function repeatCustomerIds(events: Array<{ type: string; customerRef: string | null }>, max = 250) {
  const ids = new Set<string>();
  for (const e of events) if (e.type === "ACCEPT" && e.customerRef && /^\d+$/.test(e.customerRef)) ids.add(e.customerRef);
  return [...ids].slice(0, max);
}

/** Address validation: checks, issues found, and what customers did about them. */
export function computeAddressChecks(rows: Array<{ verdict: string; outcome: string; createdAt: Date | string }>, buckets: Buckets) {
  const checked = rows.filter((r) => r.verdict !== "ERROR");
  const issues = checked.filter((r) => r.verdict === "SUGGEST" || r.verdict === "FIX");
  const count = (outcome: string) => issues.filter((r) => r.outcome === outcome).length;
  const fixedRows = issues.filter((r) => r.outcome === "SUGGESTION_USED" || r.outcome === "FIXED");
  const confirmedRows = issues.filter((r) => r.outcome === "CONFIRMED");
  return {
    checked: checked.length,
    issues: issues.length,
    suggestions: issues.filter((r) => r.verdict === "SUGGEST").length,
    toCheck: issues.filter((r) => r.verdict === "FIX").length,
    suggestionUsed: count("SUGGESTION_USED"),
    edited: count("FIXED"),
    fixed: fixedRows.length,
    confirmed: confirmedRows.length,
    open: count("PENDING"),
    series: {
      checked: perBucket(buckets, checked),
      issues: perBucket(buckets, issues),
      fixed: perBucket(buckets, fixedRows),
      confirmed: perBucket(buckets, confirmedRows),
    },
  };
}
