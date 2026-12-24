import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { parseSupportCosts } from "../lib/support-costs";
import { BigNumber, Card, DashedLabel, KpiCard, formatMoney } from "../components/ui";
import { DateRangePicker } from "../components/date-range-picker";
import { chartBuckets, resolveRange } from "../lib/date-range";
import { AreaChart, Donut, MultiAreaChart, shortDate, type Slice } from "../components/charts";
import { CalcLabel, type Calc } from "../components/calc-tip";
import { BRAND } from "../components/theme";
import {
  TOP_PRODUCTS,
  computeAddressChecks,
  computeAnalytics,
  computeCancelOutcomes,
  computeInvoices,
  computeRatings,
  computeRepeat,
  computeSupport,
  editedOrderIds,
  productIdsToLookUp,
  repeatCustomerIds,
  type HourOrders,
  type OrderInfo,
  type ProductInfo,
} from "../lib/analytics-metrics";

/** Shopify only lets apps read the last 60 days of orders without read_all_orders. */
const ORDER_PAGES = 8;
/** Most edited orders looked up in Shopify (sales, placement date, time to cancel). */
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

/** The orders customers edited, from Shopify: when and where they were placed, and their total. */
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
        totalPriceSet?: { shopMoney?: { amount?: string } };
      } | null;
      for (const n of ((await res.json()).data?.nodes ?? []) as Node[]) {
        if (n?.id && n.createdAt)
          out.set(n.id, {
            createdAt: n.createdAt,
            sourceName: n.sourceName ?? null,
            total: Number(n.totalPriceSet?.shopMoney?.amount) || 0,
          });
      }
    }),
  );
  return out;
}

/** The upsold products, from Shopify: title and image as they are today, and their collections. */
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

