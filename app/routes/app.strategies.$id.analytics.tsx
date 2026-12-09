import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { redirect, useLoaderData, useNavigate, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { STATUSES, STATUS_LABEL, parsePlacements, typeLabel, type Status } from "../lib/strategies";
import { CellGrid, Hero, KpiCell, formatMoney, timeAgo } from "../components/ui";
import { AreaChart, shortDate } from "../components/charts";

const RANGES = [7, 30, 90] as const;

/** Performance of one strategy (opened from the chart icon on the Strategies list). */
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const offer = await db.offer.findFirst({ where: { id: params.id, shop } });
  if (!offer) throw redirect("/app/strategies");

  const asked = Number(new URL(request.url).searchParams.get("range"));
  const days = (RANGES as readonly number[]).includes(asked) ? asked : 30;
  const since = new Date(Date.now() - days * 86_400_000);

  const [events, shopRes] = await Promise.all([
    db.offerEvent.findMany({
      where: { shop, offerId: offer.id, createdAt: { gte: since } },
      select: {
        type: true,
        revenue: true,
        orderTotal: true,
        orderRef: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    admin.graphql(`#graphql
      query StrategyAnalyticsShop { shop { currencyCode } }`),
  ]);
  const currency = ((await shopRes.json()).data?.shop?.currencyCode as string) || "USD";

  const labels: string[] = [];
  for (let i = days - 1; i >= 0; i--) labels.push(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10));
  const revenue = new Map(labels.map((l) => [l, 0]));
  const views = new Map(labels.map((l) => [l, 0]));
  let viewCount = 0;
  let acceptCount = 0;
  let declineCount = 0;
  let revenueTotal = 0;
  const withTotal: number[] = [];
  for (const e of events) {
    const k = e.createdAt.toISOString().slice(0, 10);
    if (e.type === "VIEW") {
      viewCount++;
      if (views.has(k)) views.set(k, views.get(k)! + 1);
    } else if (e.type === "ACCEPT") {
      acceptCount++;
      revenueTotal += e.revenue;
      if (e.orderTotal > 0) withTotal.push(e.orderTotal);
      if (revenue.has(k)) revenue.set(k, revenue.get(k)! + e.revenue);
    } else if (e.type === "DECLINE") declineCount++;
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  const avgUpsell = acceptCount ? revenueTotal / acceptCount : 0;
  const aov = withTotal.length ? withTotal.reduce((a, b) => a + b, 0) / withTotal.length : 0;

  return {
    days,
    currency,
    strategy: {
      id: offer.id,
      name: offer.title || "Untitled Strategy",
      status: ((STATUSES as readonly string[]).includes(offer.status) ? offer.status : "DRAFT") as Status,
      type: typeLabel(parsePlacements(offer.placements)),
      market: offer.market === "ALL" ? "All markets" : offer.market,
      product: offer.productTitle,
    },
    kpis: {
      revenue: round(revenueTotal),
      upsells: acceptCount,
      views: viewCount,
      declines: declineCount,
      cvr: viewCount ? (acceptCount / viewCount) * 100 : null,
      rpv: viewCount ? revenueTotal / viewCount : null,
      avgUpsell: round(avgUpsell),
      upsellVsAov: aov ? (avgUpsell / aov) * 100 : null,
    },
    revenueSeries: labels.map((l) => ({
      label: l,
      value: round(revenue.get(l)!),
    })),
    viewSeries: labels.map((l) => ({ label: l, value: views.get(l)! })),
    recent: events
      .filter((e) => e.type === "ACCEPT")
      .slice(0, 20)
      .map((e) => ({
        at: e.createdAt.toISOString(),
        revenue: e.revenue,
        orderTotal: e.orderTotal,
        ref: e.orderRef,
      })),
  };
};

export default function StrategyAnalytics() {
  const { days, currency, strategy, kpis, revenueSeries, viewSeries, recent } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const money = (n: number) => formatMoney(n, currency);
  const moneyAxis = (n: number) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);
  const dash = (v: number | null, f: (n: number) => string) => (v === null ? "—" : f(v));

  const tiles = [
    {
      label: "Upsell Revenue",
      value: money(kpis.revenue),
      hint: `From ${kpis.upsells} upsells`,
    },
    {
      label: "Views",
      value: kpis.views.toLocaleString(),
      hint: `${kpis.declines} declined`,
    },
    {
      label: "Conversion Rate",
      value: dash(kpis.cvr, (n) => `${n.toFixed(1)}%`),
      hint: "Upsells ÷ views",
    },
    {
      label: "Revenue per View",
      value: dash(kpis.rpv, money),
      hint: "Revenue ÷ views",
    },
    {
      label: "Upsells",
      value: kpis.upsells.toLocaleString(),
      hint: "Accepted offers",
    },
    {
      label: "Average Upsell Value",
      value: money(kpis.avgUpsell),
      hint: "Revenue ÷ upsells",
    },
    {
      label: "Upsell vs. AOV",
      value: dash(kpis.upsellVsAov, (n) => `+${n.toFixed(1)}%`),
      hint: "Average upsell ÷ original order",
    },
    {
      label: "Status",
      value: STATUS_LABEL[strategy.status],
      hint: `${strategy.type} · ${strategy.market}`,
    },
  ];

  return (
    <s-page heading={`${strategy.name} analytics`} inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app/strategies">
        Upsell Strategies
      </s-link>

      <s-stack gap="base">
        <Hero
          icon="chart-vertical"
          title={strategy.name}
          subtitle={strategy.product ? `Offers ${strategy.product}` : "No product chosen yet"}
          actions={
            <>
              {navigation.state === "loading" ? <s-spinner size="base" accessibilityLabel="Loading" /> : null}
              <s-button icon="calendar" commandFor="analytics-range">
                Last {days} days
              </s-button>
              <s-menu id="analytics-range" accessibilityLabel="Date range">
                {RANGES.map((r) => (
                  <s-button key={r} onClick={() => navigate(`?range=${r}`, { replace: true })}>
                    Last {r} days
                  </s-button>
                ))}
              </s-menu>
              <s-button variant="primary" icon="edit" href={`/app/strategies/${strategy.id}`}>
                Edit strategy
              </s-button>
            </>
          }
        />

        <s-box background="base" border="base" borderRadius="large-100" overflow="hidden">
          <s-query-container>
            <CellGrid columns="@container (inline-size > 900px) 1fr 1fr 1fr 1fr, 1fr 1fr">
              {tiles.map((t, i) => (
                <KpiCell
                  key={t.label}
                  first={i % 4 === 0}
                  label={t.label}
                  value={t.value}
                  hint={t.hint}
                  range={t.label !== "Status" ? `Last ${days} days` : undefined}
                />
              ))}
            </CellGrid>
          </s-query-container>
        </s-box>

        <s-section heading={`Upsell revenue per day (${currency})`}>
          {revenueSeries.some((p) => p.value > 0) ? (
            <AreaChart data={revenueSeries} format={money} axisFormat={moneyAxis} label={`${strategy.name}: revenue per day`} />
          ) : (
            <s-box padding="large-200">
              <s-stack alignItems="center">
                <s-text color="subdued">No upsell revenue in the last {days} days.</s-text>
              </s-stack>
            </s-box>
          )}
        </s-section>

        <s-section heading="Views per day">
          {viewSeries.some((p) => p.value > 0) ? (
            <AreaChart data={viewSeries} format={(n) => `${n} views`} label={`${strategy.name}: views per day`} />
          ) : (
            <s-box padding="large-200">
              <s-stack alignItems="center">
                <s-text color="subdued">This strategy hasn&apos;t been shown in the last {days} days.</s-text>
              </s-stack>
            </s-box>
          )}
        </s-section>

        <s-section heading="Recent upsells" padding="none">
          {recent.length ? (
            <s-table variant="auto">
              <s-table-header-row>
                <s-table-header listSlot="primary">When</s-table-header>
                <s-table-header format="currency" listSlot="secondary">
                  Upsell
                </s-table-header>
                <s-table-header format="currency">Original order</s-table-header>
                <s-table-header listSlot="inline">Date</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {recent.map((r, i) => (
                  <s-table-row key={`${r.at}-${i}`}>
                    <s-table-cell>{timeAgo(r.at)}</s-table-cell>
                    <s-table-cell>{money(r.revenue)}</s-table-cell>
                    <s-table-cell>{r.orderTotal ? money(r.orderTotal) : "—"}</s-table-cell>
                    <s-table-cell>{shortDate(r.at.slice(0, 10))}</s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          ) : (
            <s-box padding="large-200">
              <s-stack alignItems="center">
                <s-text color="subdued">No upsells accepted in the last {days} days.</s-text>
              </s-stack>
            </s-box>
          )}
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
