import { useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  Link,
  useFetcher,
  useLoaderData,
  useNavigate,
  useNavigation,
  useSearchParams,
} from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { parseSupportCosts, type EditTypeKey } from "../lib/support-costs";
import { formatMoney } from "../components/ui";
import {
  AreaChart,
  Donut,
  MultiAreaChart,
  Sparkline,
  shortDate,
  type Slice,
} from "../components/charts";

const RANGES = [7, 30, 90] as const;
/** Shopify only lets apps read the last 60 days of orders without read_all_orders. */
const ORDER_PAGES = 8;

type Admin = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

/** Orders per day (UTC) for the range, cached for 10 minutes per shop and range. */
const orderCache = new Map<
  string,
  { at: number; perDay: Record<string, number>; capped: boolean }
>();
async function ordersPerDay(admin: Admin, shop: string, since: Date) {
  const key = `${shop}:${since.toISOString().slice(0, 10)}`;
  const hit = orderCache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit;
  const perDay: Record<string, number> = {};
  let after: string | null = null;
  let capped = false;
  for (let page = 0; page < ORDER_PAGES; page++) {
    const res: Response = await admin.graphql(
      `#graphql
      query AnalyticsOrders($after: String, $query: String) {
        orders(first: 250, after: $after, query: $query, sortKey: CREATED_AT) {
          pageInfo { hasNextPage endCursor }
          nodes { createdAt }
        }
      }`,
      { variables: { after, query: `created_at:>=${since.toISOString()}` } },
    );
    const data:
      | {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: { createdAt: string }[];
        }
      | undefined = (await res.json()).data?.orders;
    if (!data) break;
    for (const o of data.nodes) {
      const k = o.createdAt.slice(0, 10);
      perDay[k] = (perDay[k] ?? 0) + 1;
    }
    if (!data.pageInfo.hasNextPage) break;
    after = data.pageInfo.endCursor;
    if (page === ORDER_PAGES - 1) capped = true;
  }
  const entry = { at: Date.now(), perDay, capped };
  orderCache.set(key, entry);
  return entry;
}

/** Edit types, in the order (and colors) of the legend. Palette slots 1–8, then two grays. */
const EDIT_TYPES = [
  { key: "PRODUCT", label: "Product Additions", color: "#6a4ce2" },
  { key: "CONTACT", label: "Contact Changes", color: "#008a17" },
  { key: "ADDRESS", label: "Address Edits", color: "#257de0" },
  { key: "VARIANT", label: "Variant Swaps", color: "#ec4647" },
  { key: "QUANTITY", label: "Quantity Changes", color: "#f2a600" },
  { key: "BUNDLE", label: "Bundle Upgrades", color: "#00b894" },
  { key: "CANCEL", label: "Order Cancellations", color: "#f47230" },
  { key: "GIFT_CARD", label: "Gift Card Cancellations", color: "#ee7fac" },
  { key: "DISCOUNT", label: "Discount Codes", color: "#8a8a8a" },
  { key: "PICKUP", label: "Pickup Point Changes", color: "#b5b5b5" },
] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const asked = Number(url.searchParams.get("range"));
  const days = (RANGES as readonly number[]).includes(asked) ? asked : 30;
  const since = new Date(Date.now() - days * 86_400_000);

  const [settings, events, edits, lookups, shopRes, orders] = await Promise.all(
    [
      getSettings(shop),
      db.offerEvent.findMany({
        where: { shop, createdAt: { gte: since } },
        select: {
          type: true,
          revenue: true,
          orderTotal: true,
          createdAt: true,
          offer: {
            select: { productId: true, productTitle: true, productImage: true },
          },
        },
      }),
      db.orderEditLog.findMany({
        where: { shop, createdAt: { gte: since } },
        select: { orderId: true, action: true, details: true, createdAt: true },
      }),
      db.trackingLookup.findMany({
        where: { shop, createdAt: { gte: since } },
        select: { found: true, status: true, createdAt: true },
      }),
      admin.graphql(`#graphql
      query AnalyticsShop { shop { currencyCode primaryDomain { host } } }`),
      ordersPerDay(admin, shop, since).catch((e) => {
        console.error("analytics orders query failed", e);
        return { perDay: {} as Record<string, number>, capped: false };
      }),
    ],
  );
  const shopData = (await shopRes.json()).data?.shop;

  const labels: string[] = [];
  for (let i = days - 1; i >= 0; i--)
    labels.push(
      new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10),
    );
  const blank = () => new Map(labels.map((l) => [l, 0]));
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const round = (n: number) => Math.round(n * 100) / 100;
  const pct = (a: number, b: number) => (b ? Math.min(100, (a / b) * 100) : 0);

  // Upsell events.
  const revenue = blank(),
    accepts = blank(),
    declines = blank(),
    upsellSum = blank(),
    totalSum = blank(),
    withTotal = blank();
  const products = new Map<
    string,
    { title: string; image: string | null; units: number; revenue: number }
  >();
  let revenueTotal = 0,
    acceptTotal = 0,
    declineTotal = 0,
    aovSum = 0,
    aovCount = 0,
    aovUpsell = 0;
  for (const e of events) {
    const k = day(e.createdAt);
    if (e.type === "ACCEPT") {
      acceptTotal++;
      revenueTotal += e.revenue;
      if (revenue.has(k)) {
        revenue.set(k, revenue.get(k)! + e.revenue);
        accepts.set(k, accepts.get(k)! + 1);
      }
      if (e.orderTotal > 0) {
        aovSum += e.orderTotal;
        aovUpsell += e.revenue;
        aovCount++;
        if (upsellSum.has(k)) {
          upsellSum.set(k, upsellSum.get(k)! + e.revenue);
          totalSum.set(k, totalSum.get(k)! + e.orderTotal);
          withTotal.set(k, withTotal.get(k)! + 1);
        }
      }
      const p = products.get(e.offer.productId) ?? {
        title: e.offer.productTitle,
        image: e.offer.productImage,
        units: 0,
        revenue: 0,
      };
      p.units++;
      p.revenue += e.revenue;
      products.set(e.offer.productId, p);
    } else if (e.type === "DECLINE") {
      declineTotal++;
      if (declines.has(k)) declines.set(k, declines.get(k)! + 1);
    }
  }

  // Order edits. Minutes and cost saved per edit type come from Settings → Analytics.
  const costs = parseSupportCosts(
    settings.supportCosts,
    settings.supportCostPerEdit,
  );
  const typeCost = (action: string) =>
    costs.types[action as EditTypeKey] ?? { on: false, minutes: 0, cost: 0 };
  const editsPerDay = blank(),
    minutesPerDay = blank(),
    costPerDay = blank();
  let supportEdits = 0,
    minutesTotal = 0,
    costTotal = 0;
  const editedPerDay = new Map(labels.map((l) => [l, new Set<string>()]));
  const typeCounts = new Map<string, number>();
  const reasons = new Map<string, number>();
  for (const e of edits) {
    const k = day(e.createdAt);
    const tc = typeCost(e.action);
    if (tc.on) {
      supportEdits++;
      minutesTotal += tc.minutes;
      costTotal += tc.cost;
    }
    if (editsPerDay.has(k)) {
      editsPerDay.set(k, editsPerDay.get(k)! + 1);
      editedPerDay.get(k)!.add(e.orderId);
      if (tc.on) {
        minutesPerDay.set(k, minutesPerDay.get(k)! + tc.minutes);
        costPerDay.set(k, costPerDay.get(k)! + tc.cost);
      }
    }
    typeCounts.set(e.action, (typeCounts.get(e.action) ?? 0) + 1);
    if (e.action === "CANCEL") {
      const r = e.details.trim() || "No reason given";
      reasons.set(r, (reasons.get(r) ?? 0) + 1);
    }
  }
  const editedOrders = new Set(edits.map((e) => e.orderId)).size;
  const orderTotal = labels.reduce((n, l) => n + (orders.perDay[l] ?? 0), 0);
  const avgUpsell = acceptTotal ? revenueTotal / acceptTotal : 0;
  const series = (f: (l: string) => number) => labels.map((l) => round(f(l)));

  // Tracking lookups.
  const lookupsPerDay = blank(),
    foundPerDay = blank();
  const statuses = new Map<string, number>();
  for (const t of lookups) {
    const k = day(t.createdAt);
    if (lookupsPerDay.has(k)) {
      lookupsPerDay.set(k, lookupsPerDay.get(k)! + 1);
      if (t.found) foundPerDay.set(k, foundPerDay.get(k)! + 1);
    }
    if (t.found)
      statuses.set(
        t.status || "UNKNOWN",
        (statuses.get(t.status || "UNKNOWN") ?? 0) + 1,
      );
  }
  const found = lookups.filter((t) => t.found).length;

  return {
    days,
    currency: (shopData?.currencyCode as string) || "USD",
    trackingUrl: `https://${shopData?.primaryDomain?.host ?? shop}/apps/track`,
    ordersCapped: orders.capped,
    labels,
    kpis: {
      revenue: round(revenueTotal),
      upsells: acceptTotal,
      declines: declineTotal,
      edits: edits.length,
      minutes: Math.round(minutesTotal),
      supportEdits,
      supportCost: round(costTotal),
      editedOrders,
      perEdit: editedOrders ? round(revenueTotal / editedOrders) : 0,
      orders: orderTotal,
      avgUpsell: round(avgUpsell),
      aov: aovCount ? round(aovSum / aovCount) : 0,
      upsellVsAov: aovCount ? (aovUpsell / aovSum) * 100 : null,
    },
    lines: {
      revenue: series((l) => revenue.get(l)!),
      checkout: labels.map(() => 0),
      minutes: series((l) => minutesPerDay.get(l)!),
      perEdit: series((l) =>
        editedPerDay.get(l)!.size
          ? revenue.get(l)! / editedPerDay.get(l)!.size
          : 0,
      ),
      editedOrders: series((l) => editedPerDay.get(l)!.size),
      conversion: series((l) => pct(accepts.get(l)!, orders.perDay[l] ?? 0)),
      capture: series((l) =>
        pct(accepts.get(l)!, accepts.get(l)! + declines.get(l)!),
      ),
      editToUpsell: series((l) =>
        pct(accepts.get(l)!, editedPerDay.get(l)!.size),
      ),
      upsellVsAov: series((l) =>
        totalSum.get(l)! ? (upsellSum.get(l)! / totalSum.get(l)!) * 100 : 0,
      ),
      avgUpsell: series((l) =>
        accepts.get(l)! ? revenue.get(l)! / accepts.get(l)! : 0,
      ),
      editRate: series((l) =>
        pct(editedPerDay.get(l)!.size, orders.perDay[l] ?? 0),
      ),
      supportCost: series((l) => costPerDay.get(l)!),
      lookups: series((l) => lookupsPerDay.get(l)!),
      foundRate: series((l) => pct(foundPerDay.get(l)!, lookupsPerDay.get(l)!)),
    },
    topProducts: [...products.entries()]
      .map(([id, p]) => ({
        id,
        ...p,
        revenue: round(p.revenue),
        benchmark: avgUpsell ? (p.revenue / p.units / avgUpsell - 1) * 100 : 0,
      }))
      .sort((a, b) => b.revenue - a.revenue),
    editTypes: EDIT_TYPES.map((t) => ({
      ...t,
      value: typeCounts.get(t.key) ?? 0,
    })),
    reasons: [...reasons.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6),
    features: {
      giftCard:
        settings.cancelGiftCardBonus != null &&
        settings.cancelGiftCardBonus > 0,
      cancel: settings.allowCancel,
      discount: settings.allowDiscountCode,
      tracking: settings.trackingEnabled,
    },
    tracking: {
      wismoRate: costs.wismoRate,
      wismoSaved: round(
        (lookups.length * costs.wismoRate * costs.wismoCost) / 100,
      ),
      lookups: lookups.length,
      found,
      notFound: lookups.length - found,
      statuses: [...statuses.entries()]
        .map(([status, count]) => ({ status, count }))
        .sort((a, b) => b.count - a.count),
    },
  };
};

