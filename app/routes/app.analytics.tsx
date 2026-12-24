import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { parseSupportCosts } from "../lib/support-costs";
import { BigNumber, Card, KpiCard, formatMoney } from "../components/ui";
import { DateRangePicker } from "../components/date-range-picker";
import { chartBuckets, resolveRange } from "../lib/date-range";
import { AreaChart, Donut, MultiAreaChart, type Slice } from "../components/charts";
import { CalcLabel, type Calc } from "../components/calc-tip";
import { BRAND } from "../components/theme";
import {
  TOP_PRODUCTS,
  computeAnalytics,
  computeDiscountCodes,
  editedOrderIds,
  productIdsToLookUp,
  type HourOrders,
  type OrderInfo,
  type ProductInfo,
} from "../lib/analytics-metrics";

/** Shopify only lets apps read the last 60 days of orders without read_all_orders. */
const ORDER_PAGES = 8;
/** Most edited orders looked up in Shopify (sales, placement date, payment). */
const EDITED_LOOKUP = 1000;

type Admin = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

/**
 * Orders per UTC hour ("2026-12-16T14"): how many, their totals and how many weren't
 * placed on Point of Sale. Cached for 10 minutes per shop and range.
 */
const orderCache = new Map<string, { at: number; perHour: Record<string, HourOrders>; capped: boolean }>();
async function ordersInRange(admin: Admin, shop: string, since: Date, until: Date) {
  const key = `${shop}:${since.toISOString()}:${until.toISOString()}`;
  const hit = orderCache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit;
  const perHour: Record<string, HourOrders> = {};
  let after: string | null = null;
  let capped = false;
  for (let page = 0; page < ORDER_PAGES; page++) {
    const res: Response = await admin.graphql(
      `#graphql
      query AnalyticsOrders($after: String, $query: String) {
        orders(first: 250, after: $after, query: $query, sortKey: CREATED_AT) {
          pageInfo { hasNextPage endCursor }
          nodes {
            createdAt
            sourceName
            totalPriceSet { shopMoney { amount } }
          }
        }
      }`,
      { variables: { after, query: `created_at:>='${since.toISOString()}' created_at:<'${until.toISOString()}'` } },
    );
    type Node = { createdAt: string; sourceName?: string | null; totalPriceSet?: { shopMoney?: { amount?: string } } };
    const data: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Node[] } | undefined = (
      await res.json()
    ).data?.orders;
    if (!data) break;
    for (const o of data.nodes) {
      const k = o.createdAt.slice(0, 13);
      const h = (perHour[k] ??= { n: 0, sales: 0, nonPos: 0 });
      h.n++;
      h.sales += Number(o.totalPriceSet?.shopMoney?.amount) || 0;
      if (o.sourceName !== "pos") h.nonPos++;
    }
    if (!data.pageInfo.hasNextPage) break;
    after = data.pageInfo.endCursor;
    if (page === ORDER_PAGES - 1) capped = true;
  }
  const entry = { at: Date.now(), perHour, capped };
  orderCache.set(key, entry);
  return entry;
}

/** The orders customers edited, from Shopify: when and where they were placed, their total and payment status. */
async function lookupOrders(admin: Admin, ids: string[]) {
  const out = new Map<string, OrderInfo>();
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += 250) batches.push(ids.slice(i, i + 250));
  await Promise.all(
    batches.map(async (batch) => {
      const res = await admin.graphql(
        `#graphql
        query AnalyticsEditedOrders($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on Order {
              id
              createdAt
              sourceName
              displayFinancialStatus
              totalPriceSet { shopMoney { amount } }
            }
          }
        }`,
        { variables: { ids: batch } },
      );
      type Node = {
        id?: string;
        createdAt?: string;
        sourceName?: string | null;
        displayFinancialStatus?: string | null;
        totalPriceSet?: { shopMoney?: { amount?: string } };
      } | null;
      for (const n of ((await res.json()).data?.nodes ?? []) as Node[]) {
        if (n?.id && n.createdAt)
          out.set(n.id, {
            createdAt: n.createdAt,
            sourceName: n.sourceName ?? null,
            total: Number(n.totalPriceSet?.shopMoney?.amount) || 0,
            financialStatus: n.displayFinancialStatus ?? null,
          });
      }
    }),
  );
  return out;
}

