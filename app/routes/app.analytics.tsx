import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useNavigation, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { parseSupportCosts, type EditTypeKey } from "../lib/support-costs";
import { BigNumber, Cell, CellGrid, DashedLabel, KpiCell, formatMoney } from "../components/ui";
import { AreaChart, Donut, MultiAreaChart, type Slice } from "../components/charts";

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
  const revenue = blank(),
    accepts = blank(),
    declines = blank(),
    upsellSum = blank(),
    totalSum = blank(),
    withTotal = blank();
  const products = new Map<string, { title: string; image: string | null; units: number; revenue: number }>();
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
    reasons: [...reasons.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6),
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

const G3 = "@container (inline-size > 760px) 1fr 1fr 1fr, 1fr";
const G2 = "@container (inline-size > 760px) 1fr 1fr, 1fr";
const KPIS = "@container (inline-size > 900px) 1fr 1fr 1fr 1fr, 1fr 1fr";

/** Card title with the explanation as a tooltip. */
function CardTitle({ id, title, note }: { id: string; title: string; note?: string }) {
  return (
    <DashedLabel id={id} note={note}>
      {title}
    </DashedLabel>
  );
}

/** Underlined tabs on a bottom rule. */
function Tabs({
  tabs,
  current,
  onSelect,
}: {
  tabs: Array<{ key: string; label: string }>;
  current: string;
  onSelect: (key: string) => void;
}) {
  return (
    <s-box borderStyle="none none solid none" borderWidth="none none base none" borderColor="base">
      {/* A grid, not an inline stack: s-clickable takes the full width and would wrap. */}
      <s-grid gridTemplateColumns={`${tabs.map(() => "auto").join(" ")} 1fr`} gap="none" justifyItems="start">
        {tabs.map((t) => (
          <s-clickable
            key={t.key}
            paddingBlock="small"
            paddingInline="base"
            borderStyle="none none solid none"
            borderWidth={t.key === current ? "none none base none" : "none"}
            borderColor="strong"
            accessibilityLabel={`${t.label}${t.key === current ? ", selected" : ""}`}
            onClick={() => onSelect(t.key)}
          >
            <s-text color={t.key === current ? undefined : "subdued"}>{t.label}</s-text>
          </s-clickable>
        ))}
      </s-grid>
    </s-box>
  );
}

/** Centered message for a card with no data. */
function Empty({ heading, text, action }: { heading?: string; text: string; action?: React.ReactNode }) {
  return (
    <s-box padding="large">
      <s-stack alignItems="center" gap="small-200">
        {heading ? <s-text type="strong">{heading}</s-text> : null}
        <s-text color="subdued">{text}</s-text>
        {action}
      </s-stack>
    </s-box>
  );
}

