import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useNavigation, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { parseSupportCosts, type EditTypeKey } from "../lib/support-costs";
import { formatMoney } from "../components/ui";
import { AreaChart, Donut, MultiAreaChart, Sparkline, shortDate, type Slice } from "../components/charts";

const RANGES = [7, 30, 90] as const;
/** Shopify only lets apps read the last 60 days of orders without read_all_orders. */
const ORDER_PAGES = 8;

type Admin = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

/** Orders per day (UTC) for the range, cached for 10 minutes per shop and range. */
const orderCache = new Map<string, { at: number; perDay: Record<string, number>; capped: boolean }>();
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
    const data: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { createdAt: string }[] } | undefined = (
      await res.json()
    ).data?.orders;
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

  const [settings, events, edits, lookups, shopRes, orders] = await Promise.all([
    getSettings(shop),
    db.offerEvent.findMany({
      where: { shop, createdAt: { gte: since } },
      select: {
        type: true,
        revenue: true,
        orderTotal: true,
        createdAt: true,
        offer: { select: { productId: true, productTitle: true, productImage: true } },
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
  ]);
  const shopData = (await shopRes.json()).data?.shop;

  const labels: string[] = [];
  for (let i = days - 1; i >= 0; i--) labels.push(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10));
  const blank = () => new Map(labels.map((l) => [l, 0]));
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const round = (n: number) => Math.round(n * 100) / 100;
  const pct = (a: number, b: number) => (b ? Math.min(100, (a / b) * 100) : 0);

  // Upsell events.
  const revenue = blank(), accepts = blank(), declines = blank(), upsellSum = blank(), totalSum = blank(), withTotal = blank();
  const products = new Map<string, { title: string; image: string | null; units: number; revenue: number }>();
  let revenueTotal = 0, acceptTotal = 0, declineTotal = 0, aovSum = 0, aovCount = 0, aovUpsell = 0;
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
      const p = products.get(e.offer.productId) ?? { title: e.offer.productTitle, image: e.offer.productImage, units: 0, revenue: 0 };
      p.units++;
      p.revenue += e.revenue;
      products.set(e.offer.productId, p);
    } else if (e.type === "DECLINE") {
      declineTotal++;
      if (declines.has(k)) declines.set(k, declines.get(k)! + 1);
    }
  }

  // Order edits. Minutes and cost saved per edit type come from Settings → Analytics.
  const costs = parseSupportCosts(settings.supportCosts, settings.supportCostPerEdit);
  const typeCost = (action: string) => costs.types[action as EditTypeKey] ?? { on: false, minutes: 0, cost: 0 };
  const editsPerDay = blank(), minutesPerDay = blank(), costPerDay = blank();
  let supportEdits = 0, minutesTotal = 0, costTotal = 0;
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
  const lookupsPerDay = blank(), foundPerDay = blank();
  const statuses = new Map<string, number>();
  for (const t of lookups) {
    const k = day(t.createdAt);
    if (lookupsPerDay.has(k)) {
      lookupsPerDay.set(k, lookupsPerDay.get(k)! + 1);
      if (t.found) foundPerDay.set(k, foundPerDay.get(k)! + 1);
    }
    if (t.found) statuses.set(t.status || "UNKNOWN", (statuses.get(t.status || "UNKNOWN") ?? 0) + 1);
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
      perEdit: series((l) => (editedPerDay.get(l)!.size ? revenue.get(l)! / editedPerDay.get(l)!.size : 0)),
      editedOrders: series((l) => editedPerDay.get(l)!.size),
      conversion: series((l) => pct(accepts.get(l)!, orders.perDay[l] ?? 0)),
      capture: series((l) => pct(accepts.get(l)!, accepts.get(l)! + declines.get(l)!)),
      editToUpsell: series((l) => pct(accepts.get(l)!, editedPerDay.get(l)!.size)),
      upsellVsAov: series((l) => (totalSum.get(l)! ? (upsellSum.get(l)! / totalSum.get(l)!) * 100 : 0)),
      avgUpsell: series((l) => (accepts.get(l)! ? revenue.get(l)! / accepts.get(l)! : 0)),
      editRate: series((l) => pct(editedPerDay.get(l)!.size, orders.perDay[l] ?? 0)),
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
    editTypes: EDIT_TYPES.map((t) => ({ ...t, value: typeCounts.get(t.key) ?? 0 })),
    reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count).slice(0, 6),
    features: {
      giftCard: settings.cancelGiftCardBonus != null && settings.cancelGiftCardBonus > 0,
      cancel: settings.allowCancel,
      discount: settings.allowDiscountCode,
      tracking: settings.trackingEnabled,
    },
    tracking: {
      wismoRate: costs.wismoRate,
      wismoSaved: round((lookups.length * costs.wismoRate * costs.wismoCost) / 100),
      lookups: lookups.length,
      found,
      notFound: lookups.length - found,
      statuses: [...statuses.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
    },
  };
};