/** "Turn it on" buttons in the Customer Service cards. */
const TOGGLES = [
  "allowCancel",
  "allowDiscountCode",
  "trackingEnabled",
] as const;

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const field = String((await request.formData()).get("field"));
  if (!(TOGGLES as readonly string[]).includes(field)) return { ok: false };
  await updateSettings(session.shop, { [field]: true });
  return { ok: true };
};

function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const STATUS_LABEL: Record<string, string> = {
  FULFILLED: "Fulfilled",
  UNFULFILLED: "Unfulfilled",
  PARTIALLY_FULFILLED: "Partially fulfilled",
  IN_PROGRESS: "In progress",
  ON_HOLD: "On hold",
  SCHEDULED: "Scheduled",
  RESTOCKED: "Restocked",
  PENDING_FULFILLMENT: "Pending fulfillment",
  OPEN: "Open",
  UNKNOWN: "Unknown",
};

function AnalyticsIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    bars: (
      <>
        <path d="M3 19h5v12H3zM13 11h5v20h-5zM23 3h5v28h-5z" />
      </>
    ),
    revenue: (
      <>
        <ellipse cx="16" cy="7" rx="12" ry="4" />
        <path d="M4 7v19c0 5 24 5 24 0V7M4 14c0 5 24 5 24 0M4 21c0 5 24 5 24 0" />
      </>
    ),
    clock: (
      <>
        <circle cx="17" cy="17" r="14" />
        <path d="M17 8v9l6 4" />
      </>
    ),
    layers: <path d="m17 3 14 7-14 7L3 10ZM3 17l14 7 14-7M3 24l14 7 14-7" />,
    cart: (
      <>
        <path d="M2 5h5l5 18h16l4-13H8M12 27h15" />
        <circle cx="14" cy="31" r="1" />
        <circle cx="26" cy="31" r="1" />
      </>
    ),
    chart: (
      <path d="M3 26v6M11 20v12M19 24v8M27 13v19M4 18l9-9 7 4L31 2m-8 0h8v8" />
    ),
    funnel: <path d="M3 4h28L21 17v14h-8V17Z" />,
    edit: (
      <>
        <path d="m5 22-2 9 9-3L30 10l-6-6ZM20 8l6 6" />
      </>
    ),
    tag: (
      <>
        <path d="M18 3h12v12L13 32 1 20Z" />
        <circle cx="25" cy="8" r="1.5" />
      </>
    ),
    gift: (
      <>
        <path d="M3 13h28v8H3ZM6 21v12h22V21M17 13v20" />
        <path d="M17 13C0 15 5-3 17 13c12-16 17 2 0 0Z" />
      </>
    ),
    cancel: (
      <>
        <circle cx="17" cy="17" r="14" />
        <path d="m7 7 20 20" />
      </>
    ),
    bag: (
      <>
        <path d="M6 12h22l3 20H3ZM11 13V7a6 6 0 0 1 12 0v6" />
      </>
    ),
    trophy: (
      <>
        <path d="M9 3h16v9c0 14-16 14-16 0ZM9 6H3v6c0 7 6 8 9 6M25 6h6v6c0 7-6 8-9 6M17 23v8M10 31h14" />
      </>
    ),
    support: (
      <>
        <path d="M3 21v-7a14 14 0 0 1 28 0v7M5 16H2v12h6V16ZM29 16h3v12h-6V16ZM27 28c0 6-6 5-10 5" />
      </>
    ),
    savings: (
      <>
        <path d="m11 3 6 5 6-5M11 8h12c0 9 9 11 9 20 0 7-30 7-30 0 0-9 9-11 9-20Z" />
        <path d="M21 17c-8-4-12 6-3 7 7 1 4 9-4 5M17 15v16" />
      </>
    ),
    calendar: (
      <>
        <rect x="4" y="7" width="26" height="24" rx="3" />
        <path d="M10 3v9M24 3v9M4 15h26M10 21h3M20 21h3M10 26h3" />
      </>
    ),
    table: (
      <>
        <rect x="3" y="3" width="28" height="28" rx="3" />
        <path d="M3 12h28M3 22h28M12 3v28M22 3v28" />
      </>
    ),
  };
  return (
    <svg
      className="pp-an-icon"
      viewBox="0 0 36 36"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? paths.chart}
    </svg>
  );
}
const chartStyle = (title: string) =>
  /Capture|Savings|Found/.test(title)
    ? { icon: "layers", color: "#00bf79" }
    : /Edit to/.test(title)
      ? { icon: "edit", color: "#ff883e" }
      : /Upsell vs/.test(title)
        ? { icon: "cart", color: "#ed34d6" }
        : /Conversion|Average/.test(title)
          ? { icon: "funnel", color: "#8845ff" }
          : /Self-serve/.test(title)
            ? { icon: "tag", color: "#0751ff" }
            : { icon: "revenue", color: "#087fff" };