/** Upsell customers' last order (Repeat Purchase Rate), by numeric customer id. */
async function lookupCustomers(admin: Admin, ids: string[]) {
  const out = new Map<string, string | null>();
  if (!ids.length) return out;
  const res = await admin.graphql(
    `#graphql
    query AnalyticsRepeatCustomers($ids: [ID!]!) {
      nodes(ids: $ids) {
        ... on Customer {
          id
          lastOrder { id createdAt }
        }
      }
    }`,
    { variables: { ids: ids.slice(0, 250).map((id) => `gid://shopify/Customer/${id}`) } },
  );
  type Node = { id?: string; lastOrder?: { createdAt: string } | null } | null;
  for (const n of ((await res.json()).data?.nodes ?? []) as Node[]) {
    if (n?.id) out.set(n.id.split("/").pop()!, n.lastOrder?.createdAt ?? null);
  }
  return out;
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
        customerRef: true,
        createdAt: true,
        offer: { select: { id: true, title: true, productId: true, productTitle: true, productImage: true } },
      },
    }),
    db.orderEditLog.findMany({
      where: { shop, createdAt: when },
      select: { orderId: true, orderName: true, action: true, details: true, createdAt: true },
    }),
  ]);
  const [
    settings,
    [events, edits],
    shopRes,
    orders,
    editedOrders,
    products,
    lastOrders,
    supportRows,
    ratingRows,
    invoiceRows,
    outcomeRows,
    addressRows,
  ] = await Promise.all([
    getSettings(shop),
    records,
    admin.graphql(`#graphql
      query AnalyticsShop { shop { currencyCode } }`),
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
    records
      .then(([events]) => lookupCustomers(admin, repeatCustomerIds(events)))
      .catch((e) => {
        console.error("analytics customers lookup failed", e);
        return null;
      }),
    // Contact form, ratings, invoice downloads, cancellation outcomes, address checks.
    db.supportMessage.findMany({
      where: { shop, createdAt: when },
      select: { orderName: true, email: true, message: true, context: true, createdAt: true },
    }),
    db.editRating.findMany({
      where: { shop, createdAt: when },
      select: { stars: true, comment: true, orderName: true, createdAt: true },
    }),
    db.customerEvent.findMany({ where: { shop, type: "INVOICE", createdAt: when }, select: { createdAt: true } }),
    db.cancelOutcome.findMany({
      where: { shop, createdAt: when },
      select: { orderId: true, reason: true, outcome: true, checkedAt: true, createdAt: true },
    }),
    db.addressCheck.findMany({ where: { shop, createdAt: when }, select: { verdict: true, outcome: true, createdAt: true } }),
  ]);
  const shopData = (await shopRes.json()).data?.shop;

  const buckets = chartBuckets(range.labels);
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
    buckets,
  });

  return {
    days,
    range: { key: range.key, from: range.from, to: range.to, label: range.label, fromTime: range.fromTime, toTime: range.toTime },
    currency: (shopData?.currencyCode as string) || "USD",
    ordersCapped: orders.capped,
    editedCapped: new Set(edits.map((e) => e.orderId)).size > EDITED_LOOKUP,
    lookups: { orders: editedOrders !== null, products: products !== null },
    ...data,
    support: computeSupport(supportRows),
    ratings: computeRatings(ratingRows, buckets),
    invoices: computeInvoices(invoiceRows, buckets),
    outcomes: computeCancelOutcomes(
      outcomeRows,
      edits.filter((e) => e.action === "CANCEL"),
      buckets,
    ),
    repeat: computeRepeat(events, lastOrders, buckets),
    addresses: computeAddressChecks(addressRows, buckets),
    features: {
      giftCard: settings.cancelGiftCardBonus != null && settings.cancelGiftCardBonus > 0,
      cancel: settings.allowCancel,
      discount: settings.allowDiscountCode,
      support: settings.allowSupportMessages,
      rating: settings.askEditRating,
      invoice: settings.allowInvoiceDownload,
      addressValidation: settings.addressValidationEnabled && !!settings.googleAddressKey,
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

function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const G3 = "@container (inline-size > 760px) 1fr 1fr 1fr, 1fr";
/** One third + two thirds. */
const G12 = "@container (inline-size > 760px) 1fr 2fr, 1fr";
const KPIS = "@container (inline-size > 900px) 1fr 1fr 1fr 1fr, 1fr 1fr";

/** A section's heading and the line under it. */
function SectionHead({ title, sub }: { title: string; sub?: string }) {
  return (
    <s-stack gap="small-500">
      <s-heading>{title}</s-heading>
      {sub ? <s-text color="subdued">{sub}</s-text> : null}
    </s-stack>
  );
}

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

/** Count + share per row (cancellation reasons). */
function CountTable({ label, rows, total }: { label: string; rows: Array<{ key: string; label: string; count: number }>; total: number }) {
  return (
    <s-table>
      <s-table-header-row>
        <s-table-header listSlot="primary">{label}</s-table-header>
        <s-table-header format="numeric">Count</s-table-header>
        <s-table-header format="numeric" listSlot="secondary">
          Share
        </s-table-header>
      </s-table-header-row>
      <s-table-body>
        {rows.map((r) => (
          <s-table-row key={r.key}>
            <s-table-cell>{r.label}</s-table-cell>
            <s-table-cell>{r.count}</s-table-cell>
            <s-table-cell>{Math.round((r.count / Math.max(1, total)) * 100)}%</s-table-cell>
          </s-table-row>
        ))}
      </s-table-body>
    </s-table>
  );
}

/** A card with a number and its chart over the range (flat at zero when there's no data). */
function ChartCard({
  title,
  calc,
  value,
  valueSub,
  sub,
  data,
  labels,
  format,
  axis,
}: {
  title: string;
  calc: Calc;
  value: string;
  valueSub?: string;
  sub?: string;
  data: number[];
  labels: string[];
  format: (n: number) => string;
  axis?: (n: number) => string;
}) {
  return (
    <s-section>
      <s-stack gap="small">
        <CardHead title={title} calc={calc} sub={sub} value={value} valueSub={valueSub} />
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

/** Self-serve edit rate: a ring filled to the rate, the rate in the middle. */
function Ring({ pct, label }: { pct: number; label: string }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct));
  return (
    <div style={{ display: "grid", placeItems: "center", padding: "8px 0" }}>
      <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label={`${label} of orders edited by customers`}>
        <circle cx="70" cy="70" r={r} fill="none" stroke="#f1f1f1" strokeWidth="12" />
        {/* At 0% the round cap still draws a dot at the top, as in the reference. */}
        <circle
          cx="70"
          cy="70"
          r={r}
          fill="none"
          stroke={BRAND.blue}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${(p / 100) * c} ${c}`}
          transform="rotate(-90 70 70)"
        />
        <text
          x="70"
          y="70"
          textAnchor="middle"
          dominantBaseline="central"
          style={{ fontFamily: "var(--p-font-family-sans, Inter, sans-serif)", fontSize: 20, fontWeight: 650, fill: "#303030" }}
        >
          {label}
        </text>
      </svg>
    </div>
  );
}

/** Revenue per collection, as bars. */
function CollectionBars({ rows, money }: { rows: Array<{ id: string; title: string; revenue: number }>; money: (n: number) => string }) {
  const max = Math.max(...rows.map((r) => r.revenue), 0);
  return (
    <div style={{ maxHeight: 260, overflowY: "auto" }}>
      <s-stack gap="small">
        {rows.map((c) => (
          <s-stack key={c.id} gap="small-400">
            <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="small">
              <s-text>{c.title}</s-text>
              <s-text>{money(c.revenue)}</s-text>
            </s-grid>
            <div style={{ height: 6, borderRadius: 3, background: "#f1f1f1" }}>
              <div
                style={{
                  width: `${max ? Math.max(2, (c.revenue / max) * 100) : 0}%`,
                  height: "100%",
                  borderRadius: 3,
                  background: BRAND.blue,
                }}
              />
            </div>
          </s-stack>
        ))}
      </s-stack>
    </div>
  );
}

/** Cancellation outcomes per reason: retained (kept or reordered) next to cancelled. */
function OutcomeBars({ rows }: { rows: Array<{ reason: string; retained: number; cancelled: number }> }) {
  const max = Math.max(...rows.map((r) => r.retained + r.cancelled), 1);
  const dot = (color: string) => (
    <span aria-hidden="true" style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: color }} />
  );
  return (
    <s-stack gap="small">
      <s-stack direction="inline" gap="base">
        <s-stack direction="inline" gap="small-300" alignItems="center">
          {dot(BRAND.blue)}
          <s-text color="subdued">Retained</s-text>
        </s-stack>
        <s-stack direction="inline" gap="small-300" alignItems="center">
          {dot(BRAND.orange)}
          <s-text color="subdued">Cancelled</s-text>
        </s-stack>
      </s-stack>
      {rows.map((r) => (
        <s-stack key={r.reason} gap="small-400">
          <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="small">
            <s-text>{r.reason}</s-text>
            <s-text color="subdued">{`${r.retained} retained · ${r.cancelled} cancelled`}</s-text>
          </s-grid>
          <div style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden", background: "#f1f1f1" }}>
            <div style={{ width: `${(r.retained / max) * 100}%`, background: BRAND.blue }} />
            <div style={{ width: `${(r.cancelled / max) * 100}%`, background: BRAND.orange }} />
          </div>
        </s-stack>
      ))}
    </s-stack>
  );
}

/** Ratings per star count, 5 to 1. */
function RatingBars({ rows }: { rows: Array<{ stars: number; count: number }> }) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <s-stack gap="small-300">
      {rows.map((r) => (
        <s-grid key={r.stars} gridTemplateColumns="2.5em minmax(0, 1fr) 2em" gap="small" alignItems="center">
          <s-text>{`${r.stars} ★`}</s-text>
          <div style={{ height: 6, borderRadius: 3, background: "#f1f1f1" }}>
            <div style={{ width: `${(r.count / max) * 100}%`, height: "100%", borderRadius: 3, background: "#f5a524" }} />
          </div>
          <s-text color="subdued">{r.count}</s-text>
        </s-grid>
      ))}
    </s-stack>
  );
}

/** The latest contact-form messages: who, which order, when, what. */
function MessageList({
  rows,
  day,
}: {
  rows: Array<{ orderName: string; email: string; message: string; context: string; at: string }>;
  day: (iso: string) => string;
}) {
  return (
    <div style={{ maxHeight: 320, overflowY: "auto" }}>
      <s-stack gap="base">
        {rows.map((m, i) => (
          <s-stack key={`${m.at}-${i}`} gap="small-400">
            <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="small">
              <s-link href={`mailto:${m.email}`}>{m.email}</s-link>
              <s-text color="subdued">{day(m.at)}</s-text>
            </s-grid>
            <s-text color="subdued">
              {`Order ${m.orderName}${m.context === "CANCEL" ? ", while cancelling" : m.context === "EDIT" ? ", while editing" : ""}`}
            </s-text>
            <s-text>{m.message.length > 280 ? `${m.message.slice(0, 280)}…` : m.message}</s-text>
          </s-stack>
        ))}
      </s-stack>
    </div>
  );
}

function PromoPoint({ icon, title, text }: { icon: string; title: string; text: string }) {
  return (
    <s-grid gridTemplateColumns="auto minmax(0, 1fr)" gap="small" alignItems="start">
      <s-icon type={icon as "globe"} tone="neutral" />
      <s-stack gap="none">
        <s-text type="strong">{title}</s-text>
        <s-text color="subdued">{text}</s-text>
      </s-stack>
    </s-grid>
  );
}

/** Address validation isn't set up yet: what it does, and where to turn it on. */
function AddressPromo() {
  return (
    <Card padding={24} style={{ background: "#f7f8f7" }}>
      <s-query-container>
        <s-grid gridTemplateColumns="@container (inline-size > 880px) 1.25fr 1fr 0.9fr, 1fr" gap="large" alignItems="center">
          <s-stack gap="base">
            <s-heading>
              <span style={{ fontSize: 20, lineHeight: "26px", fontWeight: 650 }}>
                Make failed deliveries a thing of the past, with address validation.
              </span>
            </s-heading>
            <s-text color="subdued">
              Catch bad addresses before they ship: no more return-to-senders, redelivery fees, or &quot;where is my order?&quot; tickets.
            </s-text>
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-button variant="primary" href="/app/settings/address-validation">
                Set up address validation
              </s-button>
              <s-text color="subdued">Takes a few minutes</s-text>
            </s-stack>
          </s-stack>
          <s-stack gap="base">
            <PromoPoint icon="location" title="Stop return-to-senders" text="Undeliverable addresses are corrected before fulfillment." />
            <PromoPoint icon="globe" title="Validate only where it hurts" text="Pick the countries that cause you headaches." />
            <PromoPoint
              icon="cash-dollar"
              title="Pay only for what you check"
              text="Google bills per address checked, and each order is checked once."
            />
          </s-stack>
          <div
            aria-hidden="true"
            style={{
              background: "#fff",
              borderRadius: 12,
              padding: 16,
              boxShadow: "0 1px 0 rgba(0,0,0,.05), 0 0 0 1px rgba(0,0,0,.06), 0 6px 16px -8px rgba(0,0,0,.2)",
              transform: "rotate(-1.5deg)",
            }}
          >
            <s-stack gap="small">
              <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                <s-text color="subdued">Shipping address</s-text>
                <s-badge tone="success" icon="check">
                  Deliverable
                </s-badge>
              </s-stack>
              <s-stack gap="none">
                <s-text type="strong">Vesterbrogade 10</s-text>
                <span style={{ textDecoration: "line-through", color: "#8a8a8a" }}>1260 København V</span>
                <s-text type="strong">1620 København V</s-text>
              </s-stack>
              <s-text color="subdued">Fixed before fulfillment, no return-to-sender.</s-text>
            </s-stack>
          </div>
        </s-grid>
      </s-query-container>
    </Card>
  );
}

export default function Analytics() {
  const d = useLoaderData<typeof loader>();
  const { currency, labels, kpis, lines, aov, rates, features, support, ratings, invoices, outcomes, repeat, addresses } = d;
  const navigation = useNavigation();
  const fetcher = useFetcher<typeof action>();

  const money = (n: number) => formatMoney(n, currency);
  const moneyAxis = (n: number) =>
    new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(n);
  /** "0%" at zero, else with `digits` decimals. */
  const pct = (n: number, digits = 2) => (n ? `${n.toFixed(digits)}%` : "0%");
  const pct0 = (n: number) => `${Math.round(n)}%`;
  const count = (n: number) => n.toLocaleString();
  const minutes = (n: number) => formatDuration(Math.round(n));
  const day = (iso: string) => shortDate(iso.slice(0, 10));

  const pending = (field: string) => fetcher.formData?.get("field") === field;
  const turnOn = (field: (typeof TOGGLES)[number]) => (
    <s-button onClick={() => fetcher.submit({ field }, { method: "post" })} loading={pending(field)}>
      Turn it on
    </s-button>
  );

  const kpiTiles: Array<{ label: string; value: string; data: number[]; calc: Calc }> = [
    {
      label: "Revenue",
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
      label: "Time Saved",
      value: formatDuration(kpis.minutes),
      data: lines.minutes,
      calc: {
        text: "Support time your team didn't spend because customers made these edits themselves. Minutes per edit type are set under Settings → Analytics.",
        formula: "Sum of the minutes set for each edit's type",
        rows: [
          ["Counted edits", count(kpis.supportEdits)],
          ["Time saved", formatDuration(kpis.minutes)],
        ],
      },
    },
    {
      label: "Revenue per edit",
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
  const slices: Slice[] = d.editTypes.map((t) => ({ key: t.key, label: t.label, value: t.value, color: t.color }));
  const typesUsed = d.editTypes.filter((t) => t.value > 0).length;
  const revenueSaved = (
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
  );
  const countCard = (title: string, data: number[], total: number, calc: Calc) => (
    <ChartCard title={title} calc={calc} value={count(total)} data={data} labels={labels} format={count} axis={count} />
  );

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

          {/* Upselling */}
          <s-stack gap="base">
            <SectionHead title="Upselling" sub="Revenue from the upsell offers your customers accepted" />
            <s-grid gridTemplateColumns={G12} gap="base">
              <ChartCard
                title="Upsell Revenue"
                value={money(kpis.revenue)}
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
              <s-section>
                <s-stack gap="small">
                  <DashedLabel id="tip-recent-upsells" note="Paid upsells in the selected period.">
                    Recent paid upsells
                  </DashedLabel>
                  {d.recent.length ? (
                    <s-table>
                      <s-table-header-row>
                        <s-table-header listSlot="primary">Order</s-table-header>
                        <s-table-header>Strategy</s-table-header>
                        <s-table-header listSlot="secondary">Products</s-table-header>
                        <s-table-header format="currency">Amount</s-table-header>
                        <s-table-header>Date</s-table-header>
                      </s-table-header-row>
                      <s-table-body>
                        {d.recent.map((r, i) => (
                          <s-table-row key={`${r.at}-${i}`}>
                            <s-table-cell>{r.order ?? "—"}</s-table-cell>
                            <s-table-cell>{r.strategy || "—"}</s-table-cell>
                            <s-table-cell>{r.products.join(", ") || "—"}</s-table-cell>
                            <s-table-cell>{money(r.revenue)}</s-table-cell>
                            <s-table-cell>{day(r.at)}</s-table-cell>
                          </s-table-row>
                        ))}
                      </s-table-body>
                    </s-table>
                  ) : (
                    <Empty
                      icon="cart"
                      heading="No paid upsells yet"
                      text="When a customer pays for an upsell, it will show up here."
                    />
                  )}
                </s-stack>
              </s-section>
            </s-grid>

            <s-grid gridTemplateColumns={G3} gap="base">
              <s-section>
                <s-stack gap="small">
                  <CardHead
                    title="Top Upsell Products"
                    sub={`Top ${TOP_PRODUCTS} products by units sold`}
                    value={money(pt.revenue)}
                    calc={{
                      text: `Products ranked by revenue earned through upsell offers. Ranked across the ${TOP_PRODUCTS} highest-volume upsold products in this period, so a product that sells rarely at a very high price may not appear.`,
                      formula: "Sum of revenue per product, sorted descending",
                      rows: [
                        ["Revenue of products shown", money(pt.revenue)],
                        ["Total units sold", count(pt.units)],
                        ["Products shown", count(pt.count)],
                        ["Avg revenue/unit", money(pt.avgPerUnit)],
                      ],
                    }}
                  />
                  {d.products.length ? (
                    <>
                      <div style={{ maxHeight: 260, overflowY: "auto" }}>
                        <s-stack gap="small">
                          {d.products.map((p) => (
                            <s-grid key={p.key} gridTemplateColumns="auto minmax(0, 1fr) auto" gap="small" alignItems="center">
                              <s-thumbnail src={p.image ?? undefined} alt="" size="small-200" />
                              <s-stack gap="none">
                                <s-text>{p.title}</s-text>
                                <s-text color="subdued">
                                  {p.strategyOnly
                                    ? "Strategy, products not recorded"
                                    : `${count(p.units)} ${p.units === 1 ? "unit" : "units"}`}
                                </s-text>
                              </s-stack>
                              <s-stack gap="small-500" alignItems="end">
                                <s-text>{money(p.revenue)}</s-text>
                                <s-badge tone={p.benchmark >= 0 ? "success" : "warning"}>
                                  {`${p.benchmark >= 0 ? "+" : ""}${Math.round(p.benchmark)}%`}
                                </s-badge>
                              </s-stack>
                            </s-grid>
                          ))}
                        </s-stack>
                      </div>
                      <s-text color="subdued">Benchmark: revenue per unit compared with the average revenue per unit.</s-text>
                    </>
                  ) : (
                    <Empty icon="chart-vertical" heading="No data for this period yet" />
                  )}
                </s-stack>
              </s-section>
              <s-section>
                <s-stack gap="small">
                  <CardHead
                    title="Top Collections"
                    sub={`From the top ${TOP_PRODUCTS} products by units sold`}
                    value={money(d.collectionTotals.revenue)}
                    calc={{
                      text: "Upsell revenue grouped by the collections each product belongs to. A product in several collections counts toward every one of them, so the bars can add up to more than your total upsell revenue. Collection membership is read from Shopify as it stands today, and revenue that belongs to no collection is grouped as Uncategorized.",
                      formula: "Sum of product revenue credited to each of its collections, sorted descending",
                      rows: [
                        ["Revenue of products shown", money(d.collectionTotals.revenue)],
                        ["Collections", count(d.collections.length)],
                        ["Products included", count(d.collectionTotals.products)],
                      ],
                    }}
                  />
                  {d.collections.length ? (
                    <CollectionBars rows={d.collections} money={money} />
                  ) : (
                    <Empty
                      icon="chart-vertical"
                      heading={d.lookups.products ? "No data for this period yet" : "Collections couldn't be loaded"}
                      text={d.lookups.products ? undefined : "Shopify didn't answer. Reload the page to try again."}
                    />
                  )}
                </s-stack>
              </s-section>
              <ChartCard
                title="AOV Impact"
                value={money(aov.impact)}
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
                    ["AOV Impact", money(aov.impact)],
                  ],
                }}
              />
            </s-grid>

            <s-grid gridTemplateColumns={G3} gap="base">
              <ChartCard
                title="AOV Impact %"
                value={pct(aov.impactPct)}
                data={lines.aovImpactPct}
                labels={labels}
                format={(n) => pct(n)}
                axis={pct0}
                calc={{
                  text: "Percentage uplift in average order value from upsells, calculated relative to total store sales. Shows how much upsells contribute to overall revenue. Store sales are your order totals in this period, with taxes and discounts, before returns.",
                  formula: "(Upsell Revenue ÷ Store Sales) × 100",
                  rows: [
                    ["Upsell revenue", money(kpis.revenue)],
                    ["Store sales", money(kpis.sales)],
                    ["AOV impact", pct(aov.impactPct)],
                  ],
                }}
              />
              <ChartCard
                title="Overall AOV Impact"
                value={money(aov.editedImpact)}
                data={lines.perEdit}
                labels={labels}
                format={money}
                axis={moneyAxis}
                calc={{
                  heading: "How AOV Impact (Edited Orders) is Calculated",
                  text: "Average upsell revenue contribution per edited order. Shows how much additional revenue upsells add to each edited order on average.",
                  formula: "Total Upsell Revenue ÷ Edited Orders",
                  rows: [
                    ["Total upsell revenue", money(kpis.revenue)],
                    ["Edited orders", count(kpis.editedOrders)],
                    ["AOV Impact", money(aov.editedImpact)],
                  ],
                }}
              />
              <ChartCard
                title="AOV Impact % (Edited Orders)"
                value={pct(aov.editedImpactPct)}
                data={lines.aovImpactEditedPct}
                labels={labels}
                format={(n) => pct(n)}
                axis={pct0}
                calc={{
                  text: "Percentage uplift in average order value from upsells, calculated only for orders that were edited. Shows upsell impact on the engaged customer segment.",
                  formula: "(Upsell Revenue ÷ Edited Orders Sales) × 100",
                  rows: [
                    ["Upsell revenue", money(kpis.revenue)],
                    ["Edited orders sales", money(aov.editedSales)],
                    ["AOV impact", pct(aov.editedImpactPct)],
                  ],
                }}
              />
            </s-grid>

            <s-grid gridTemplateColumns={G3} gap="base">
              <ChartCard
                title="AOV Lift"
                value={aov.liftOrders ? money(aov.lift) : "—"}
                valueSub={aov.share === null ? undefined : `+${aov.share.toFixed(1)}% of the cart`}
                data={lines.aovLift}
                labels={labels}
                format={money}
                axis={moneyAxis}
                calc={{
                  text: "Among orders that accepted an upsell: the average amount the upsell added to the order, and what share of the cart that represents. AOV Impact % is the equivalent across ALL orders.",
                  formula: "Upsell revenue ÷ orders with an upsell",
                  rows: [
                    ["Avg. added per order", money(aov.lift)],
                    ["Orders with an upsell", count(aov.liftOrders)],
                    ["Share of the cart", aov.share === null ? "—" : `${aov.share.toFixed(1)}%`],
                  ],
                }}
              />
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
            </s-grid>

            <s-grid gridTemplateColumns={G3} gap="base">
              <ChartCard
                title="Edit to Upsell Rate"
                value={pct(rates.editToUpsell)}
                valueSub={`${count(kpis.upsells)} / ${count(kpis.editedOrders)} edited orders`}
                data={lines.editToUpsell}
                labels={labels}
                format={(n) => pct(n)}
                axis={pct0}
                calc={{
                  text: "Paid upsells for every 100 orders customers edited themselves.",
                  formula: "Paid upsells ÷ Edited orders × 100",
                  rows: [
                    ["Paid upsells", count(kpis.upsells)],
                    ["Edited orders", count(kpis.editedOrders)],
                    ["Edit to upsell rate", pct(rates.editToUpsell)],
                  ],
                }}
              />
              <ChartCard
                title="Repeat Purchase Rate"
                value={repeat.customers ? pct(repeat.rate, 1) : "—"}
                valueSub={repeat.customers ? `${count(repeat.again)} / ${count(repeat.customers)} customers` : undefined}
                data={repeat.series}
                labels={labels}
                format={(n) => pct(n, 1)}
                axis={pct0}
                calc={{
                  text: "Customers who accepted an upsell in this period and placed another order at least a day later. Guests, and upsells from before customers were recorded, aren't counted.",
                  formula: "Upsell customers who ordered again ÷ Upsell customers × 100",
                  rows: [
                    ["Upsell customers", count(repeat.customers)],
                    ["Ordered again", repeat.known ? count(repeat.again) : "—"],
                    ["Repeat purchase rate", repeat.customers ? pct(repeat.rate, 1) : "—"],
                  ],
                }}
              />
            </s-grid>
          </s-stack>

          {/* Order edits */}
          <s-stack gap="base">
            <SectionHead title="Order edits" sub="What customers change on their orders" />
            <s-grid gridTemplateColumns={G3} gap="base">
              <ChartCard
                title="Cost Savings"
                value={money(kpis.supportCost)}
                data={lines.supportCost}
                labels={labels}
                format={money}
                axis={moneyAxis}
                calc={{
                  text: "Each self-service order edit saves your support team from handling a ticket manually. The cost per ticket of each edit type is set under Settings → Analytics.",
                  formula:
                    d.costs.uniform !== null ? "Total Edits × Cost per Ticket" : "Sum of the cost per ticket of each edit's type",
                  rows: [["Total edits", count(kpis.supportEdits)], costRow, ["Total savings", money(kpis.supportCost)]],
                }}
              />
              <s-section>
                <s-stack gap="small">
                  <CardHead
                    title="Self-serve edit rate"
                    value={pct(ss.rate)}
                    calc={{
                      heading: "How Self-serve Edit Rate is Calculated",
                      text: "Share of your orders that customers edited themselves. Both sides count unique orders by the date the order was placed. Point-of-sale orders are excluded. The order count starts at your install date, since edits only exist from then on.",
                      formula: "Orders edited by customers ÷ Total orders × 100",
                      rows: [
                        ["Orders edited by customers", count(ss.edited)],
                        ["Total orders", count(ss.total)],
                        ["Counted from", day(ss.from)],
                        ["Self-serve edit rate", pct(ss.rate)],
                      ],
                    }}
                  />
                  <Ring pct={ss.rate} label={pct(ss.rate, ss.rate >= 10 ? 0 : 1)} />
                  <s-stack alignItems="center" gap="none">
                    <s-text>{`${count(ss.edited)} orders edited by customers`}</s-text>
                    {ss.installInRange ? (
                      <s-text color="subdued">{`Counted from your install date on ${day(ss.from)}`}</s-text>
                    ) : null}
                  </s-stack>
                </s-stack>
              </s-section>
              {countCard("Address Edits", lines.address, d.counts.ADDRESS, {
                text: "Count of shipping address changes customers made themselves on the thank-you or order status page, before the order was fulfilled.",
                formula: "Count of address edits",
                rows: [["Total address edits", count(d.counts.ADDRESS)]],
              })}
            </s-grid>

            <s-section>
              <s-stack gap="small">
                <CalcLabel
                  title="Edit Types"
                  calc={{
                    text: "Every order edit customers made themselves in this period, grouped by the type of change.",
                    formula: "Count of edits per edit type",
                    rows: [
                      ["Total edits", count(kpis.edits)],
                      ["Types with edits", count(typesUsed)],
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
                    text="Once customers start editing their orders, a breakdown by edit type will appear here. Try a longer date range."
                  />
                )}
              </s-stack>
            </s-section>

            <s-grid gridTemplateColumns={G3} gap="base">
              {countCard("Contact Changes", lines.contact, d.counts.CONTACT, {
                text: "Count of contact information updates made by customers themselves. Includes email address and phone number changes.",
                formula: "Count of contact edits",
                rows: [["Total contact changes", count(d.counts.CONTACT)]],
              })}
              {countCard("Quantity Changes", lines.quantity, d.counts.QUANTITY, {
                text: "Count of product quantity changes made by customers themselves. Includes increases and decreases to line item quantities.",
                formula: "Count of quantity edits",
                rows: [["Total quantity changes", count(d.counts.QUANTITY)]],
              })}
              {countCard("Product Variants", lines.variant, d.counts.VARIANT, {
                heading: "How Variants Switched is Calculated",
                text: "Count of product variant changes made by customers. Includes size, color, or other variant modifications to existing line items.",
                formula: "Count of variant swap edits",
                rows: [["Total variant switches", count(d.counts.VARIANT)]],
              })}
            </s-grid>

            <s-grid gridTemplateColumns={G3} gap="base">
              {features.discount ? (
                countCard("Discount Codes Applied", lines.discount, d.counts.DISCOUNT, {
                  text: "Discount codes customers applied after checkout because they forgot to enter them.",
                  formula: "Count of discount code edits",
                  rows: [["Codes applied", count(d.counts.DISCOUNT)]],
                })
              ) : (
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
              )}
              {features.invoice ? (
                countCard("Invoice Downloads", invoices.series, invoices.count, {
                  text: "Count of tax invoices downloaded or printed by customers from their order page. Each download is counted as a separate event.",
                  formula: "Count of invoice downloads",
                  rows: [["Total invoices downloaded", count(invoices.count)]],
                })
              ) : (
                <EmptyCard
                  title="Invoice Downloads"
                  value="–"
                  sub="invoices downloaded"
                  heading="Invoice downloads are turned off"
                  text="Add a Download invoice button to the order status page, so customers can print or save their invoice."
                  action={<s-button href="/app/app-blocks/invoice">Turn it on</s-button>}
                  calc={{
                    text: "Count of tax invoices downloaded or printed by customers from their order page. Each download is counted as a separate event.",
                    formula: "Count of invoice downloads",
                  }}
                />
              )}
            </s-grid>
          </s-stack>

          {/* Address validation */}
          <s-stack gap="base">
            <SectionHead
              title="Address validation"
              sub="Address issues caught and corrected before they become failed deliveries"
            />
            {features.addressValidation ? (
              <s-grid gridTemplateColumns={KPIS} gap="base">
                <KpiCard
                  label="Addresses checked"
                  value={count(addresses.checked)}
                  spark={addresses.series.checked}
                  calc={{
                    text: "Shipping addresses Google checked in this period. Each order is checked once, while the customer can still change it.",
                    formula: "Count of address checks",
                    rows: [["Addresses checked", count(addresses.checked)]],
                  }}
                />
                <KpiCard
                  label="Issues found"
                  value={count(addresses.issues)}
                  spark={addresses.series.issues}
                  calc={{
                    text: "Addresses Google couldn't fully confirm: it suggested a correction, or the customer was asked to check the address.",
                    formula: "Suggested corrections + addresses to check",
                    rows: [
                      ["Suggestions", count(addresses.suggestions)],
                      ["To check", count(addresses.toCheck)],
                      ["Issues found", count(addresses.issues)],
                    ],
                  }}
                />
                <KpiCard
                  label="Fixed before fulfillment"
                  value={count(addresses.fixed)}
                  spark={addresses.series.fixed}
                  calc={{
                    text: "Doubtful addresses the customer corrected, by using Google's suggestion or editing the address themselves.",
                    formula: "Suggestions used + addresses edited",
                    rows: [
                      ["Suggestion used", count(addresses.suggestionUsed)],
                      ["Edited by the customer", count(addresses.edited)],
                      ["Fixed", count(addresses.fixed)],
                    ],
                  }}
                />
                <KpiCard
                  label="Confirmed as entered"
                  value={count(addresses.confirmed)}
                  spark={addresses.series.confirmed}
                  calc={{
                    text: "Doubtful addresses the customer said were correct as entered. Open ones still carry the order tag, if tagging is on.",
                    formula: "Count of confirmed addresses",
                    rows: [
                      ["Confirmed", count(addresses.confirmed)],
                      ["Still open", count(addresses.open)],
                    ],
                  }}
                />
              </s-grid>
            ) : (
              <AddressPromo />
            )}
          </s-stack>

          {/* Customer experience */}
          <s-stack gap="base">
            <SectionHead title="Customer experience" />
            <s-grid gridTemplateColumns={G3} gap="base">
              <s-section>
                <s-stack gap="base">
                  <CardHead
                    title="Cancellation outcomes by reason"
                    calc={{
                      heading: "How Outcomes by Reason is Calculated",
                      text: "Retained includes orders kept and eligible reorders placed within 24 hours of cancellation. Cancelled means no reorder is recorded yet. Pending requests and orders without a reason are excluded.",
                      formula: "Retained + Cancelled without a recorded reorder, grouped by reason",
                      rows: [
                        ["Reasons included", count(outcomes.reasons.length)],
                        ["Retained", count(outcomes.retained)],
                        ["Cancelled, no reorder recorded", count(outcomes.cancelled)],
                      ],
                    }}
                  />
                  {outcomes.reasons.length ? (
                    <OutcomeBars rows={outcomes.reasons} />
                  ) : (
                    <Empty icon="chart-vertical" heading="No outcomes yet" text="Outcomes appear after processing." />
                  )}
                  <s-text color="subdued">
                    Pending requests and orders without a recorded reason are excluded. Outcomes can change as reorder checks finish.
                  </s-text>
                </s-stack>
              </s-section>
              {countCard("Cancellations", outcomes.cancellationSeries, outcomes.cancellations, {
                heading: "How Cancellation Reasons is Calculated",
                text: "Cancelled orders with no recorded reorder are grouped by the reason selected. Kept orders and recorded reorders are excluded. Outcomes can change as reorder checks finish.",
                formula: "Count of cancelled orders without a recorded reorder, grouped by reason",
                rows: [["Total cancellations analyzed", count(outcomes.cancellations)]],
              })}
              <ChartCard
                title="Time to cancel decision"
                value={d.cancel.avgMinutes === null ? "—" : minutes(d.cancel.avgMinutes)}
                data={lines.cancelMinutes}
                labels={labels}
                format={minutes}
                axis={minutes}
                calc={{
                  heading: "How Time to Cancel Decision is Calculated",
                  text: "Average minutes from order creation to the cancellation decision, plotted over time.",
                  formula: "avg(time from order created → cancel decision)",
                  rows: [
                    ["Average time", minutes(d.cancel.avgMinutes ?? 0)],
                    ["Orders with timing", count(d.cancel.timed)],
                  ],
                }}
              />
            </s-grid>

            <s-grid gridTemplateColumns={G12} gap="base">
              {features.rating || ratings.count ? (
                <s-section>
                  <s-stack gap="base">
                    <CardHead
                      title="NPS Score Impact"
                      value={ratings.average === null ? undefined : `${ratings.average.toFixed(1)} ★`}
                      calc={{
                        text: "Post-edit satisfaction ratings of 1 to 5 stars, collected after customers finish changing an order.",
                        rows: [
                          ["Ratings", count(ratings.count)],
                          ["Average rating", ratings.average === null ? "—" : `${ratings.average.toFixed(1)} ★`],
                          ["Written feedback", count(ratings.withComment)],
                        ],
                      }}
                    />
                    {ratings.count ? (
                      <s-stack gap="base">
                        <RatingBars rows={ratings.distribution} />
                        {ratings.comments.map((c, i) => (
                          <s-stack key={i} gap="none">
                            <s-text color="subdued">{`${"★".repeat(c.stars)} · Order ${c.orderName}`}</s-text>
                            <s-text>{c.comment}</s-text>
                          </s-stack>
                        ))}
                      </s-stack>
                    ) : (
                      <Empty icon="star" heading="No NPS scores yet" text="Customer ratings will appear here once responses come in." />
                    )}
                    <s-divider />
                    <s-text color="subdued">
                      {ratings.count ? `${count(ratings.count)} ${ratings.count === 1 ? "rating" : "ratings"}` : "Waiting for scores"}
                    </s-text>
                  </s-stack>
                </s-section>
              ) : (
                <EmptyCard
                  title="NPS Score Impact"
                  heading="Ratings are turned off"
                  text="Ask customers to rate how easy it was to change their order."
                  action={<s-button href="/app/app-blocks/rating">Turn it on</s-button>}
                  calc={{ text: "Post-edit satisfaction ratings of 1 to 5 stars, collected after customers finish changing an order." }}
                />
              )}
              {!features.cancel ? (
                <EmptyCard
                  title="Cancellation reasons"
                  sub="Why customers cancel"
                  heading="Self-service cancellation is turned off"
                  text="Let customers cancel themselves - and tell you why they did."
                  action={turnOn("allowCancel")}
                  calc={{
                    heading: "How Cancellation Reasons is Calculated",
                    text: "Cancelled orders in this period with the reason the customer picked in the cancellation flow. Turn self-service cancellation on to start collecting them.",
                  }}
                />
              ) : (
                <s-section>
                  <s-stack gap="base">
                    <CardHead
                      title="Cancellation reasons"
                      sub="Why customers cancel"
                      calc={{
                        heading: "How Cancellation Reasons is Calculated",
                        text: "Cancelled orders in this period with the reason the customer picked in the cancellation flow.",
                        rows: [
                          ["Cancelled orders", count(d.cancel.count)],
                          ["With a reason", count(d.cancel.withReason)],
                        ],
                      }}
                    />
                    {d.cancel.reasons.length ? (
                      <CountTable
                        label="Reason"
                        rows={d.cancel.reasons.map((r) => ({ key: r.reason, label: r.reason, count: r.count }))}
                        total={d.cancel.count}
                      />
                    ) : (
                      <Empty
                        icon="chat"
                        heading="No cancellation reasons yet"
                        text="Customer cancellation reasons will appear here once shoppers cancel an order."
                      />
                    )}
                  </s-stack>
                </s-section>
              )}
            </s-grid>

            <s-grid gridTemplateColumns={G3} gap="base">
              <s-section>
                <s-stack gap="base">
                  <CardHead
                    title="Support messages"
                    calc={{
                      text: "Messages customers submit through the in-app contact form while editing or cancelling an order.",
                      rows: [["Recent messages", count(support.count)]],
                    }}
                  />
                  {support.recent.length ? (
                    <MessageList rows={support.recent} day={day} />
                  ) : (
                    <s-text color="subdued">No support messages yet.</s-text>
                  )}
                  <s-divider />
                  <s-text color="subdued">
                    {features.support
                      ? "Customer support messages will appear here once shoppers submit the contact form."
                      : "The contact form is turned off (App blocks → Contact Form)."}
                  </s-text>
                </s-stack>
              </s-section>
              {revenueSaved}
            </s-grid>
          </s-stack>

          {d.ordersCapped ? <s-text color="subdued">Order counts include the most recent 2,000 orders in this period.</s-text> : null}
          {d.editedCapped ? (
            <s-text color="subdued">
              Edited-order sales, placement dates and cancel timings include the {count(EDITED_LOOKUP)} most recently edited orders.
            </s-text>
          ) : null}
          {!d.lookups.orders ? (
            <s-text color="subdued">
              Shopify didn&apos;t answer for the edited orders, so their sales, placement dates and cancel timings are missing. Reload the page to try again.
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