/** The upsold products, from Shopify: title and image as they are today. */
async function lookupProducts(admin: Admin, ids: string[]) {
  const out = new Map<string, ProductInfo>();
  if (!ids.length) return out;
  const res = await admin.graphql(
    `#graphql
    query AnalyticsProducts($ids: [ID!]!) {
      nodes(ids: $ids) {
        ... on Product {
          id
          title
          featuredMedia { preview { image { url(transform: { maxWidth: 96, maxHeight: 96 }) } } }
          collections(first: 25) { nodes { id title } }
        }
      }
    }`,
    { variables: { ids: ids.slice(0, 250) } },
  );
  type Node = {
    id?: string;
    title?: string;
    featuredMedia?: { preview?: { image?: { url: string } | null } | null } | null;
    collections?: { nodes: { id: string; title: string }[] };
  } | null;
  for (const n of ((await res.json()).data?.nodes ?? []) as Node[]) {
    if (n?.id && n.title)
      out.set(n.id, {
        title: n.title,
        image: n.featuredMedia?.preview?.image?.url ?? null,
        collections: n.collections?.nodes ?? [],
      });
  }
  return out;
}

/** "Today 21:11", "Yesterday 23:20", else "Dec 20, 14:05", in the store's time zone. */
function upsellTime(iso: string, timeZone: string, now = new Date()) {
  const tz = (() => {
    try {
      new Intl.DateTimeFormat("en", { timeZone }).format(now);
      return timeZone;
    } catch {
      return "UTC";
    }
  })();
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const at = new Date(iso);
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(at);
  if (day(at) === day(now)) return `Today ${clock}`;
  if (day(at) === day(new Date(now.getTime() - 86_400_000))) return `Yesterday ${clock}`;
  return `${new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(at)}, ${clock}`;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const range = resolveRange(new URL(request.url).searchParams);
  const { since, until, days } = range;
  const when = { gte: since, lt: until };

  // Amplio's own records; the Shopify lookups of edited orders and upsold products start
  // as soon as they're in, alongside the orders query.
  const records = Promise.all([
    db.offerEvent.findMany({
      where: { shop, createdAt: when },
      select: {
        type: true,
        revenue: true,
        orderTotal: true,
        orderRef: true,
        lines: true,
        placement: true,
        createdAt: true,
        offer: { select: { id: true, title: true, productId: true, productTitle: true, productImage: true } },
      },
    }),
    db.orderEditLog.findMany({
      where: { shop, createdAt: when },
      select: { orderId: true, orderName: true, action: true, details: true, createdAt: true },
    }),
  ]);
  const [settings, [events, edits], shopRes, orders, editedOrders, products] = await Promise.all([
    getSettings(shop),
    records,
    admin.graphql(`#graphql
      query AnalyticsShop { shop { currencyCode ianaTimezone } }`),
    ordersInRange(admin, shop, since, until).catch((e) => {
      console.error("analytics orders query failed", e);
      return { perHour: {} as Record<string, HourOrders>, capped: false };
    }),
    records
      .then(([, edits]) => lookupOrders(admin, editedOrderIds(edits, EDITED_LOOKUP)))
      .catch((e) => {
        console.error("analytics edited orders lookup failed", e);
        return null;
      }),
    records
      .then(([events]) => lookupProducts(admin, productIdsToLookUp(events)))
      .catch((e) => {
        console.error("analytics products lookup failed", e);
        return null;
      }),
  ]);
  const shopData = (await shopRes.json()).data?.shop;
  const timeZone = (shopData?.ianaTimezone as string) || "UTC";

  const data = computeAnalytics({
    events,
    edits,
    ordersPerHour: orders.perHour,
    editedOrders,
    products,
    costs: parseSupportCosts(settings.supportCosts, settings.supportCostPerEdit),
    installedAt: settings.createdAt,
    since,
    until,
    buckets: chartBuckets(range.labels),
  });

  return {
    days,
    range: { key: range.key, from: range.from, to: range.to, label: range.label, fromTime: range.fromTime, toTime: range.toTime },
    currency: (shopData?.currencyCode as string) || "USD",
    ordersCapped: orders.capped,
    editedCapped: new Set(edits.map((e) => e.orderId)).size > EDITED_LOOKUP,
    lookups: { orders: editedOrders !== null, products: products !== null },
    ...data,
    recent: data.recent.map((r) => ({ ...r, time: upsellTime(r.at, timeZone) })),
    discounts: computeDiscountCodes(edits),
    features: {
      giftCard: settings.cancelGiftCardBonus != null && settings.cancelGiftCardBonus > 0,
      cancel: settings.allowCancel,
      discount: settings.allowDiscountCode,
    },
  };
};