const STYLE = `
.pp-an { --line:#ebebeb; --muted:#616161; --soft:#8a8a8a; }
@media (prefers-color-scheme: dark) { :root:where(:not([data-theme="light"])) .pp-an { --line:#333; --muted:#a8a8a8; --soft:#8a8a8a; } }
.pp-an-h1 { margin:0; font-size:1.1875rem; line-height:1.75rem; font-weight:650; }
.pp-tabs { display:flex; gap:4px; border-bottom:1px solid var(--line); }
.pp-tab { all:unset; cursor:pointer; padding:8px 14px; font-size:13px; color:var(--muted); border-bottom:2px solid transparent; margin-bottom:-1px; }
.pp-tab:hover { color:inherit; }
.pp-tab:focus-visible { outline:2px solid #005bd3; outline-offset:-2px; border-radius:4px; }
.pp-tab[aria-selected="true"] { color:inherit; border-bottom-color:#303030; font-weight:500; }
.pp-h2 { margin:0; font-size:0.9375rem; line-height:1.5rem; font-weight:650; }
.pp-cq { container-type:inline-size; }
.pp-kpis { display:grid; grid-template-columns:repeat(2, 1fr); }
@container (inline-size > 900px) { .pp-kpis { grid-template-columns:repeat(4, 1fr); } }
.pp-kpi { padding:14px 16px; display:flex; flex-direction:column; gap:6px; border-right:1px solid var(--line); border-bottom:1px solid var(--line); min-width:0; }
.pp-kpi-top { display:flex; justify-content:space-between; gap:8px; font-size:13px; }
.pp-dash { border-bottom:1px dashed #b5b5b5; }
.pp-range { color:var(--soft); font-size:12px; white-space:nowrap; }
.pp-kpi-row { display:flex; align-items:center; gap:12px; }
.pp-kpi-value { font-size:20px; font-weight:650; font-variant-numeric:tabular-nums; white-space:nowrap; }
.pp-kpi-row .pp-spark { flex:1 1 auto; min-width:0; }
.pp-hint { color:var(--soft); font-size:12px; }
.pp-g3 { display:grid; gap:16px; grid-template-columns:1fr; }
@container (inline-size > 640px) { .pp-g3 { grid-template-columns:1fr 1fr; } }
@container (inline-size > 980px) { .pp-g3 { grid-template-columns:1fr 1fr 1fr; } }
.pp-g2 { display:grid; gap:16px; grid-template-columns:1fr; }
@container (inline-size > 760px) { .pp-g2 { grid-template-columns:1fr 1fr; } }
.pp-card-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:8px; }
.pp-card-title { font-size:13px; font-weight:500; }
.pp-card-value { text-align:right; }
.pp-card-value strong { display:block; font-size:20px; font-weight:650; font-variant-numeric:tabular-nums; }
.pp-card-value span { color:var(--muted); font-size:12px; }
.pp-legend-list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:6px; }
.pp-legend-list button { all:unset; display:flex; align-items:center; gap:8px; cursor:default; font-size:13px; }
.pp-legend-list .zero { color:var(--soft); }
.pp-dot { width:9px; height:9px; border-radius:50%; flex:none; }
.pp-donut-wrap { display:flex; gap:32px; align-items:center; flex-wrap:wrap; justify-content:space-around; }
.pp-funnel { display:grid; grid-template-columns:repeat(2, 1fr); }
@container (inline-size > 760px) { .pp-funnel { grid-template-columns:repeat(4, 1fr); } }
.pp-funnel > div { padding:4px 16px; border-left:1px solid var(--line); display:flex; flex-direction:column; gap:2px; }
.pp-funnel > div:first-child { border-left:none; padding-left:0; }
.pp-funnel strong { font-size:20px; font-weight:650; font-variant-numeric:tabular-nums; }
.pp-top { max-height:220px; overflow:auto; border:1px solid var(--line); border-radius:8px; }
.pp-top table { width:100%; border-collapse:collapse; font-size:13px; }
.pp-top th { position:sticky; top:0; background:#f7f7f7; font-weight:500; color:var(--muted); text-align:left; padding:8px; }
.pp-top td { padding:8px; border-top:1px solid var(--line); vertical-align:middle; }
.pp-top .num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
.pp-top img, .pp-top .ph { width:28px; height:28px; border-radius:4px; object-fit:cover; flex:none; background:#f1f1f1; }
.pp-prod { display:flex; gap:10px; align-items:center; }
.pp-bench { display:inline-block; border-radius:8px; padding:1px 8px; font-size:12px; font-weight:550; font-variant-numeric:tabular-nums; }
.pp-bench.up { background:#c8f5d4; color:#0c5132; }
.pp-bench.down { background:#ffd6a4; color:#5e4200; }
.pp-empty { min-height:200px; display:flex; flex-direction:column; justify-content:center; align-items:center; text-align:center; gap:6px; padding:16px; }
.pp-empty p { margin:0; color:var(--muted); max-width:300px; font-size:13px; }
.pp-bars { display:flex; flex-direction:column; gap:10px; }
.pp-bar-row { display:grid; grid-template-columns:1fr auto; gap:4px 12px; font-size:13px; }
.pp-bar-track { grid-column:1 / -1; height:6px; border-radius:3px; background:var(--line); overflow:hidden; }
.pp-bar-track > div { height:100%; border-radius:3px; background:#303030; }
@media (prefers-color-scheme: dark) { :root:where(:not([data-theme="light"])) .pp-bar-track > div { background:#e3e3e3; } }
.pp-foot { border-top:1px solid var(--line); padding:24px 0 8px; text-align:center; display:flex; flex-direction:column; gap:4px; }
.pp-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
body:has(.pp-analytics-page) { margin:0; min-height:100vh; background:linear-gradient(115deg,#fbfcff,#f4f7ff 58%,#edf1ff); }
.pp-analytics-page { box-sizing:border-box; position:relative; isolation:isolate; width:100%; max-width:1200px; margin:0 auto; padding:17px 24px 30px; color:#080e43; font:14px/1.4 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.pp-analytics-page *,.pp-analytics-page *::before,.pp-analytics-page *::after { box-sizing:border-box; }
.pp-analytics-page::before { content:""; position:absolute; z-index:-1; top:0; right:0; width:73%; height:170px; pointer-events:none; opacity:.6; background:linear-gradient(155deg,transparent 0 19%,#c4c2ff 19% 34%,#e3e3ff 34% 39%,#d6d9ff 39% 56%,transparent 56%); mask-image:linear-gradient(to right,transparent,#000 35%); -webkit-mask-image:linear-gradient(to right,transparent,#000 35%); }
.pp-an { --line:#dce4fa; --muted:#34436d; --soft:#4c5e87; }
.pp-an-home { position:absolute; right:24px; top:3px; color:#4b669d; font-size:11px; text-decoration:none; }
.pp-an-layout { display:flex; flex-direction:column; gap:15px; }
.pp-an-header-group { display:flex; flex-direction:column; align-items:flex-start; gap:16px; }.pp-an-header { display:flex; align-items:center; justify-content:space-between; width:100%; gap:16px; }.pp-an-title-group { display:flex; align-items:center; gap:16px; }.pp-an-logo { display:grid; place-items:center; width:48px; height:47px; border-radius:12px; background:linear-gradient(140deg,#0bb9ff,#0076ff 70%,#0044dc); box-shadow:0 4px 6px #2566d63b,inset 0 1px 1px #55c5ff; }.pp-an-logo .pp-an-icon { color:white; width:32px; height:32px; }.pp-an .pp-an-h1 { font-size:23px; font-weight:800; line-height:1.15; letter-spacing:-.9px; }.pp-an-title-group p { margin:1px 0 0; font-size:13px; color:#1c2d68; }.pp-an-header-actions { display:flex; align-items:center; gap:10px; }
.pp-an-icon { display:block; flex:none; width:26px; height:27px; color:#0751ff; }
.pp-an-date { display:flex; align-items:center; gap:9px; min-height:38px; padding:8px 13px; border:1px solid #d7dcff; border-radius:16px; color:#0751ff; background:linear-gradient(#fff,#f4f7ff); box-shadow:0 4px 5px #495cdb24,inset 0 1px 1px white; }.pp-an-date .pp-an-icon { width:20px; height:20px; }.pp-an-date select { border:0; background:transparent; color:#080e43; font:750 13px/1.3 Inter,sans-serif; cursor:pointer; }
.pp-an .pp-tabs { display:flex; gap:0; width:fit-content; border:1px solid #c4d0ff; border-radius:20px; background:linear-gradient(#fff,#f3f7ff); box-shadow:0 3px 5px #495cdb26; overflow:hidden; }.pp-an .pp-tab { box-sizing:border-box; display:flex; justify-content:center; min-width:130px; padding:9px 18px; margin:0; border:0; border-radius:20px; color:#080e43; font-size:13px; font-weight:750; }.pp-an .pp-tab[aria-selected="true"] { color:white; background:linear-gradient(#078cff,#0751ff 70%,#0040d6); box-shadow:0 3px 5px #495cdb26; }
.pp-an .pp-kpis { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:13px; }.pp-an .pp-kpi { position:relative; overflow:hidden; min-height:120px; padding:15px 18px; border:1px solid #dfd6ff; border-radius:19px; background:linear-gradient(115deg,#fff,#f7f0ff); box-shadow:0 3px 5px #495cdb20,inset 0 1px 1px white; gap:6px; }.pp-an .pp-kpi:nth-child(2) { background:linear-gradient(115deg,#fff,#edf7ff); border-color:#d8e5ff; }.pp-an .pp-kpi:nth-child(3) { background:linear-gradient(115deg,#fff,#e8f8f3); border-color:#d7eced; }.pp-an .pp-kpi:nth-child(4) { background:linear-gradient(115deg,#fff,#fff3f0); border-color:#ebddf9; }
.pp-an .pp-kpi-top { position:relative; z-index:1; display:flex; justify-content:flex-start; gap:14px; }.pp-an-kpi-icon { display:grid; place-items:center; width:41px; height:40px; flex:none; border-radius:10px; color:white; background:linear-gradient(145deg,#d685ff,#ab43ed); box-shadow:0 3px 5px #9c4adc24; }.pp-an-kpi-icon .pp-an-icon { width:27px; height:27px; color:white; }.pp-an .pp-kpi:nth-child(2) .pp-an-kpi-icon { background:linear-gradient(145deg,#1b9fff,#63bcff); box-shadow:0 3px 5px #3499e833; }.pp-an .pp-kpi:nth-child(3) .pp-an-kpi-icon { background:linear-gradient(145deg,#09c68b,#4ad5b0); box-shadow:0 3px 5px #34bda133; }.pp-an .pp-kpi:nth-child(4) .pp-an-kpi-icon { background:linear-gradient(145deg,#ff985c,#ffc1a2); box-shadow:0 3px 5px #de7d3733; }
.pp-an .pp-dash { border:0; }.pp-an .pp-kpi-top .pp-dash { display:block; font-size:13px; font-weight:800; letter-spacing:-.4px; line-height:1.25; }.pp-an .pp-range { display:block; margin-top:4px; font-size:10px; color:#56648e; }.pp-an .pp-kpi-row { margin-left:55px; margin-top:-2px; }.pp-an .pp-kpi-value { font-size:26px; font-weight:800; letter-spacing:-.7px; line-height:1.15; }.pp-an .pp-hint { position:relative; z-index:1; font-size:12px; color:#3d4f82; }.pp-an .pp-kpi-row .pp-spark { position:absolute; bottom:12px; right:0; width:35%; max-width:110px; color:#b055ff; opacity:.85; }.pp-an .pp-kpi:nth-child(2) .pp-spark { color:#268bff; }.pp-an .pp-kpi:nth-child(3) .pp-spark { color:#0dc48b; }.pp-an .pp-kpi:nth-child(4) .pp-spark { color:#ff7b30; }
.pp-an-card,.pp-an-revenue { min-width:0; border:1px solid #d7d4ff; border-radius:18px; padding:15px 17px; color:#080e43; background:linear-gradient(120deg,#ffffffde,#f8faffc9); box-shadow:0 3px 5px #495cdb21,inset 0 1px 1px white; }
.pp-an-revenue { margin-top:15px; padding:14px 18px 17px; }.pp-an-revenue-header { display:flex; justify-content:space-between; align-items:center; gap:16px; margin-bottom:7px; }.pp-an-revenue-header h2 { display:flex; align-items:center; gap:11px; margin:0; font-size:15px; font-weight:750; letter-spacing:-.5px; }
.pp-an-button { display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:5px 13px; border:1px solid #bfccff; border-radius:17px; background:linear-gradient(#fff,#eef2ff); color:#0751ff; box-shadow:0 2px 3px #495cdb24; font:700 12px/1.3 Inter,sans-serif; text-decoration:none; cursor:pointer; white-space:nowrap; }.pp-an-button .pp-an-icon { width:15px; height:15px; }.pp-an-button:disabled { opacity:.6; cursor:wait; }
.pp-an-group { display:flex; flex-direction:column; gap:12px; padding:14px 16px 18px; margin:0 -16px; border:1px solid #e1e5ff; border-radius:27px; background:linear-gradient(120deg,#ffffff99,#f5f8ff66); box-shadow:inset 0 0 0 1px white; }.pp-an .pp-h2 { display:flex; align-items:center; gap:11px; margin:0; padding-left:4px; font-size:15px; font-weight:750; line-height:1.3; letter-spacing:-.5px; }
.pp-an .pp-g3 { grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }.pp-an .pp-g2 { grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.pp-an .pp-card-head { gap:10px; margin-bottom:12px; }.pp-an .pp-card-title { display:inline-flex; align-items:center; gap:10px; font-size:13px; font-weight:750; line-height:1.3; letter-spacing:-.3px; }.pp-an .pp-card-title>.pp-an-icon { width:26px; height:27px; color:var(--an-accent,#0751ff); }.pp-an .pp-card-value strong { font-size:23px; font-weight:800; letter-spacing:-.5px; line-height:1.2; }.pp-an .pp-card-value span { display:block; font-size:11px; color:#263b74; }.pp-an .pp-card-value { max-width:48%; }
.pp-an .pp-chart { --series-1:#0751ff; --fill:#0751ff; --grid:#e5e9fb; --axis-text:#172053; --tip-bg:#fff; --tip-text:#080e43; --surface:#fff; font-family:inherit; }.pp-an .pp-an-chart-card .pp-chart { --series-1:var(--an-accent); --fill:var(--an-accent); }.pp-an .pp-multi { --s1:#077aff; --s2:#8845ff; --grid:#e3e7fb; --axis-text:#172053; --tip-bg:#fff; --tip-text:#080e43; --surface:#fff; font-family:inherit; }.pp-an .pp-legend { margin-top:10px; gap:25px; font-size:12px; }.pp-an .pp-multi .pp-key { width:10px; height:10px; border-radius:50%; }
.pp-an .pp-empty { min-height:160px; padding:14px; gap:10px; }.pp-an .pp-empty p { color:#18245b; font-size:13px; }.pp-an .pp-empty>.pp-an-icon { width:49px; height:49px; color:#9372ff; filter:drop-shadow(0 4px 2px #a59aff44); }.pp-an .pp-an-empty-card .pp-empty { min-height:130px; }.pp-an-empty-card .pp-card-head>.pp-card-title>.pp-an-icon { color:#bb35ff; }
.pp-an .pp-donut-wrap { flex-wrap:nowrap; justify-content:space-between; gap:16px; }.pp-an .pp-donut-wrap>.pp-empty { flex:1; min-width:0; }.pp-an .pp-legend-list { gap:5px; }.pp-an .pp-legend-list button { font-size:12px; }.pp-an .pp-legend-list .zero { color:#1d2d64; }.pp-an-empty-ring { width:110px; height:110px; border:22px solid #ddd8ff; border-right-color:#bbadff; border-top-color:#9675ff; border-radius:50%; display:grid; place-items:center; transform:rotate(-20deg); }.pp-an-empty-ring .pp-an-icon { width:30px; height:30px; color:#9c80ff; transform:rotate(20deg); }
.pp-an .pp-funnel { grid-template-columns:repeat(4,minmax(0,1fr)); }.pp-an .pp-funnel>div { border-left-color:#c9c4ff; padding:4px 20px; gap:4px; }.pp-an .pp-funnel>div:first-child { padding-left:0; }.pp-an .pp-funnel strong { font-size:24px; font-weight:800; }.pp-an .pp-funnel .pp-hint { font-size:11px; }.pp-an .pp-funnel .pp-dash { font-weight:750; }
.pp-an .pp-top { border-color:#d4def6; border-radius:12px; }.pp-an .pp-top th { background:#edf3ff; color:#1c306a; font-weight:750; }.pp-an .pp-top td { border-color:#e1e8f8; }.pp-an .pp-bar-track { background:#e2e8fb; }.pp-an .pp-bar-track>div { background:linear-gradient(90deg,#8e67ff,#0751ff); }.pp-an .pp-foot { text-align:left; padding:20px 12px 8px; border-color:#d9e3f9; gap:2px; }
.pp-analytics-page :is(a,button,select):focus-visible { outline:3px solid #0751ff; outline-offset:3px; }
@media(max-width:950px) { .pp-an .pp-kpi { padding:14px; }.pp-an .pp-kpi-top { gap:10px; }.pp-an .pp-kpi-value { font-size:23px; }.pp-an .pp-kpi-row { margin-left:50px; }.pp-an .pp-card-title { font-size:13px; gap:7px; }.pp-an .pp-card-value strong { font-size:20px; }.pp-an .pp-card-title>.pp-an-icon { width:23px; }.pp-an-card { padding:13px; }.pp-an .pp-donut-wrap { flex-wrap:wrap; justify-content:center; }.pp-an .pp-legend-list { gap:4px; } }
@media(max-width:700px) { .pp-analytics-page { padding:16px 14px 25px; }.pp-an .pp-kpis,.pp-an .pp-g3,.pp-an .pp-g2 { grid-template-columns:repeat(2,minmax(0,1fr)); }.pp-an-group { padding:13px 10px; margin:0 -7px; border-radius:21px; }.pp-an .pp-kpi-row { margin-left:0; margin-top:4px; }.pp-an .pp-kpi-top .pp-dash { font-size:13px; }.pp-an .pp-kpi-top { gap:9px; }.pp-an-kpi-icon { width:34px; height:34px; border-radius:9px; }.pp-an-kpi-icon .pp-an-icon { width:24px; height:24px; }.pp-an .pp-kpi { min-height:124px; }.pp-an .pp-funnel { grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px 0; }.pp-an .pp-h2 { font-size:15px; }.pp-an .pp-an-h1 { font-size:22px; }.pp-an-revenue { padding:13px 8px; }.pp-an-revenue-header { padding:0 5px; }.pp-an-revenue-header h2 { font-size:14px; gap:7px; } }
@media(max-width:480px) { .pp-an .pp-g3,.pp-an .pp-g2 { grid-template-columns:minmax(0,1fr); }.pp-an-title-group { gap:11px; }.pp-an-logo { width:42px; height:42px; }.pp-an .pp-an-h1 { font-size:20px; }.pp-an-date { padding:8px; gap:5px; }.pp-an-date select { font-size:12px; }.pp-an .pp-tab { min-width:115px; }.pp-an .pp-donut-wrap { flex-wrap:nowrap; }.pp-an-revenue-header { gap:8px; }.pp-an-revenue-header h2 { font-size:13px; }.pp-an-button { padding:5px 9px; font-size:11px; } }

@media(max-width:950px) { .pp-an .pp-g3 { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:700px) { .pp-an .pp-g2 { grid-template-columns:minmax(0,1fr); } }
@media(max-width:600px) { .pp-an .pp-g3 { grid-template-columns:minmax(0,1fr); } }

`;