/** Count + share per row (cancellation reasons, order statuses). */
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
  const id = `tip-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <s-section>
      <s-stack gap="small">
        <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="start">
          <CardTitle id={id} title={title} note={note} />
          <s-stack gap="none" alignItems="end">
            <BigNumber>{value}</BigNumber>
            <s-text color="subdued">{sub}</s-text>
          </s-stack>
        </s-grid>
        <AreaChart
          data={labels.map((l, i) => ({ label: l, value: data[i] ?? 0 }))}
          format={format}
          axisFormat={axis}
          label={`${title} per day`}
          height={200}
          tone={tone}
          peakLabel={false}
        />
      </s-stack>
    </s-section>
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
    <s-section>
      <s-stack gap="small-300">
        <s-grid gridTemplateColumns="1fr auto" gap="base">
          <DashedLabel>{title}</DashedLabel>
          {value !== undefined ? <s-text color="subdued">{value}</s-text> : null}
        </s-grid>
        <s-text color="subdued">{sub}</s-text>
        <Empty heading={heading} text={text} action={action} />
      </s-stack>
    </s-section>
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
    <s-button onClick={() => fetcher.submit({ field }, { method: "post" })} loading={pending(field)}>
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

  return (
    <s-page inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app">
        Home
      </s-link>
      <s-query-container>
        <s-stack gap="large">
          {/* Header */}
          <s-stack gap="base">
            <s-stack direction="inline" justifyContent="space-between" alignItems="start" gap="base">
              <s-stack gap="small-300">
                <s-heading>Analytics</s-heading>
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
            <Tabs
              tabs={[
                { key: "editing", label: "Order Editing" },
                { key: "tracking", label: "Tracking" },
              ]}
              current={tab}
              onSelect={(t) => go({ tab: t })}
            />
          </s-stack>

          {tab === "editing" ? (
            <>
              {/* KPIs + main chart */}
              <s-box background="base" border="base" borderRadius="large-100" overflow="hidden">
                <CellGrid columns={KPIS}>
                  {kpiTiles.map((t, i) => (
                    <KpiCell
                      key={t.label}
                      first={i === 0}
                      label={t.label}
                      value={t.value}
                      hint={t.hint}
                      spark={t.data}
                      range={`Last ${days} days`}
                    />
                  ))}
                </CellGrid>
                <s-box padding="base">
                  <s-stack gap="base">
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
                  </s-stack>
                </s-box>
              </s-box>

              {/* Sales Channel */}
              <s-stack gap="base">
                <s-heading>Sales Channel</s-heading>
                <s-grid gridTemplateColumns={G3} gap="base">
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
                </s-grid>

                <s-grid gridTemplateColumns={G2} gap="base">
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
                  <s-section>
                    <s-stack gap="small">
                      <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
                        <DashedLabel>Top Upsell Products</DashedLabel>
                        <s-button href="/app/strategies">View all</s-button>
                      </s-grid>
                      <s-stack direction="inline" gap="base">
                        <s-text type="strong">{money(kpis.revenue)}</s-text>
                        <s-text>{totalUnits} units</s-text>
                      </s-stack>
                      {d.topProducts.length ? (
                        <s-table>
                          <s-table-header-row>
                            <s-table-header listSlot="primary">Product</s-table-header>
                            <s-table-header format="numeric">Units</s-table-header>
                            <s-table-header format="currency" listSlot="secondary">
                              Revenue
                            </s-table-header>
                            <s-table-header format="numeric">Benchmark</s-table-header>
                          </s-table-header-row>
                          <s-table-body>
                            {d.topProducts.map((p) => (
                              <s-table-row key={p.id}>
                                <s-table-cell>
                                  <s-stack direction="inline" gap="small" alignItems="center">
                                    <s-thumbnail src={p.image ?? undefined} alt="" size="small-200" />
                                    <s-text>{p.title}</s-text>
                                  </s-stack>
                                </s-table-cell>
                                <s-table-cell>{p.units}</s-table-cell>
                                <s-table-cell>{money(p.revenue)}</s-table-cell>
                                <s-table-cell>
                                  <s-badge tone={p.benchmark >= 0 ? "success" : "warning"}>
                                    {`${p.benchmark >= 0 ? "+" : ""}${Math.round(p.benchmark)}%`}
                                  </s-badge>
                                </s-table-cell>
                              </s-table-row>
                            ))}
                          </s-table-body>
                        </s-table>
                      ) : (
                        <Empty text={`No upsells paid in the last ${days} days.`} />
                      )}
                      <s-text color="subdued">Benchmark: revenue per unit compared with the average upsell value.</s-text>
                    </s-stack>
                  </s-section>
                </s-grid>

                <s-section>
                  <s-stack gap="base">
                    <DashedLabel>Checkout Upsell Funnel</DashedLabel>
                    <CellGrid columns={KPIS}>
                      {[
                        { label: "Views", value: "0", hint: "checkouts shown an offer" },
                        { label: "Add-clicks", value: "0", hint: "checkouts that added one" },
                        { label: "Conversions", value: "0", hint: "orders that kept the upsell" },
                        { label: "Revenue", value: money(0), hint: "confirmed upsell revenue" },
                      ].map((f, i) => (
                        <Cell key={f.label} first={i === 0} bottom={false}>
                          <s-stack gap="small-300">
                            <DashedLabel>{f.label}</DashedLabel>
                            <BigNumber>{f.value}</BigNumber>
                            <s-text color="subdued">{f.hint}</s-text>
                          </s-stack>
                        </Cell>
                      ))}
                    </CellGrid>
                  </s-stack>
                </s-section>
              </s-stack>

              {/* Customer Service */}
              <s-stack gap="base">
                <s-heading>Customer Service</s-heading>
                <s-grid gridTemplateColumns={G2} gap="base">
                  <s-section>
                    <s-stack gap="small">
                      <DashedLabel>Edit Types</DashedLabel>
                      <BigNumber>{kpis.edits}</BigNumber>
                      {kpis.edits ? (
                        <Donut slices={slices} label="Order edits by type" />
                      ) : (
                        <Empty text={`No order edits in the last ${days} days.`} />
                      )}
                    </s-stack>
                  </s-section>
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
                </s-grid>

                <s-grid gridTemplateColumns={G3} gap="base">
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
                    <s-section>
                      <s-stack gap="base">
                        <s-stack gap="small-300">
                          <DashedLabel>Cancellation Reasons</DashedLabel>
                          <s-text color="subdued">Why customers cancel</s-text>
                        </s-stack>
                        <CountTable
                          label="Reason"
                          rows={d.reasons.map((r) => ({ key: r.reason, label: r.reason, count: r.count }))}
                          total={sum(d.reasons.map((r) => r.count))}
                        />
                      </s-stack>
                    </s-section>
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
                </s-grid>
              </s-stack>
            </>
          ) : (
            /* Tracking tab */
            <s-stack gap="base">
              <s-box background="base" border="base" borderRadius="large-100" overflow="hidden">
                <CellGrid columns={KPIS}>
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
                      data: lines.lookups.map((n, i) => (n * lines.foundRate[i]) / 100),
                    },
                    {
                      label: "Not Found",
                      value: d.tracking.notFound.toLocaleString(),
                      hint: "Wrong number or email",
                      data: lines.lookups.map((n, i) => n - (n * lines.foundRate[i]) / 100),
                    },
                    {
                      label: "WISMO Savings",
                      value: money(d.tracking.wismoSaved),
                      hint: `Lookups × ${d.tracking.wismoRate}% deflected × cost per ticket`,
                      data: lines.lookups,
                    },
                  ].map((t, i) => (
                    <KpiCell
                      key={t.label}
                      first={i === 0}
                      label={t.label}
                      value={t.value}
                      hint={t.hint}
                      spark={t.data}
                      range={`Last ${days} days`}
                    />
                  ))}
                </CellGrid>
                <s-box padding="base">
                  {d.tracking.lookups ? (
                    <AreaChart
                      data={labels.map((l, i) => ({ label: l, value: lines.lookups[i] }))}
                      format={(n) => `${n} lookups`}
                      label="Tracking lookups per day"
                    />
                  ) : (
                    <Empty
                      heading="No tracking lookups yet"
                      text={
                        features.tracking
                          ? "Link the status page from your store's menu or shipping emails so customers can find it."
                          : "The tracking page is turned off, so customers can't look up their orders."
                      }
                      action={
                        features.tracking ? (
                          <s-button href={d.trackingUrl} target="_blank">
                            Open status page
                          </s-button>
                        ) : (
                          turnOn("trackingEnabled")
                        )
                      }
                    />
                  )}
                </s-box>
              </s-box>

              <s-grid gridTemplateColumns={G2} gap="base">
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
                <s-section>
                  <s-stack gap="base">
                    <s-stack gap="small-300">
                      <DashedLabel>Order Status When Tracked</DashedLabel>
                      <s-text color="subdued">Fulfillment status of the orders customers looked up</s-text>
                    </s-stack>
                    {d.tracking.statuses.length ? (
                      <CountTable
                        label="Status"
                        rows={d.tracking.statuses.map((x) => ({
                          key: x.status,
                          label: STATUS_LABEL[x.status] ?? x.status,
                          count: x.count,
                        }))}
                        total={d.tracking.found}
                      />
                    ) : (
                      <Empty text={`No orders tracked in the last ${days} days.`} />
                    )}
                  </s-stack>
                </s-section>
              </s-grid>
            </s-stack>
          )}

          {d.ordersCapped ? <s-text color="subdued">Order counts include the most recent 2,000 orders in this period.</s-text> : null}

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