/** "Turn it on" buttons in the cards of features that are off. */
const TOGGLES = ["allowCancel", "allowDiscountCode"] as const;

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const field = String((await request.formData()).get("field"));
  if (!(TOGGLES as readonly string[]).includes(field)) return { ok: false };
  await updateSettings(session.shop, { [field]: true });
  return { ok: true };
};

const G3 = "@container (inline-size > 760px) 1fr 1fr 1fr, 1fr";
const G2 = "@container (inline-size > 760px) 1fr 1fr, 1fr";
const KPIS = "@container (inline-size > 900px) 1fr 1fr 1fr 1fr, 1fr 1fr";

const PLACEMENT: Record<string, string> = {
  THANK_YOU: "Thank you page",
  ORDER_STATUS: "Order status page",
  CHECKOUT: "Checkout",
  POST_PURCHASE: "Post-purchase page",
};

/** A card's top: its name (how it's calculated on hover) and subtitle, the number on the right. */
function CardHead({
  title,
  calc,
  sub,
  value,
  valueSub,
}: {
  title: string;
  calc: Calc;
  sub?: string;
  value?: string;
  valueSub?: string;
}) {
  return (
    <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="base" alignItems="start">
      <s-stack gap="none">
        <CalcLabel title={title} calc={calc} />
        {sub ? <s-text color="subdued">{sub}</s-text> : null}
      </s-stack>
      {value !== undefined ? (
        <s-stack gap="none" alignItems="end">
          <BigNumber>{value}</BigNumber>
          {valueSub ? <s-text color="subdued">{valueSub}</s-text> : null}
        </s-stack>
      ) : null}
    </s-grid>
  );
}

/** Centered message for a card with nothing to show. */
function Empty({ icon, heading, text, action }: { icon?: string; heading: string; text?: string; action?: React.ReactNode }) {
  return (
    <s-box padding="large">
      <s-stack alignItems="center" gap="small-200">
        {icon ? (
          <div
            aria-hidden="true"
            style={{ display: "grid", placeItems: "center", width: 32, height: 32, borderRadius: "50%", background: "#f1f1f1" }}
          >
            <s-icon type={icon as "chart-vertical"} tone="neutral" />
          </div>
        ) : null}
        <s-text type="strong">{heading}</s-text>
        {text ? <s-text color="subdued">{text}</s-text> : null}
        {action}
      </s-stack>
    </s-box>
  );
}

/** A card with a number and its chart over the range (flat at zero when there's no data). */
function ChartCard({
  title,
  calc,
  value,
  valueSub,
  data,
  labels,
  format,
  axis,
}: {
  title: string;
  calc: Calc;
  value: string;
  valueSub?: string;
  data: number[];
  labels: string[];
  format: (n: number) => string;
  axis?: (n: number) => string;
}) {
  return (
    <s-section>
      <s-stack gap="small">
        <CardHead title={title} calc={calc} value={value} valueSub={valueSub} />
        <AreaChart
          data={labels.map((l, i) => ({ label: l, value: data[i] ?? 0 }))}
          format={format}
          axisFormat={axis}
          label={`${title} over time`}
          height={200}
        />
      </s-stack>
    </s-section>
  );
}

/** A card that only shows a message (a feature that's off, or nothing recorded yet). */
function EmptyCard({
  title,
  calc,
  value,
  sub,
  heading,
  text,
  action,
}: {
  title: string;
  calc: Calc;
  value?: string;
  sub?: string;
  heading: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <s-section>
      <s-stack gap="small-300">
        <CardHead title={title} calc={calc} sub={sub} value={value} />
        <Empty heading={heading} text={text} action={action} />
      </s-stack>
    </s-section>
  );
}

/** Rows with a label, a count on the right and a bar under it (cancellation reasons). */
function Bars({ rows }: { rows: Array<{ key: string; label: string; count: number }> }) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <s-stack gap="small">
      {rows.map((r) => (
        <s-stack key={r.key} gap="small-400">
          <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="small">
            <s-text>{r.label}</s-text>
            <s-text color="subdued">{r.count}</s-text>
          </s-grid>
          <div style={{ height: 6, borderRadius: 3, background: "#f1f1f1" }}>
            <div style={{ width: `${Math.max(2, (r.count / max) * 100)}%`, height: "100%", borderRadius: 3, background: BRAND.blue }} />
          </div>
        </s-stack>
      ))}
    </s-stack>
  );
}