/** One small chart card in the Sales Channel / Customer Service grids. */
function ChartCard({
  title,
  value,
  sub,
  data,
  labels,
  format,
  axis,
  tone,
  note,
}: {
  title: string;
  value: string;
  sub: string;
  data: number[];
  labels: string[];
  format: (n: number) => string;
  axis?: (n: number) => string;
  tone?: "ink" | "green";
  note: string;
}) {
  const accent = chartStyle(title);
  return (
    <section
      className="pp-an-card pp-an-chart-card"
      style={{ "--an-accent": accent.color } as React.CSSProperties}
    >
      <div className="pp-card-head">
        <span className="pp-card-title pp-dash" title={note}>
          <AnalyticsIcon name={accent.icon} />
          {title}
        </span>
        <div className="pp-card-value">
          <strong>{value}</strong>
          <span>{sub}</span>
        </div>
      </div>
      <AreaChart
        data={labels.map((l, i) => ({ label: l, value: data[i] ?? 0 }))}
        format={format}
        axisFormat={axis}
        label={`${title} per day`}
        height={150}
        tone={tone}
        peakLabel={false}
      />
    </section>
  );
}

function EmptyCard({
  title,
  value,
  sub,
  heading,
  text,
  action,
}: {
  title: string;
  value?: string;
  sub: string;
  heading: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <section className="pp-an-card pp-an-empty-card">
      <div className="pp-card-head">
        <span className="pp-card-title pp-dash">
          <AnalyticsIcon
            name={
              /Revenue/.test(title)
                ? "gift"
                : /Cancellation/.test(title)
                  ? "cancel"
                  : "tag"
            }
          />
          {title}
        </span>
        {value !== undefined ? (
          <div className="pp-card-value">
            <strong style={{ fontSize: 14, color: "var(--soft)" }}>
              {value}
            </strong>
          </div>
        ) : null}
      </div>
      <s-text color="subdued">{sub}</s-text>
      <div className="pp-empty">
        <s-text type="strong">{heading}</s-text>
        <p>{text}</p>
        {action}
      </div>
    </section>
  );
}