/** "Turn it on" buttons in the Customer Service cards. */
const TOGGLES = ["allowCancel", "allowDiscountCode", "trackingEnabled"] as const;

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

const STYLE = `
.pp-an { --line:#ebebeb; --muted:#616161; --soft:#8a8a8a; }
@media (prefers-color-scheme: dark) { :root:where(:not([data-theme="light"])) .pp-an { --line:#333; --muted:#a8a8a8; --soft:#8a8a8a; } }
.pp-an-h1 { margin:0; font-size:1.375rem; line-height:1.75rem; font-weight:650; }
.pp-tabs { display:flex; gap:4px; border-bottom:1px solid var(--line); }
.pp-tab { all:unset; cursor:pointer; padding:8px 14px; font-size:13px; color:var(--muted); border-bottom:2px solid transparent; margin-bottom:-1px; }
.pp-tab:hover { color:inherit; }
.pp-tab:focus-visible { outline:2px solid #005bd3; outline-offset:-2px; border-radius:4px; }
.pp-tab[aria-selected="true"] { color:inherit; border-bottom-color:#303030; font-weight:500; }
.pp-h2 { margin:0; font-size:1.125rem; line-height:1.5rem; font-weight:650; }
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
  return (
    <s-box background="base" border="base" borderRadius="large-100" padding="base">
      <div className="pp-card-head">
        <span className="pp-card-title pp-dash" title={note}>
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
        height={200}
        tone={tone}
        peakLabel={false}
      />
    </s-box>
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
    <s-box background="base" border="base" borderRadius="large-100" padding="base">
      <div className="pp-card-head">
        <span className="pp-card-title pp-dash">{title}</span>
        {value !== undefined ? (
          <div className="pp-card-value">
            <strong style={{ fontSize: 14, color: "var(--soft)" }}>{value}</strong>
          </div>
        ) : null}
      </div>
      <s-text color="subdued">{sub}</s-text>
      <div className="pp-empty">
        <s-text type="strong">{heading}</s-text>
        <p>{text}</p>
        {action}
      </div>
    </s-box>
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
    new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(n);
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
    <s-button onClick={() => fetcher.submit({ field }, { method: "post" })} {...(pending(field) ? { loading: true } : {})}>
      Turn it on
    </s-button>
  );

  const kpiTiles = [
    { label: "Revenue", value: money(kpis.revenue), hint: `From ${kpis.upsells} paid upsells`, data: lines.revenue },
    { label: "Support Time Saved", value: formatDuration(kpis.minutes), hint: `${kpis.supportEdits} support edits`, data: lines.minutes },
    {
      label: "Revenue per Edit",
      value: money(kpis.perEdit),
      hint: `${money(kpis.revenue)} ÷ ${kpis.editedOrders} edited orders`,
      data: lines.perEdit,
    },
    { label: "Edited Orders", value: kpis.editedOrders.toLocaleString(), hint: "", data: lines.editedOrders },
  ];
  const resolved = kpis.upsells + kpis.declines;
  const totalUnits = sum(d.topProducts.map((p) => p.units));
  const slices: Slice[] = d.editTypes.map((t) => ({ key: t.key, label: t.label, value: t.value, color: t.color }));
  const reasonMax = Math.max(1, ...d.reasons.map((r) => r.count));

  return (
    <s-page inlineSize="large">
      <style>{STYLE}</style>
      <s-link slot="breadcrumb-actions" href="/app">
        Home
      </s-link>
      <div className="pp-an pp-cq">
        <s-stack gap="large">
          {/* Header */}
          <s-stack gap="base">
            <s-stack direction="inline" justifyContent="space-between" alignItems="start" gap="base">
              <s-stack gap="small-300">
                <h1 className="pp-an-h1">Analytics</h1>
                <s-text color="subdued">Last processed Just now</s-text>
              </s-stack>
              <s-stack direction="inline" gap="small" alignItems="center">
                {navigation.state === "loading" ? <s-spinner size="base" accessibilityLabel="Loading" /> : null}
                <s-button icon="calendar" commandFor="analytics-range">
                  Last {days} days
                </s-button>
                <s-menu id="analytics-range" accessibilityLabel="Date range">
                  {RANGES.map((r) => (
                    <s-button key={r} onClick={() => go({ range: String(r) })}>
                      Last {r} days
                    </s-button>
                  ))}
                </s-menu>
              </s-stack>
            </s-stack>
            <div className="pp-tabs" role="tablist" aria-label="Analytics">
              <button type="button" role="tab" className="pp-tab" aria-selected={tab === "editing"} onClick={() => go({ tab: "editing" })}>
                Order Editing
              </button>
              <button type="button" role="tab" className="pp-tab" aria-selected={tab === "tracking"} onClick={() => go({ tab: "tracking" })}>
                Tracking
              </button>
            </div>
          </s-stack>

          {tab === "editing" ? (
            <>
              {/* KPIs + main chart */}
              <s-box background="base" border="base" borderRadius="large-100" overflow="hidden">
                <div className="pp-cq">
                  <div className="pp-kpis">
                    {kpiTiles.map((t) => (
                      <div className="pp-kpi" key={t.label}>
                        <div className="pp-kpi-top">
                          <span className="pp-dash">{t.label}</span>
                          <span className="pp-range">Last {days} days</span>
                        </div>
                        <div className="pp-kpi-row">
                          <span className="pp-kpi-value">{t.value}</span>
                          <Sparkline data={t.data} />
                        </div>
                        {t.hint ? <span className="pp-hint">{t.hint}</span> : null}
                      </div>
                    ))}
                  </div>
                </div>
                <s-box padding="base">
                  <s-stack gap="small">
                    <s-stack direction="inline" justifyContent="end">
                      <s-button variant="tertiary" onClick={() => setTable((v) => !v)}>
                        {table ? "Show as chart" : "Show as table"}
                      </s-button>
                    </s-stack>
                    {table ? (
                      <s-table variant="auto">
                        <s-table-header-row>
                          <s-table-header listSlot="primary">Day</s-table-header>
                          <s-table-header format="currency">Checkout</s-table-header>
                          <s-table-header format="currency">Post Purchase</s-table-header>
                        </s-table-header-row>
                        <s-table-body>
                          {labels.map((l, i) => (
                            <s-table-row key={l}>
                              <s-table-cell>{shortDate(l)}</s-table-cell>
                              <s-table-cell>{money(lines.checkout[i])}</s-table-cell>
                              <s-table-cell>{money(lines.revenue[i])}</s-table-cell>
                            </s-table-row>
                          ))}
                        </s-table-body>
                      </s-table>
                    ) : (
                      <MultiAreaChart
                        labels={labels}
                        series={[
                          { key: "checkout", label: "Checkout", values: lines.checkout },
                          { key: "post", label: "Post Purchase", values: lines.revenue },
                        ]}
                        format={money}
                        axisFormat={moneyAxis}
                        label="Upsell revenue per day: checkout and post purchase"
                      />
                    )}
                  </s-stack>
                </s-box>
              </s-box>

              {/* Sales Channel */}
              <s-stack gap="base">
                <h2 className="pp-h2">Sales Channel</h2>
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
                    value={kpis.upsellVsAov === null ? "—" : `+${pct1(kpis.upsellVsAov)}`}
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
                  <s-box background="base" border="base" borderRadius="large-100" padding="base">
                    <s-stack gap="small">
                      <div className="pp-card-head">
                        <span className="pp-card-title pp-dash">Top Upsell Products</span>
                        <s-button href="/app/strategies">View all</s-button>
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
                                  <span className="pp-dash" title="Revenue per unit compared with the average upsell value">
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
                                      {p.image ? <img src={p.image} alt="" /> : <span className="ph" />}
                                      <span>{p.title}</span>
                                    </div>
                                  </td>
                                  <td className="num">{p.units}</td>
                                  <td className="num">{money(p.revenue)}</td>
                                  <td className="num">
                                    <span className={`pp-bench ${p.benchmark >= 0 ? "up" : "down"}`}>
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
                          <p>No upsells paid in the last {days} days.</p>
                        </div>
                      )}
                    </s-stack>
                  </s-box>
                </div>

                <s-box background="base" border="base" borderRadius="large-100" padding="base">
                  <s-stack gap="base">
                    <span className="pp-card-title pp-dash" style={{ alignSelf: "flex-start" }}>
                      Checkout Upsell Funnel
                    </span>
                    <div className="pp-cq">
                      <div className="pp-funnel">
                        {[
                          { label: "Views", value: "0", hint: "checkouts shown an offer" },
                          { label: "Add-clicks", value: "0", hint: "checkouts that added one" },
                          { label: "Conversions", value: "0", hint: "orders that kept the upsell" },
                          { label: "Revenue", value: money(0), hint: "confirmed upsell revenue" },
                        ].map((f) => (
                          <div key={f.label}>
                            <span className="pp-dash" style={{ alignSelf: "flex-start", fontSize: 13 }}>
                              {f.label}
                            </span>
                            <strong>{f.value}</strong>
                            <span className="pp-hint">{f.hint}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </s-stack>
                </s-box>
              </s-stack>

              {/* Customer Service */}
              <s-stack gap="base">
                <h2 className="pp-h2">Customer Service</h2>
                <div className="pp-g2">
                  <s-box background="base" border="base" borderRadius="large-100" padding="base">
                    <s-stack gap="small">
                      <span className="pp-card-title pp-dash" style={{ alignSelf: "flex-start" }}>
                        Edit Types
                      </span>
                      <span className="pp-kpi-value" style={{ fontSize: 24 }}>
                        {kpis.edits}
                      </span>
                      <div className="pp-donut-wrap">
                        {kpis.edits ? (
                          <Donut slices={slices} label="Order edits by type" active={activeType} onActive={setActiveType} />
                        ) : (
                          <div className="pp-empty" style={{ minHeight: 220 }}>
                            <p>No order edits in the last {days} days.</p>
                          </div>
                        )}
                        <ul className="pp-legend-list" aria-label="Edit types">
                          {slices.map((s) => (
                            <li key={s.key}>
                              <button
                                type="button"
                                className={s.value ? "" : "zero"}
                                onPointerEnter={() => setActiveType(s.value ? s.key : null)}
                                onPointerLeave={() => setActiveType(null)}
                              >
                                <span className="pp-dot" style={{ background: s.color, opacity: s.value ? 1 : 0.45 }} />
                                {s.label}
                                {s.value ? <s-text color="subdued">{s.value}</s-text> : null}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </s-stack>
                  </s-box>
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
                      action={<s-button href="/app/app-blocks/cancel">Turn it on</s-button>}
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
                    <s-box background="base" border="base" borderRadius="large-100" padding="base">
                      <s-stack gap="base">
                        <s-stack gap="small-300">
                          <span className="pp-card-title pp-dash" style={{ alignSelf: "flex-start" }}>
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
                                <div style={{ width: `${(r.count / reasonMax) * 100}%` }} />
                              </div>
                            </div>
                          ))}
                        </div>
                      </s-stack>
                    </s-box>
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
              </s-stack>
            </>
          ) : (
            /* Tracking tab */
            <s-stack gap="base">
              <s-box background="base" border="base" borderRadius="large-100" overflow="hidden">
                <div className="pp-cq">
                  <div className="pp-kpis">
                    {[
                      { label: "Tracking Lookups", value: d.tracking.lookups.toLocaleString(), hint: "Searches on the status page", data: lines.lookups },
                      { label: "Orders Found", value: d.tracking.found.toLocaleString(), hint: "Order number and email matched", data: lines.lookups.map((n, i) => (n * lines.foundRate[i]) / 100) },
                      { label: "Not Found", value: d.tracking.notFound.toLocaleString(), hint: "Wrong number or email", data: lines.lookups.map((n, i) => n - (n * lines.foundRate[i]) / 100) },
                      {
                        label: "WISMO Savings",
                        value: money(d.tracking.wismoSaved),
                        hint: `Lookups × ${d.tracking.wismoRate}% deflected × cost per ticket`,
                        data: lines.lookups,
                      },
                    ].map((t) => (
                      <div className="pp-kpi" key={t.label}>
                        <div className="pp-kpi-top">
                          <span className="pp-dash">{t.label}</span>
                          <span className="pp-range">Last {days} days</span>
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
                <s-box padding="base">
                  {d.tracking.lookups ? (
                    <AreaChart
                      data={labels.map((l, i) => ({ label: l, value: lines.lookups[i] }))}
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
                </s-box>
              </s-box>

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
                <s-box background="base" border="base" borderRadius="large-100" padding="base">
                  <s-stack gap="base">
                    <s-stack gap="small-300">
                      <span className="pp-card-title pp-dash" style={{ alignSelf: "flex-start" }}>
                        Order Status When Tracked
                      </span>
                      <s-text color="subdued">Fulfillment status of the orders customers looked up</s-text>
                    </s-stack>
                    {d.tracking.statuses.length ? (
                      <div className="pp-bars">
                        {d.tracking.statuses.map((s) => (
                          <div className="pp-bar-row" key={s.status}>
                            <span>{STATUS_LABEL[s.status] ?? s.status}</span>
                            <s-text color="subdued">{s.count}</s-text>
                            <div className="pp-bar-track">
                              <div style={{ width: `${(s.count / Math.max(1, d.tracking.found)) * 100}%` }} />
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
                </s-box>
              </div>
            </s-stack>
          )}

          {d.ordersCapped ? (
            <s-text color="subdued">Order counts include the most recent 2,000 orders in this period.</s-text>
          ) : null}

          <div className="pp-foot">
            <s-text type="strong">Amplio</s-text>
            <s-text color="subdued">Helping Shopify merchants grow revenue with post-purchase upsells</s-text>
          </div>
        </s-stack>
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