export default function Analytics() {
  const d = useLoaderData<typeof loader>();
  const { currency, labels, kpis, lines, aov, rates, features } = d;
  const navigation = useNavigation();
  const fetcher = useFetcher<typeof action>();

  const money = (n: number, code = currency) => formatMoney(n, code);
  const moneyAxis = (n: number) =>
    new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(n);
  /** "0%" at zero, else with `digits` decimals. */
  const pct = (n: number, digits = 2) => (n ? `${n.toFixed(digits)}%` : "0%");
  const pct0 = (n: number) => `${Math.round(n)}%`;
  const count = (n: number) => n.toLocaleString();
  const hours = (minutes: number) => `${(minutes / 60).toFixed(1)} h`;
  const currencySymbol = (() => {
    try {
      return (
        new Intl.NumberFormat(undefined, { style: "currency", currency, currencyDisplay: "narrowSymbol" })
          .formatToParts(0)
          .find((p) => p.type === "currency")?.value ?? currency
      );
    } catch {
      return currency;
    }
  })();

  const pending = (field: string) => fetcher.formData?.get("field") === field;
  const turnOn = (field: (typeof TOGGLES)[number]) => (
    <s-button onClick={() => fetcher.submit({ field }, { method: "post" })} loading={pending(field)}>
      Turn it on
    </s-button>
  );

  const kpiTiles: Array<{ label: string; value: string; data: number[]; calc: Calc }> = [
    {
      label: "Upsell Revenue",
      value: money(kpis.revenue),
      data: lines.revenue,
      calc: {
        text: "Revenue from the upsell offers customers accepted in this period, across every placement.",
        formula: "Sum of accepted upsell revenue",
        rows: [
          ["Paid upsells", count(kpis.upsells)],
          ["Revenue", money(kpis.revenue)],
        ],
      },
    },
    {
      label: "Support Hours Saved",
      value: hours(kpis.minutes),
      data: lines.minutes,
      calc: {
        text: "Support time your team didn't spend because customers made these edits themselves. Minutes per edit type are set under Settings → Analytics.",
        formula: "Sum of the minutes set for each edit's type ÷ 60",
        rows: [
          ["Counted edits", count(kpis.supportEdits)],
          ["Hours saved", hours(kpis.minutes)],
        ],
      },
    },
    {
      label: "Revenue per Edit",
      value: money(kpis.perEdit),
      data: lines.perEdit,
      calc: {
        text: "Upsell revenue for each order customers edited themselves.",
        formula: "Upsell revenue ÷ Edited orders",
        rows: [
          ["Upsell revenue", money(kpis.revenue)],
          ["Edited orders", count(kpis.editedOrders)],
          ["Revenue per edit", money(kpis.perEdit)],
        ],
      },
    },
    {
      label: "Edited Orders",
      value: count(kpis.editedOrders),
      data: lines.editedOrders,
      calc: {
        text: "Orders customers changed themselves in this period. An order with several edits counts once.",
        formula: "Count of unique orders with an edit",
        rows: [
          ["Edits", count(kpis.edits)],
          ["Edited orders", count(kpis.editedOrders)],
        ],
      },
    },
  ];

  const pt = d.productTotals;
  const ss = d.selfServe;
  const costRow: [string, string] =
    d.costs.uniform !== null
      ? ["Cost per ticket", money(d.costs.uniform)]
      : ["Avg. cost per edit", d.costs.avgPerEdit === null ? "—" : money(d.costs.avgPerEdit)];
  const usedTypes = d.editTypes.filter((t) => t.value > 0);
  const slices: Slice[] = usedTypes.map((t) => ({ key: t.key, label: t.label, value: t.value, color: t.color }));
  const products = d.products.slice(0, 10);
  const dc = d.discounts;

  return (
    <s-page heading="Analytics" inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app">
        Home
      </s-link>
      <s-query-container>
        <s-stack gap="large">
          {/* Header */}
          <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small">
            <s-stack direction="inline" gap="small" alignItems="center">
              <DateRangePicker id="analytics-range" range={d.range} />
              {navigation.state === "loading" ? <s-spinner size="base" accessibilityLabel="Loading" /> : null}
            </s-stack>
            <s-text color="subdued">Last processed just now</s-text>
          </s-stack>

          {/* KPIs + main chart */}
          <s-grid gridTemplateColumns={KPIS} gap="base">
            {kpiTiles.map((t) => (
              <KpiCard key={t.label} label={t.label} value={t.value} spark={t.data} calc={t.calc} />
            ))}
          </s-grid>
          <Card padding={16}>
            <MultiAreaChart
              labels={labels}
              series={[{ key: "post", label: "Post Purchase", values: lines.revenue }]}
              format={money}
              axisFormat={moneyAxis}
              label="Post-purchase upsell revenue over time"
            />
          </Card>

          {/* Sales Channel */}
          <s-stack gap="base">
            <s-heading>Sales Channel</s-heading>
            <s-grid gridTemplateColumns={G3} gap="base">
              <ChartCard
                title="Upsell Conversion Rate"
                value={pct(rates.conversion)}
                valueSub={`${count(kpis.upsells)} / ${count(kpis.orders)} orders`}
                data={lines.conversion}
                labels={labels}
                format={(n) => pct(n)}
                axis={pct0}
                calc={{
                  text: "Share of your orders in this period that got a paid upsell.",
                  formula: "Paid upsells ÷ Total orders × 100",
                  rows: [
                    ["Paid upsells", count(kpis.upsells)],
                    ["Total orders", count(kpis.orders)],
                    ["Conversion rate", pct(rates.conversion)],
                  ],
                }}
              />
              <ChartCard
                title="Payment Capture Rate"
                value={pct(rates.capture, 1)}
                valueSub={`${count(kpis.upsells)} paid / ${count(kpis.upsells + kpis.declines)} resolved`}
                data={lines.capture}
                labels={labels}
                format={(n) => pct(n, 1)}
                axis={pct0}
                calc={{
                  text: "Of the upsell offers customers answered, the share they paid for.",
                  formula: "Paid ÷ (Paid + Declined) × 100",
                  rows: [
                    ["Paid", count(kpis.upsells)],
                    ["Declined", count(kpis.declines)],
                    ["Capture rate", pct(rates.capture, 1)],
                  ],
                }}
              />
              <ChartCard
                title="Edit to Upsell Rate"
                value={pct(rates.editToUpsell, 1)}
                valueSub={`${count(kpis.upsells)} / ${count(kpis.editedOrders)} edited orders`}
                data={lines.editToUpsell}
                labels={labels}
                format={(n) => pct(n, 1)}
                axis={pct0}
                calc={{
                  text: "Paid upsells for every 100 orders customers edited themselves.",
                  formula: "Paid upsells ÷ Edited orders × 100",
                  rows: [
                    ["Paid upsells", count(kpis.upsells)],
                    ["Edited orders", count(kpis.editedOrders)],
                    ["Edit to upsell rate", pct(rates.editToUpsell, 1)],
                  ],
                }}
              />
              <ChartCard
                title={`AOV Impact (${currencySymbol})`}
                value={`${aov.impact > 0 ? "+" : ""}${money(aov.impact)}`}
                valueSub="Upsell revenue spread over all orders"
                data={lines.aovImpact}
                labels={labels}
                format={money}
                axis={moneyAxis}
                calc={{
                  text: "Average upsell revenue contribution per order. Shows how much additional revenue upsells add to each order on average.",
                  formula: "Total Upsell Revenue ÷ Total Orders",
                  rows: [
                    ["Total upsell revenue", money(kpis.revenue)],
                    ["Total orders", count(kpis.orders)],
                    ["AOV impact", money(aov.impact)],
                  ],
                }}
              />
              <ChartCard
                title="AOV Impact (%)"
                value={pct(aov.impactPct, 1)}
                valueSub={`of ${money(kpis.sales)} store sales`}
                data={lines.aovImpactPct}
                labels={labels}
                format={(n) => pct(n, 1)}
                axis={pct0}
                calc={{
                  text: "Share of your store sales that came from upsells. Store sales are your order totals in this period, with taxes and discounts, before returns.",
                  formula: "(Upsell Revenue ÷ Store Sales) × 100",
                  rows: [
                    ["Upsell revenue", money(kpis.revenue)],
                    ["Store sales", money(kpis.sales)],
                    ["AOV impact", pct(aov.impactPct, 1)],
                  ],
                }}
              />
              <ChartCard
                title="Avg. Upsell Value"
                value={money(aov.avgUpsell)}
                valueSub={`${money(kpis.revenue)} ÷ ${count(kpis.upsells)} upsells`}
                data={lines.avgUpsell}
                labels={labels}
                format={money}
                axis={moneyAxis}
                calc={{
                  text: "What an accepted upsell is worth on average.",
                  formula: "Upsell revenue ÷ Paid upsells",
                  rows: [
                    ["Upsell revenue", money(kpis.revenue)],
                    ["Paid upsells", count(kpis.upsells)],
                    ["Avg. upsell value", money(aov.avgUpsell)],
                  ],
                }}
              />
              <ChartCard
                title="AOV Increase"
                value={aov.share === null ? "—" : `+${aov.share.toFixed(1)}%`}
                valueSub={aov.share === null ? undefined : `${money(aov.avgWith)} vs ${money(aov.avgBefore)} before the upsell`}
                data={lines.aovIncrease}
                labels={labels}
                format={(n) => pct(n, 1)}
                axis={pct0}
                calc={{
                  text: "How much bigger orders became with the upsell, compared with the order before it. Counts upsells that know the original order total.",
                  formula: "Upsell revenue ÷ Original order total × 100",
                  rows: [
                    ["Avg. order before", money(aov.avgBefore)],
                    ["Avg. order with upsell", money(aov.avgWith)],
                    ["AOV increase", aov.share === null ? "—" : `+${aov.share.toFixed(1)}%`],
                  ],
                }}
              />
              <ChartCard
                title="Self-serve Edit Rate"
                value={pct(ss.rate, 1)}
                valueSub={`${count(ss.edited)} / ${count(ss.total)} orders`}
                data={lines.selfServe}
                labels={labels}
                format={(n) => pct(n, 1)}
                axis={pct0}
                calc={{
                  text: "Share of your orders that customers edited themselves. Both sides count unique orders by the date the order was placed. Point-of-sale orders are excluded. The order count starts at your install date, since edits only exist from then on.",
                  formula: "Orders edited by customers ÷ Total orders × 100",
                  rows: [
                    ["Orders edited by customers", count(ss.edited)],
                    ["Total orders", count(ss.total)],
                    ["Self-serve edit rate", pct(ss.rate, 1)],
                  ],
                }}
              />
              <ChartCard
                title="Upsell Revenue"
                value={money(kpis.revenue)}
                valueSub={d.range.label}
                data={lines.revenue}
                labels={labels}
                format={money}
                axis={moneyAxis}
                calc={{
                  text: "Total revenue Amplio's upsell offers added to your orders in this period, across every placement: checkout, post-purchase, thank-you and order status pages.",
                  formula: "Sum of accepted upsell products (price × quantity, after the strategy's discount)",
                  rows: [["Total revenue", money(kpis.revenue)]],
                }}
              />
            </s-grid>

            {/* Top Products */}
            <s-section>
              <s-stack gap="small">
                <CardHead
                  title="Top Products"
                  sub={`${money(pt.revenue)} · ${count(pt.units)} units`}
                  calc={{
                    text: `Products customers bought through upsell offers in this period, ranked by revenue across the ${TOP_PRODUCTS} most-sold ones. Share is each product's part of their revenue.`,
                    formula: "Product revenue ÷ Revenue of the products shown × 100",
                    rows: [
                      ["Revenue of products shown", money(pt.revenue)],
                      ["Units sold", count(pt.units)],
                      ["Products", count(pt.count)],
                    ],
                  }}
                />
                {products.length ? (
                  <s-table>
                    <s-table-header-row>
                      <s-table-header listSlot="primary">Product</s-table-header>
                      <s-table-header format="numeric">Units</s-table-header>
                      <s-table-header format="currency" listSlot="secondary">
                        Revenue
                      </s-table-header>
                      <s-table-header format="numeric">Share</s-table-header>
                    </s-table-header-row>
                    <s-table-body>
                      {products.map((p) => (
                        <s-table-row key={p.key}>
                          <s-table-cell>
                            <s-stack direction="inline" gap="small" alignItems="center">
                              <s-thumbnail src={p.image ?? undefined} alt="" size="small-200" />
                              <s-text>{p.strategyOnly ? `${p.title} (products not recorded)` : p.title}</s-text>
                            </s-stack>
                          </s-table-cell>
                          <s-table-cell>{count(p.units)}</s-table-cell>
                          <s-table-cell>{money(p.revenue)}</s-table-cell>
                          <s-table-cell>{`${Math.round(pt.revenue ? (p.revenue / pt.revenue) * 100 : 0)}%`}</s-table-cell>
                        </s-table-row>
                      ))}
                    </s-table-body>
                  </s-table>
                ) : (
                  <Empty icon="product" heading="No upsold products yet" text="Products appear here once customers accept upsell offers." />
                )}
              </s-stack>
            </s-section>

            {/* Most Recent Upsells */}
            <s-section>
              <s-stack gap="small">
                <CardHead
                  title="Most Recent Upsells"
                  calc={{
                    text: "The latest upsells customers accepted in this period. Payment shows whether the customer has paid for an upsell added to their order; post-purchase upsells are charged right away.",
                    rows: [["Shown", count(d.recent.length)]],
                  }}
                />
                {d.recent.length ? (
                  <s-table>
                    <s-table-header-row>
                      <s-table-header listSlot="primary">Time</s-table-header>
                      <s-table-header>Order</s-table-header>
                      <s-table-header listSlot="secondary">Product</s-table-header>
                      <s-table-header>Placement</s-table-header>
                      <s-table-header>Payment</s-table-header>
                      <s-table-header format="currency">Value</s-table-header>
                    </s-table-header-row>
                    <s-table-body>
                      {d.recent.map((r, i) => (
                        <s-table-row key={`${r.at}-${i}`}>
                          <s-table-cell>{r.time}</s-table-cell>
                          <s-table-cell>
                            {r.orderId ? (
                              <s-link href={`shopify://admin/orders/${r.orderId.split("/").pop()}`} target="_blank">
                                {r.order ?? "Open order"}
                              </s-link>
                            ) : (
                              "—"
                            )}
                          </s-table-cell>
                          <s-table-cell>
                            {r.products.length
                              ? `${r.products[0]}${r.products.length > 1 ? ` +${r.products.length - 1} more` : ""}`
                              : r.strategy || "—"}
                          </s-table-cell>
                          <s-table-cell>{PLACEMENT[r.placement] ?? "—"}</s-table-cell>
                          <s-table-cell>
                            {r.payment === "PAID" ? (
                              <s-badge tone="success">Paid</s-badge>
                            ) : r.payment === "PENDING" ? (
                              <s-badge tone="warning">Pending</s-badge>
                            ) : r.payment === "REFUNDED" ? (
                              <s-badge>Refunded</s-badge>
                            ) : (
                              "—"
                            )}
                          </s-table-cell>
                          <s-table-cell>{money(r.revenue)}</s-table-cell>
                        </s-table-row>
                      ))}
                    </s-table-body>
                  </s-table>
                ) : (
                  <Empty icon="cart" heading="No upsells yet" text="Accepted upsells show up here." />
                )}
              </s-stack>
            </s-section>
          </s-stack>

          {/* Customer Service */}
          <s-stack gap="base">
            <s-heading>Customer Service</s-heading>
            <s-grid gridTemplateColumns={G2} gap="base">
              <s-section>
                <s-stack gap="small">
                  <CalcLabel
                    title="Edit Types"
                    calc={{
                      text: "Every order edit customers made themselves in this period, grouped by the type of change.",
                      formula: "Count of edits per edit type",
                      rows: [
                        ["Total edits", count(kpis.edits)],
                        ["Types with edits", count(usedTypes.length)],
                      ],
                    }}
                  />
                  <BigNumber>{count(kpis.edits)}</BigNumber>
                  {kpis.edits ? (
                    <Donut slices={slices} label="Order edits by type" />
                  ) : (
                    <Empty
                      icon="edit"
                      heading="No order edits in this period"
                      text="Once customers start editing their orders, a breakdown by edit type will appear here."
                    />
                  )}
                </s-stack>
              </s-section>
              <ChartCard
                title="Support Cost Savings"
                value={money(kpis.supportCost)}
                valueSub={`${count(kpis.supportEdits)} support edits · ${hours(kpis.minutes)}`}
                data={lines.supportCost}
                labels={labels}
                format={(n) => money(n)}
                axis={moneyAxis}
                calc={{
                  text: "Each self-service order edit saves your support team from handling a ticket manually. The cost per ticket of each edit type is set under Settings → Analytics.",
                  formula:
                    d.costs.uniform !== null ? "Total Edits × Cost per Ticket" : "Sum of the cost per ticket of each edit's type",
                  rows: [["Total edits", count(kpis.supportEdits)], costRow, ["Total savings", money(kpis.supportCost)]],
                }}
              />
            </s-grid>

            <s-grid gridTemplateColumns={G3} gap="base">
              <EmptyCard
                title="Revenue Saved"
                value="–"
                sub="via gift card conversions"
                heading={features.giftCard ? "No gift card conversions yet" : "Gift-card conversion is turned off"}
                text={
                  features.giftCard
                    ? "When a customer takes the gift card instead of a refund, the kept revenue shows here."
                    : "Offer a gift card instead of a refund when a customer cancels, and keep the revenue."
                }
                action={features.giftCard ? undefined : <s-button href="/app/app-blocks/cancel">Turn it on</s-button>}
                calc={{
                  text: "Order value you keep when a customer who cancels takes a gift card instead of a refund.",
                  formula: "Sum of order value converted to gift cards",
                }}
              />

              {!features.cancel ? (
                <EmptyCard
                  title="Cancellation Reasons"
                  sub="Why customers cancel"
                  heading="Self-service cancellation is turned off"
                  text="Let customers cancel themselves - and tell you why they did."
                  action={turnOn("allowCancel")}
                  calc={{ text: "Orders customers cancelled themselves, grouped by the reason they picked." }}
                />
              ) : (
                <s-section>
                  <s-stack gap="base">
                    <CardHead
                      title="Cancellation Reasons"
                      sub={`Why customers cancel · ${count(d.cancel.count)} ${d.cancel.count === 1 ? "cancellation" : "cancellations"}`}
                      calc={{
                        text: "Orders customers cancelled themselves in this period, grouped by the reason they picked in the cancellation flow.",
                        formula: "Count of cancellations per reason",
                        rows: [
                          ["Cancelled orders", count(d.cancel.count)],
                          ["With a reason", count(d.cancel.withReason)],
                        ],
                      }}
                    />
                    {d.cancel.reasons.length ? (
                      <Bars rows={d.cancel.reasons.map((r) => ({ key: r.reason, label: r.reason, count: r.count }))} />
                    ) : (
                      <Empty icon="chat" heading="No cancellations yet" text="Customer cancellation reasons will appear here once shoppers cancel an order." />
                    )}
                  </s-stack>
                </s-section>
              )}

              {!features.discount ? (
                <EmptyCard
                  title="Discount Codes Applied"
                  value="–"
                  sub="codes applied"
                  heading="Forgotten discount codes are turned off"
                  text="Let customers apply a code they forgot at checkout, instead of emailing support."
                  action={turnOn("allowDiscountCode")}
                  calc={{
                    text: "Discount codes customers applied after checkout because they forgot to enter them. Turn the feature on to start counting.",
                    formula: "Count of discount code edits",
                  }}
                />
              ) : (
                <s-section>
                  <s-stack gap="base">
                    <CardHead
                      title="Discount Codes Applied"
                      value={count(dc.count)}
                      sub={
                        dc.currency
                          ? `codes applied · ${money(dc.amount, dc.currency)} in discounts`
                          : "codes applied"
                      }
                      calc={{
                        text: "Discount codes customers applied after checkout because they forgot to enter them, and the credit or refund they got.",
                        formula: "Count of discount code edits, grouped by code",
                        rows: [
                          ["Codes applied", count(dc.count)],
                          ["Different codes", count(dc.codes.length)],
                          ["Discounts given", dc.currency ? money(dc.amount, dc.currency) : dc.mixed ? "Several currencies" : "—"],
                        ],
                      }}
                    />
                    {dc.codes.length ? (
                      <s-stack gap="small">
                        {dc.codes.slice(0, 8).map((c) => (
                          <s-grid key={c.code} gridTemplateColumns="minmax(0, 1fr) auto" gap="small">
                            <s-text type="strong">{c.code}</s-text>
                            <s-text color="subdued">
                              {`${count(c.uses)} ${c.uses === 1 ? "use" : "uses"}${c.currency ? ` · ${money(c.amount, c.currency)}` : ""}`}
                            </s-text>
                          </s-grid>
                        ))}
                      </s-stack>
                    ) : (
                      <Empty icon="discount" heading="No codes applied yet" text="Codes customers add after checkout show here." />
                    )}
                  </s-stack>
                </s-section>
              )}
            </s-grid>
          </s-stack>

          {d.ordersCapped ? <s-text color="subdued">Order counts include the most recent 2,000 orders in this period.</s-text> : null}
          {d.editedCapped ? (
            <s-text color="subdued">
              Edited-order placement dates and payment statuses include the {count(EDITED_LOOKUP)} most recently edited orders.
            </s-text>
          ) : null}
          {!d.lookups.orders ? (
            <s-text color="subdued">
              Shopify didn&apos;t answer for the edited orders, so placement dates and payment statuses are missing. Reload the page to try again.
            </s-text>
          ) : null}

          <s-divider />
          <s-stack alignItems="center" gap="small-300">
            <s-text type="strong">Amplio</s-text>
            <s-text color="subdued">Helping Shopify merchants grow revenue with post-purchase upsells</s-text>
          </s-stack>
        </s-stack>
      </s-query-container>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