export default function Analytics() {
  const d = useLoaderData<typeof loader>();
  const { days, currency, labels, kpis, lines, features } = d;
  const navigate = useNavigate();
  const navigation = useNavigation();
  const [params] = useSearchParams();
  const fetcher = useFetcher<typeof action>();
  const tab = params.get("tab") === "tracking" ? "tracking" : "editing";
  const [activeType, setActiveType] = useState<string | null>(null);
  const [table, setTable] = useState(false);

  const money = (n: number) => formatMoney(n, currency);
  const moneyAxis = (n: number) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);
  const pct2 = (n: number) => `${n.toFixed(2)}%`;
  const pct1 = (n: number) => `${n.toFixed(1)}%`;
  const pct0 = (n: number) => `${Math.round(n)}%`;
  const rate = (a: number, b: number) => (b ? (a / b) * 100 : 0);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  const go = (next: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) p.set(k, v);
    navigate(`?${p}`, { replace: true });
  };
  const pending = (field: string) => fetcher.formData?.get("field") === field;
  const turnOn = (field: (typeof TOGGLES)[number]) => (
    <button
      type="button"
      className="pp-an-button"
      disabled={pending(field)}
      aria-busy={pending(field)}
      onClick={() => fetcher.submit({ field }, { method: "post" })}
    >
      Turn it on
    </button>
  );

  const kpiTiles = [
    {
      label: "Revenue",
      value: money(kpis.revenue),
      hint: `From ${kpis.upsells} paid upsells`,
      data: lines.revenue,
    },
    {
      label: "Support Time Saved",
      value: formatDuration(kpis.minutes),
      hint: `${kpis.supportEdits} support edits`,
      data: lines.minutes,
    },
    {
      label: "Revenue per Edit",
      value: money(kpis.perEdit),
      hint: `${money(kpis.revenue)} ÷ ${kpis.editedOrders} edited orders`,
      data: lines.perEdit,
    },
    {
      label: "Edited Orders",
      value: kpis.editedOrders.toLocaleString(),
      hint: "",
      data: lines.editedOrders,
    },
  ];
  const resolved = kpis.upsells + kpis.declines;
  const totalUnits = sum(d.topProducts.map((p) => p.units));
  const slices: Slice[] = d.editTypes.map((t) => ({
    key: t.key,
    label: t.label,
    value: t.value,
    color: t.color,
  }));
  const reasonMax = Math.max(1, ...d.reasons.map((r) => r.count));

  return (
    <main className="pp-analytics-page">
      <style>{STYLE}</style>
      <Link className="pp-an-home" to="/app">
        Home
      </Link>
      <div className="pp-an pp-cq">
        <div className="pp-an-layout">
          {/* Header */}
          <div className="pp-an-header-group">
            <header className="pp-an-header">
              <div className="pp-an-title-group">
                <span className="pp-an-logo">
                  <AnalyticsIcon name="bars" />
                </span>
                <div>
                  <h1 className="pp-an-h1">Analytics</h1>
                  <p>Last processed Just now</p>
                </div>
              </div>
              <div className="pp-an-header-actions">
                {navigation.state === "loading" ? (
                  <s-spinner size="base" accessibilityLabel="Loading" />
                ) : null}
                <label className="pp-an-date">
                  <AnalyticsIcon name="calendar" />
                  <select
                    aria-label="Date range"
                    value={days}
                    onChange={(event) => go({ range: event.target.value })}
                  >
                    {RANGES.map((range) => (
                      <option key={range} value={range}>
                        Last {range} days
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </header>
            <div className="pp-tabs" role="tablist" aria-label="Analytics">
              <button
                type="button"
                role="tab"
                className="pp-tab"
                aria-selected={tab === "editing"}
                onClick={() => go({ tab: "editing" })}
              >
                Order Editing
              </button>
              <button
                type="button"
                role="tab"
                className="pp-tab"
                aria-selected={tab === "tracking"}
                onClick={() => go({ tab: "tracking" })}
              >
                Tracking
              </button>
            </div>
          </div>

          {tab === "editing" ? (
            <>
              {/* KPIs + main chart */}
              <div className="pp-an-overview">
                <div className="pp-cq">
                  <div className="pp-kpis">
                    {kpiTiles.map((t, index) => (
                      <div className="pp-kpi" key={t.label}>
                        <div className="pp-kpi-top">
                          <span className="pp-an-kpi-icon">
                            <AnalyticsIcon
                              name={
                                ["revenue", "clock", "layers", "cart"][index]
                              }
                            />
                          </span>
                          <span>
                            <span className="pp-dash">{t.label}</span>
                            <span className="pp-range">Last {days} days</span>
                          </span>
                        </div>
                        <div className="pp-kpi-row">
                          <span className="pp-kpi-value">{t.value}</span>
                          <Sparkline data={t.data} />
                        </div>
                        {t.hint ? (
                          <span className="pp-hint">{t.hint}</span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
                <section className="pp-an-revenue">
                  <s-stack gap="small">
                    <div className="pp-an-revenue-header">
                      <h2>
                        <AnalyticsIcon name="chart" />
                        Revenue Overview
                      </h2>
                      <button
                        type="button"
                        className="pp-an-button"
                        onClick={() => setTable((v) => !v)}
                      >
                        <AnalyticsIcon name="table" />
                        {table ? "Show as chart" : "Show as table"}
                      </button>
                    </div>
                    {table ? (
                      <s-table variant="auto">
                        <s-table-header-row>
                          <s-table-header listSlot="primary">
                            Day
                          </s-table-header>
                          <s-table-header format="currency">
                            Checkout
                          </s-table-header>
                          <s-table-header format="currency">
                            Post Purchase
                          </s-table-header>
                        </s-table-header-row>
                        <s-table-body>
                          {labels.map((l, i) => (
                            <s-table-row key={l}>
                              <s-table-cell>{shortDate(l)}</s-table-cell>
                              <s-table-cell>
                                {money(lines.checkout[i])}
                              </s-table-cell>
                              <s-table-cell>
                                {money(lines.revenue[i])}
                              </s-table-cell>
                            </s-table-row>
                          ))}
                        </s-table-body>
                      </s-table>
                    ) : (
                      <MultiAreaChart
                        labels={labels}
                        series={[
                          {
                            key: "checkout",
                            label: "Checkout",
                            values: lines.checkout,
                          },
                          {
                            key: "post",
                            label: "Post Purchase",
                            values: lines.revenue,
                          },
                        ]}
                        format={money}
                        axisFormat={moneyAxis}
                        label="Upsell revenue per day: checkout and post purchase"
                      />
                    )}
                  </s-stack>
                </section>
              </div>

              {/* Sales Channel */}
              <section className="pp-an-group">
                <h2 className="pp-h2">
                  <AnalyticsIcon name="bars" />
                  Sales Channel
                </h2>
                <div className="pp-g3">
                  <ChartCard
                    title="Upsell Conversion Rate"
                    value={pct2(rate(kpis.upsells, kpis.orders))}
                    sub={`${kpis.upsells} / ${kpis.orders.toLocaleString()} orders`}
                    data={lines.conversion}
                    labels={labels}
                    format={pct2}
                    axis={pct0}
                    note="Paid upsells ÷ all orders in the period."
                  />
                  <ChartCard
                    title="Payment Capture Rate"
                    value={pct1(rate(kpis.upsells, resolved))}
                    sub={`${kpis.upsells} paid / ${resolved} resolved`}
                    data={lines.capture}
                    labels={labels}
                    format={pct1}
                    axis={pct0}
                    tone="green"
                    note="Offers that were paid ÷ offers the customer answered (paid or declined)."
                  />
                  <ChartCard
                    title="Edit to Upsell Rate"
                    value={pct2(rate(kpis.upsells, kpis.editedOrders))}
                    sub={`${kpis.upsells} / ${kpis.editedOrders} edited orders`}
                    data={lines.editToUpsell}
                    labels={labels}
                    format={pct2}
                    axis={pct0}
                    note="Paid upsells ÷ orders customers edited."
                  />
                  <ChartCard
                    title="Revenue"
                    value={money(kpis.revenue)}
                    sub={`Last ${days} days`}
                    data={lines.revenue}
                    labels={labels}
                    format={money}
                    axis={moneyAxis}
                    note="Revenue from paid upsells."
                  />
                  <ChartCard
                    title="Upsell vs. AOV"
                    value={
                      kpis.upsellVsAov === null
                        ? "—"
                        : `+${pct1(kpis.upsellVsAov)}`
                    }
                    sub={
                      kpis.upsellVsAov === null
                        ? "No orders with a total yet"
                        : `${money(kpis.avgUpsell)} average upsell on a ${money(kpis.aov)} order`
                    }
                    data={lines.upsellVsAov}
                    labels={labels}
                    format={pct1}
                    axis={pct0}
                    note="How much the average upsell adds to the original order."
                  />
                  <ChartCard
                    title="Average Upsell Value"
                    value={money(kpis.avgUpsell)}
                    sub={`${money(kpis.revenue)} ÷ ${kpis.upsells} orders`}
                    data={lines.avgUpsell}
                    labels={labels}
                    format={money}
                    axis={moneyAxis}
                    note="Upsell revenue ÷ paid upsells."
                  />
                </div>

                <div className="pp-g2">
                  <ChartCard
                    title="Self-serve Edit Rate"
                    value={pct2(rate(kpis.editedOrders, kpis.orders))}
                    sub={`${kpis.editedOrders} / ${kpis.orders.toLocaleString()} orders`}
                    data={lines.editRate}
                    labels={labels}
                    format={pct2}
                    axis={pct0}
                    note="Orders customers edited themselves ÷ all orders."
                  />
                  <section className="pp-an-card">
                    <s-stack gap="small">
                      <div className="pp-card-head">
                        <span className="pp-card-title pp-dash">
                          <AnalyticsIcon name="trophy" />
                          Top Upsell Products
                        </span>
                        <Link className="pp-an-button" to="/app/strategies">
                          View all
                        </Link>
                      </div>
                      <s-stack direction="inline" gap="base">
                        <s-text type="strong">{money(kpis.revenue)}</s-text>
                        <s-text>
                          <s-text type="strong">{totalUnits}</s-text> units
                        </s-text>
                      </s-stack>
                      {d.topProducts.length ? (
                        <div className="pp-top">
                          <table>
                            <thead>
                              <tr>
                                <th>Product</th>
                                <th className="num">Units</th>
                                <th className="num">Revenue</th>
                                <th className="num">
                                  <span
                                    className="pp-dash"
                                    title="Revenue per unit compared with the average upsell value"
                                  >
                                    Benchmark
                                  </span>
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {d.topProducts.map((p) => (
                                <tr key={p.id}>
                                  <td>
                                    <div className="pp-prod">
                                      {p.image ? (
                                        <img src={p.image} alt="" />
                                      ) : (
                                        <span className="ph" />
                                      )}
                                      <span>{p.title}</span>
                                    </div>
                                  </td>
                                  <td className="num">{p.units}</td>
                                  <td className="num">{money(p.revenue)}</td>
                                  <td className="num">
                                    <span
                                      className={`pp-bench ${p.benchmark >= 0 ? "up" : "down"}`}
                                    >
                                      {p.benchmark >= 0 ? "+" : ""}
                                      {Math.round(p.benchmark)}%
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="pp-empty" style={{ minHeight: 160 }}>
                          <AnalyticsIcon name="bag" />
                          <p>No upsells paid in the last {days} days.</p>
                        </div>
                      )}
                    </s-stack>
                  </section>
                </div>

                <section className="pp-an-card">
                  <s-stack gap="base">
                    <span
                      className="pp-card-title pp-dash"
                      style={{ alignSelf: "flex-start" }}
                    >
                      <AnalyticsIcon name="funnel" />
                      Checkout Upsell Funnel
                    </span>
                    <div className="pp-cq">
                      <div className="pp-funnel">
                        {[
                          {
                            label: "Views",
                            value: "0",
                            hint: "checkouts shown an offer",
                          },
                          {
                            label: "Add-clicks",
                            value: "0",
                            hint: "checkouts that added one",
                          },
                          {
                            label: "Conversions",
                            value: "0",
                            hint: "orders that kept the upsell",
                          },
                          {
                            label: "Revenue",
                            value: money(0),
                            hint: "confirmed upsell revenue",
                          },
                        ].map((f) => (
                          <div key={f.label}>
                            <span
                              className="pp-dash"
                              style={{ alignSelf: "flex-start", fontSize: 13 }}
                            >
                              {f.label}
                            </span>
                            <strong>{f.value}</strong>
                            <span className="pp-hint">{f.hint}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </s-stack>
                </section>
              </section>

              {/* Customer Service */}
              <section className="pp-an-group">
                <h2 className="pp-h2">
                  <AnalyticsIcon name="support" />
                  Customer Service
                </h2>
                <div className="pp-g2">
                  <section className="pp-an-card">
                    <s-stack gap="small">
                      <span
                        className="pp-card-title pp-dash"
                        style={{ alignSelf: "flex-start" }}
                      >
                        Edit Types
                      </span>
                      <span className="pp-kpi-value" style={{ fontSize: 24 }}>
                        {kpis.edits}
                      </span>
                      <div className="pp-donut-wrap">
                        {kpis.edits ? (
                          <Donut
                            slices={slices}
                            label="Order edits by type"
                            active={activeType}
                            onActive={setActiveType}
                          />
                        ) : (
                          <div
                            className="pp-empty pp-an-donut-empty"
                            style={{ minHeight: 180 }}
                          >
                            <div
                              className="pp-an-empty-ring"
                              aria-hidden="true"
                            >
                              <AnalyticsIcon name="layers" />
                            </div>
                            <p>No order edits in the last {days} days.</p>
                          </div>
                        )}
                        <ul className="pp-legend-list" aria-label="Edit types">
                          {slices.map((s) => (
                            <li key={s.key}>
                              <button
                                type="button"
                                className={s.value ? "" : "zero"}
                                onPointerEnter={() =>
                                  setActiveType(s.value ? s.key : null)
                                }
                                onPointerLeave={() => setActiveType(null)}
                              >
                                <span
                                  className="pp-dot"
                                  style={{
                                    background: s.color,
                                    opacity: s.value ? 1 : 0.45,
                                  }}
                                />
                                {s.label}
                                {s.value ? (
                                  <s-text color="subdued">{s.value}</s-text>
                                ) : null}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </s-stack>
                  </section>
                  <ChartCard
                    title="Support Cost Savings"
                    value={money(kpis.supportCost)}
                    sub={`${kpis.supportEdits} support edits`}
                    data={lines.supportCost}
                    labels={labels}
                    format={money}
                    axis={moneyAxis}
                    note="Cost per edit type is set under Settings → Analytics."
                  />
                </div>

                <div className="pp-g3">
                  {features.giftCard ? (
                    <EmptyCard
                      title="Revenue Saved"
                      value="–"
                      sub="via gift card conversions"
                      heading="No gift card conversions yet"
                      text="When a customer takes the gift card instead of a refund, the kept revenue shows here."
                    />
                  ) : (
                    <EmptyCard
                      title="Revenue Saved"
                      value="–"
                      sub="via gift card conversions"
                      heading="Gift-card conversion is turned off"
                      text="Offer a gift card instead of a refund when a customer cancels, and keep the revenue."
                      action={
                        <Link
                          className="pp-an-button"
                          to="/app/app-blocks/cancel"
                        >
                          Turn it on
                        </Link>
                      }
                    />
                  )}

                  {!features.cancel ? (
                    <EmptyCard
                      title="Cancellation Reasons"
                      sub="Why customers cancel"
                      heading="Self-service cancellation is turned off"
                      text="Let customers cancel themselves - and tell you why they did."
                      action={turnOn("allowCancel")}
                    />
                  ) : d.reasons.length ? (
                    <section className="pp-an-card">
                      <s-stack gap="base">
                        <s-stack gap="small-300">
                          <span
                            className="pp-card-title pp-dash"
                            style={{ alignSelf: "flex-start" }}
                          >
                            Cancellation Reasons
                          </span>
                          <s-text color="subdued">Why customers cancel</s-text>
                        </s-stack>
                        <div className="pp-bars">
                          {d.reasons.map((r) => (
                            <div className="pp-bar-row" key={r.reason}>
                              <span>{r.reason}</span>
                              <s-text color="subdued">{r.count}</s-text>
                              <div className="pp-bar-track">
                                <div
                                  style={{
                                    width: `${(r.count / reasonMax) * 100}%`,
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </s-stack>
                    </section>
                  ) : (
                    <EmptyCard
                      title="Cancellation Reasons"
                      sub="Why customers cancel"
                      heading="No cancellations yet"
                      text={`No customer cancelled an order in the last ${days} days.`}
                    />
                  )}

                  {features.discount ? (
                    <EmptyCard
                      title="Discount Codes Applied"
                      value="–"
                      sub="codes applied"
                      heading="No codes applied yet"
                      text="Codes customers add after checkout show here."
                    />
                  ) : (
                    <EmptyCard
                      title="Discount Codes Applied"
                      value="–"
                      sub="codes applied"
                      heading="Forgotten discount codes are turned off"
                      text="Let customers apply a code they forgot at checkout, instead of emailing support."
                      action={turnOn("allowDiscountCode")}
                    />
                  )}
                </div>
              </section>
            </>
          ) : (
            /* Tracking tab */
            <s-stack gap="base">
              <div className="pp-an-overview">
                <div className="pp-cq">
                  <div className="pp-kpis">
                    {[
                      {
                        label: "Tracking Lookups",
                        value: d.tracking.lookups.toLocaleString(),
                        hint: "Searches on the status page",
                        data: lines.lookups,
                      },
                      {
                        label: "Orders Found",
                        value: d.tracking.found.toLocaleString(),
                        hint: "Order number and email matched",
                        data: lines.lookups.map(
                          (n, i) => (n * lines.foundRate[i]) / 100,
                        ),
                      },
                      {
                        label: "Not Found",
                        value: d.tracking.notFound.toLocaleString(),
                        hint: "Wrong number or email",
                        data: lines.lookups.map(
                          (n, i) => n - (n * lines.foundRate[i]) / 100,
                        ),
                      },
                      {
                        label: "WISMO Savings",
                        value: money(d.tracking.wismoSaved),
                        hint: `Lookups × ${d.tracking.wismoRate}% deflected × cost per ticket`,
                        data: lines.lookups,
                      },
                    ].map((t, index) => (
                      <div className="pp-kpi" key={t.label}>
                        <div className="pp-kpi-top">
                          <span className="pp-an-kpi-icon">
                            <AnalyticsIcon
                              name={
                                ["revenue", "clock", "layers", "cart"][index]
                              }
                            />
                          </span>
                          <span>
                            <span className="pp-dash">{t.label}</span>
                            <span className="pp-range">Last {days} days</span>
                          </span>
                        </div>
                        <div className="pp-kpi-row">
                          <span className="pp-kpi-value">{t.value}</span>
                          <Sparkline data={t.data} />
                        </div>
                        <span className="pp-hint">{t.hint}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <section className="pp-an-revenue">
                  {d.tracking.lookups ? (
                    <AreaChart
                      data={labels.map((l, i) => ({
                        label: l,
                        value: lines.lookups[i],
                      }))}
                      format={(n) => `${n} lookups`}
                      label="Tracking lookups per day"
                    />
                  ) : (
                    <div className="pp-empty">
                      <s-text type="strong">No tracking lookups yet</s-text>
                      <p>
                        {features.tracking
                          ? "Link the status page from your store's menu or shipping emails so customers can find it."
                          : "The tracking page is turned off, so customers can't look up their orders."}
                      </p>
                      {features.tracking ? (
                        <s-button href={d.trackingUrl} target="_blank">
                          Open status page
                        </s-button>
                      ) : (
                        turnOn("trackingEnabled")
                      )}
                    </div>
                  )}
                </section>
              </div>

              <div className="pp-g2">
                <ChartCard
                  title="Found Rate"
                  value={pct1(rate(d.tracking.found, d.tracking.lookups))}
                  sub={`${d.tracking.found} / ${d.tracking.lookups} lookups`}
                  data={lines.foundRate}
                  labels={labels}
                  format={pct1}
                  axis={pct0}
                  tone="green"
                  note="Lookups that found an order ÷ all lookups."
                />
                <section className="pp-an-card">
                  <s-stack gap="base">
                    <s-stack gap="small-300">
                      <span
                        className="pp-card-title pp-dash"
                        style={{ alignSelf: "flex-start" }}
                      >
                        Order Status When Tracked
                      </span>
                      <s-text color="subdued">
                        Fulfillment status of the orders customers looked up
                      </s-text>
                    </s-stack>
                    {d.tracking.statuses.length ? (
                      <div className="pp-bars">
                        {d.tracking.statuses.map((s) => (
                          <div className="pp-bar-row" key={s.status}>
                            <span>{STATUS_LABEL[s.status] ?? s.status}</span>
                            <s-text color="subdued">{s.count}</s-text>
                            <div className="pp-bar-track">
                              <div
                                style={{
                                  width: `${(s.count / Math.max(1, d.tracking.found)) * 100}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="pp-empty" style={{ minHeight: 160 }}>
                        <p>No orders tracked in the last {days} days.</p>
                      </div>
                    )}
                  </s-stack>
                </section>
              </div>
            </s-stack>
          )}

          {d.ordersCapped ? (
            <s-text color="subdued">
              Order counts include the most recent 2,000 orders in this period.
            </s-text>
          ) : null}

          <div className="pp-foot">
            <s-text type="strong">Amplio</s-text>
            <s-text color="subdued">
              Helping Shopify merchants grow revenue with post-purchase upsells
            </s-text>
          </div>
        </div>
      </div>
    </main>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
