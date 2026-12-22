import { useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { parseSupportCosts, type EditTypeKey } from "../lib/support-costs";
import {
  BigNumber,
  Card,
  EmptyState,
  IconTile,
  PageTitle,
  formatMoney,
} from "../components/ui";
import { DateRangePicker } from "../components/date-range-picker";
import { chartBuckets, inRange, resolveRange } from "../lib/date-range";
import { AreaChart, Sparkline, shortDate } from "../components/charts";
import { BRAND } from "../components/theme";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const range = resolveRange(new URL(request.url).searchParams);
  const { since, until } = range;

  const [
    settings,
    accepts,
    edits,
    activeOffers,
    offerCount,
    editCount,
    viewCount,
    shopRes,
  ] = await Promise.all([
    getSettings(shop),
    db.offerEvent.findMany({
      where: { shop, type: "ACCEPT", createdAt: { gte: since, lt: until } },
      select: { revenue: true, createdAt: true },
    }),
    db.orderEditLog.findMany({
      where: { shop, createdAt: { gte: since, lt: until } },
      select: { orderId: true, action: true, createdAt: true },
    }),
    db.offer.count({ where: { shop, active: true } }),
    db.offer.count({ where: { shop } }),
    db.orderEditLog.count({ where: { shop } }),
    db.offerEvent.count({ where: { shop, type: "VIEW" } }),
    admin.graphql(`#graphql
      query DashboardShop { shop { currencyCode primaryDomain { host } } }`),
  ]);
  const shopData = (await shopRes.json()).data?.shop;
  const host = shopData?.primaryDomain?.host ?? shop;

  // Minutes saved per edit type (Settings → Analytics); types switched off count 0.
  const costs = parseSupportCosts(
    settings.supportCosts,
    settings.supportCostPerEdit,
  );
  const minutesFor = (action: string) => {
    const t = costs.types[action as EditTypeKey];
    return t?.on ? t.minutes : 0;
  };
  const round = (n: number) => Math.round(n * 100) / 100;

  /** Revenue, minutes saved, revenue per edited order and edits per bucket (UTC), oldest first, zero-filled. */
  const seriesFor = (keys: string[], keyOf: (d: Date) => string) => {
    const revenue = new Map(keys.map((k) => [k, 0]));
    const editCount = new Map(keys.map((k) => [k, 0]));
    const minutes = new Map(keys.map((k) => [k, 0]));
    const orders = new Map(keys.map((k) => [k, new Set<string>()]));
    for (const a of accepts) {
      const k = keyOf(a.createdAt);
      if (revenue.has(k)) revenue.set(k, revenue.get(k)! + a.revenue);
    }
    for (const e of edits) {
      const k = keyOf(e.createdAt);
      if (!editCount.has(k)) continue;
      editCount.set(k, editCount.get(k)! + 1);
      minutes.set(k, minutes.get(k)! + minutesFor(e.action));
      orders.get(k)!.add(e.orderId);
    }
    return keys.map((k) => ({
      label: k,
      revenue: round(revenue.get(k)!),
      minutes: minutes.get(k)!,
      perEdit: orders.get(k)!.size
        ? round(revenue.get(k)! / orders.get(k)!.size)
        : 0,
      edits: editCount.get(k)!,
    }));
  };

  // Per day for the tabs' sparklines and the table; the chart is hour by hour
  // (hourly keys "2026-12-16T14") for ranges up to ~3 months.
  const series = seriesFor(range.labels, (d) => d.toISOString().slice(0, 10));
  const buckets = chartBuckets(range.labels);
  const chartSeries = buckets.hourly
    ? seriesFor(buckets.keys, buckets.of)
    : series;
  const totalRevenue = round(accepts.reduce((n, a) => n + a.revenue, 0));
  const editedOrders = new Set(edits.map((e) => e.orderId)).size;

  const steps = [
    {
      done: !!settings.thankYouSeenAt,
      title: "Add Order Editing to the Thank You page",
      href: "shopify://admin/settings/checkout",
    },
    {
      done: !!settings.orderStatusSeenAt,
      title: "Add Order Editing to the Order Status page",
      href: "shopify://admin/settings/checkout",
    },
    {
      done: offerCount > 0,
      title: "Create your first upsell strategy",
      href: "/app/strategies",
    },
    {
      done: viewCount > 0,
      title: "Turn on the post-purchase page",
      href: "shopify://admin/settings/checkout",
    },
    {
      done: editCount > 0,
      title: "Place a test order and confirm edits sync to your warehouse",
      href: `https://${host}`,
    },
  ];

  // Things the merchant should look at. "warning" = something is off, "info" = a tip.
  const alerts: {
    tone: "warning" | "info";
    title: string;
    text: string;
    href: string;
  }[] = [];
  if (offerCount > 0 && activeOffers === 0)
    alerts.push({
      tone: "warning",
      title: "No upsell is running",
      text: "All strategies are paused, so customers see no offers.",
      href: "/app/strategies",
    });
  if (settings.webshipperReleaseOnClose && settings.webshipperReleaseError)
    alerts.push({
      tone: "warning",
      title: "Webshipper release failed",
      text: "Some orders couldn't be updated and stay on hold in Webshipper.",
      href: "/app/integrations/webshipper",
    });
  if (!settings.editEnabled)
    alerts.push({
      tone: "warning",
      title: "Order editing is turned off",
      text: "Customers can't fix their own orders right now.",
      href: "/app/app-blocks",
    });
  if (!settings.thankYouSeenAt)
    alerts.push({
      tone: "info",
      title: "Thank you page block not seen yet",
      text: "Add the app block in the checkout editor.",
      href: "shopify://admin/settings/checkout",
    });
  if (!settings.orderStatusSeenAt)
    alerts.push({
      tone: "info",
      title: "Order status block not seen yet",
      text: "Add the app block to the order status page.",
      href: "shopify://admin/settings/checkout",
    });
  if (offerCount > 0 && viewCount === 0)
    alerts.push({
      tone: "info",
      title: "Upsells have no views yet",
      text: "Choose this app under Settings → Checkout → Post-purchase page.",
      href: "shopify://admin/settings/checkout",
    });

  return {
    range: {
      key: range.key,
      from: range.from,
      to: range.to,
      label: range.label,
      fromTime: range.fromTime,
      toTime: range.toTime,
    },
    currency: (shopData?.currencyCode as string) || "USD",
    trackingUrl: `https://${host}/apps/track`,
    totals: {
      revenue: totalRevenue,
      minutes: Math.round(edits.reduce((n, e) => n + minutesFor(e.action), 0)),
      perEdit: editedOrders ? round(totalRevenue / editedOrders) : 0,
      edits: edits.length,
      editedOrders,
    },
    series,
    chartSeries,
    steps,
    alerts,
    welcomeDismissed: settings.welcomeDismissed,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  await updateSettings(session.shop, {
    welcomeDismissed: fd.get("intent") === "dismiss",
  });
  return { ok: true };
};

/** Setup progress in the brand colour (Polaris has no progress bar component). */
function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max ? Math.round((value / max) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-label="Setup progress"
      style={{
        inlineSize: 120,
        blockSize: 6,
        borderRadius: 999,
        background: "#ebebeb",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          inlineSize: `${pct}%`,
          blockSize: "100%",
          borderRadius: 999,
          background: BRAND.indigo,
          transition: "inline-size 300ms",
        }}
      />
    </div>
  );
}

function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

type MetricKey = "revenue" | "minutes" | "perEdit" | "edits";

export default function Dashboard() {
  const {
    range,
    currency,
    trackingUrl,
    totals,
    series,
    chartSeries,
    steps,
    alerts,
    welcomeDismissed,
  } = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const fetcher = useFetcher<typeof action>();
  const [metric, setMetric] = useState<MetricKey>("revenue");
  const [showSteps, setShowSteps] = useState(true);
  const [showAlerts, setShowAlerts] = useState(false);
  const [showTable, setShowTable] = useState(false);

  const money = (n: number) => formatMoney(n, currency);
  const moneyAxis = (n: number) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);
  const count = (n: number) => n.toLocaleString();

  const metrics: {
    key: MetricKey;
    label: string;
    value: string;
    format: (n: number) => string;
    axis: (n: number) => string;
    note: string;
  }[] = [
    {
      key: "revenue",
      label: "Revenue",
      value: money(totals.revenue),
      format: money,
      axis: moneyAxis,
      note: "Upsell revenue from accepted offers.",
    },
    {
      key: "minutes",
      label: "Support Time Saved",
      value: formatDuration(totals.minutes),
      format: (n) => formatDuration(n),
      axis: (n) => formatDuration(n),
      note: `${totals.edits} self-serve edits; minutes per type are set under Settings → Analytics.`,
    },
    {
      key: "perEdit",
      label: "Revenue per Edit",
      value: money(totals.perEdit),
      format: money,
      axis: moneyAxis,
      note: `${money(totals.revenue)} ÷ ${totals.editedOrders} edited orders.`,
    },
    {
      key: "edits",
      label: "Order Edits",
      value: count(totals.edits),
      format: count,
      axis: count,
      note: "Address, contact, item and cancel edits by customers.",
    },
  ];
  const current = metrics.find((m) => m.key === metric)!;
  // Days for the table; the chart's points are hourly for ranges up to ~3 months.
  const points = series.map((s) => ({ label: s.label, value: s[metric] }));
  const chartPoints = chartSeries.map((s) => ({
    label: s.label,
    value: s[metric],
  }));
  const hasData = points.some((p) => p.value > 0);

  const dismissed = fetcher.formData
    ? fetcher.formData.get("intent") === "dismiss"
    : welcomeDismissed;
  const done = steps.filter((s) => s.done).length;
  const warnings = alerts.filter((a) => a.tone === "warning").length;
  const infos = alerts.length - warnings;
  const alertSummary = [
    warnings ? `${warnings} ${warnings === 1 ? "Warning" : "Warnings"}` : "",
    infos ? `${infos} Informative ${infos === 1 ? "Alert" : "Alerts"}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const external = (href: string) =>
    href.startsWith("/")
      ? {}
      : {
          target: href.startsWith("shopify:")
            ? ("_top" as const)
            : ("_blank" as const),
        };

  return (
    <s-page inlineSize="base">
      <s-stack gap="large">
        {/* Header: plain title + subtitle, date button on the right (as in the reference) */}
        <s-stack
          direction="inline"
          justifyContent="space-between"
          alignItems="center"
          gap="base"
        >
          <PageTitle
            title="Welcome to Amplio"
            subtitle="Earn revenue as customers edit their order self-service."
          />
          <s-stack direction="inline" gap="small" alignItems="center">
            {navigation.state === "loading" ? (
              <s-spinner size="base" accessibilityLabel="Loading" />
            ) : null}
            <DateRangePicker id="home-range" range={range} align="end" />
          </s-stack>
        </s-stack>

        {/* Awaiting action */}
        <s-stack gap="small">
          <s-stack
            direction="inline"
            justifyContent="space-between"
            alignItems="center"
          >
            <s-stack direction="inline" gap="small" alignItems="center">
              <s-icon type="archive" />
              <s-text>Awaiting Action</s-text>
            </s-stack>
            {alerts.length ? (
              <s-button
                variant="tertiary"
                onClick={() => setShowAlerts((v) => !v)}
              >
                {showAlerts ? "Hide alerts" : "All alerts"}
              </s-button>
            ) : null}
          </s-stack>
          <Card>
            {alerts.length ? (
              <s-stack gap="none">
                <s-clickable
                  padding="base"
                  onClick={() => setShowAlerts((v) => !v)}
                  accessibilityLabel={alertSummary}
                >
                  <s-stack
                    direction="inline"
                    justifyContent="space-between"
                    alignItems="center"
                  >
                    <s-stack direction="inline" gap="base" alignItems="center">
                      <IconTile
                        icon={warnings ? "alert-triangle" : "info"}
                        tone={warnings ? "warning" : "info"}
                      />
                      <s-text type="strong">{alertSummary}</s-text>
                    </s-stack>
                    <s-icon type={showAlerts ? "chevron-up" : "arrow-right"} />
                  </s-stack>
                </s-clickable>
                {showAlerts
                  ? alerts.map((a) => (
                      <s-stack key={a.title} gap="none">
                        <s-divider />
                        <s-clickable
                          href={a.href}
                          {...external(a.href)}
                          padding="base"
                          accessibilityLabel={a.title}
                        >
                          <s-grid
                            gridTemplateColumns="auto minmax(0, 1fr) auto"
                            gap="base"
                            alignItems="center"
                          >
                            <IconTile
                              icon={
                                a.tone === "warning" ? "alert-triangle" : "info"
                              }
                              tone={a.tone}
                            />
                            <s-stack gap="none">
                              <s-text type="strong">{a.title}</s-text>
                              <s-text color="subdued">{a.text}</s-text>
                            </s-stack>
                            <s-badge tone={a.tone}>
                              {a.tone === "warning" ? "Warning" : "Info"}
                            </s-badge>
                          </s-grid>
                        </s-clickable>
                      </s-stack>
                    ))
                  : null}
              </s-stack>
            ) : (
              <s-box padding="base">
                <s-stack direction="inline" gap="base" alignItems="center">
                  <IconTile icon="check-circle" tone="success" />
                  <s-stack gap="none">
                    <s-text type="strong">You&apos;re all caught up</s-text>
                    <s-text color="subdued">No orders need attention.</s-text>
                  </s-stack>
                </s-stack>
              </s-box>
            )}
          </Card>
        </s-stack>

        {/* KPI tabs + chart */}
        <Card>
          <s-query-container>
            <s-box padding="small">
              <s-grid
                gridTemplateColumns="@container (inline-size > 760px) 1fr 1fr 1fr 1fr, 1fr 1fr"
                gap="small"
              >
                {metrics.map((m) => (
                  <s-clickable
                    key={m.key}
                    padding="small base"
                    borderRadius="base"
                    background={metric === m.key ? "subdued" : undefined}
                    border={metric === m.key ? "base" : undefined}
                    accessibilityLabel={`${m.label}: ${m.value}. ${m.note}`}
                    onClick={() => setMetric(m.key)}
                  >
                    <s-stack gap="small-200">
                      {/* One line in every tab (label cut with … if needed), so all four line up. */}
                      <s-grid
                        gridTemplateColumns="minmax(0, 1fr) auto"
                        gap="small"
                        alignItems="center"
                      >
                        <span
                          title={m.label}
                          style={{
                            display: "block",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          <s-text type="strong">{m.label}</s-text>
                        </span>
                        <span style={{ whiteSpace: "nowrap" }}>
                          <s-text color="subdued">{range.label}</s-text>
                        </span>
                      </s-grid>
                      <s-grid
                        gridTemplateColumns="auto minmax(0, 1fr)"
                        gap="base"
                        alignItems="center"
                      >
                        <BigNumber>{m.value}</BigNumber>
                        <Sparkline data={series.map((s) => s[m.key])} />
                      </s-grid>
                    </s-stack>
                  </s-clickable>
                ))}
              </s-grid>
            </s-box>
          </s-query-container>
          <s-divider />
          <s-box padding="base">
            {hasData ? (
              <s-stack gap="small">
                <AreaChart
                  data={chartPoints}
                  format={current.format}
                  axisFormat={current.axis}
                  label={`${current.label}, ${inRange(range)}`}
                />
                <s-stack
                  direction="inline"
                  justifyContent="space-between"
                  alignItems="center"
                  gap="base"
                >
                  <s-text color="subdued">{current.note}</s-text>
                  <s-button
                    variant="tertiary"
                    onClick={() => setShowTable((v) => !v)}
                  >
                    {showTable ? "Hide table" : "Show as table"}
                  </s-button>
                </s-stack>
                {showTable ? (
                  <s-table variant="auto">
                    <s-table-header-row>
                      <s-table-header listSlot="primary">Day</s-table-header>
                      <s-table-header format="numeric" listSlot="secondary">
                        {current.label}
                      </s-table-header>
                    </s-table-header-row>
                    <s-table-body>
                      {points
                        .filter((p) => p.value > 0)
                        .reverse()
                        .map((p) => (
                          <s-table-row key={p.label}>
                            <s-table-cell>{shortDate(p.label)}</s-table-cell>
                            <s-table-cell>
                              {current.format(p.value)}
                            </s-table-cell>
                          </s-table-row>
                        ))}
                    </s-table-body>
                  </s-table>
                ) : null}
              </s-stack>
            ) : (
              <EmptyState
                icon="chart-line"
                heading={`No ${current.label.toLowerCase()} ${inRange(range)} yet`}
                text="The chart fills in as customers edit orders and accept upsells."
              />
            )}
          </s-box>
        </Card>

        {/* Welcome / setup guide */}
        {dismissed ? null : (
          <Card>
            <s-box padding="base">
              <s-stack gap="base">
                <s-stack
                  direction="inline"
                  justifyContent="space-between"
                  alignItems="start"
                  gap="base"
                >
                  <s-heading>
                    Eliminate support tickets and upsell product with the Amplio
                    app.
                  </s-heading>
                  <s-stack direction="inline" gap="none">
                    <s-button
                      variant="tertiary"
                      icon="menu-horizontal"
                      accessibilityLabel="More actions"
                      commandFor="guide-menu"
                    />
                    <s-menu
                      id="guide-menu"
                      accessibilityLabel="Setup guide actions"
                    >
                      <s-button onClick={() => setShowSteps((v) => !v)}>
                        {showSteps ? "Hide steps" : "Show steps"}
                      </s-button>
                      <s-button
                        onClick={() =>
                          fetcher.submit(
                            { intent: "dismiss" },
                            { method: "post" },
                          )
                        }
                      >
                        Dismiss guide
                      </s-button>
                    </s-menu>
                    <s-button
                      variant="tertiary"
                      icon="x"
                      accessibilityLabel="Dismiss guide"
                      onClick={() =>
                        fetcher.submit(
                          { intent: "dismiss" },
                          { method: "post" },
                        )
                      }
                    />
                  </s-stack>
                </s-stack>
                <s-paragraph>
                  Amplio lets your customers edit their orders after checkout -
                  update shipping addresses, change contact info, add products
                  via upsells, and apply discount codes. Every self-service edit
                  means fewer support tickets and more revenue for your store.
                </s-paragraph>

                <s-stack gap="small">
                  <s-text type="strong">Quick links</s-text>
                  <s-stack direction="inline" gap="small">
                    <s-button icon="settings" href="/app/settings">
                      Settings
                    </s-button>
                    <s-button icon="apps" href="/app/app-blocks">
                      Editing modules
                    </s-button>
                    <s-button href="/app/strategies">Create an upsell</s-button>
                  </s-stack>
                </s-stack>

                <s-stack
                  direction="inline"
                  justifyContent="space-between"
                  alignItems="center"
                  gap="base"
                >
                  <s-stack direction="inline" alignItems="center" gap="small">
                    <ProgressBar value={done} max={steps.length} />
                    <s-badge
                      tone={done === steps.length ? "success" : undefined}
                      icon={done === steps.length ? "check" : undefined}
                    >
                      {done} of {steps.length} completed
                    </s-badge>
                  </s-stack>
                  <s-button
                    variant="tertiary"
                    icon={showSteps ? "chevron-up" : "chevron-down"}
                    onClick={() => setShowSteps((v) => !v)}
                  >
                    {showSteps ? "Hide steps" : "Show steps"}
                  </s-button>
                </s-stack>

                {showSteps ? (
                  <s-stack gap="small-300">
                    {steps.map((s) => (
                      <s-clickable
                        key={s.title}
                        href={s.href}
                        {...external(s.href)}
                        padding="small"
                        borderRadius="base"
                        background="subdued"
                        accessibilityLabel={s.title}
                      >
                        <s-grid
                          gridTemplateColumns="auto minmax(0, 1fr) auto"
                          gap="base"
                          alignItems="center"
                        >
                          <s-icon
                            type={
                              s.done ? "check-circle-filled" : "circle-dashed"
                            }
                            tone={s.done ? "success" : "neutral"}
                          />
                          <s-text color={s.done ? "subdued" : undefined}>
                            {s.title}
                          </s-text>
                          {s.done ? (
                            <s-badge tone="success">Done</s-badge>
                          ) : (
                            <s-icon type="chevron-right" tone="neutral" />
                          )}
                        </s-grid>
                      </s-clickable>
                    ))}
                  </s-stack>
                ) : null}
              </s-stack>
            </s-box>
          </Card>
        )}

        {/* Tracking page */}
        <Card>
          <s-clickable href={trackingUrl} target="_blank" padding="base">
            <s-grid
              gridTemplateColumns="auto minmax(0, 1fr) auto"
              gap="base"
              alignItems="center"
            >
              <IconTile icon="delivery" tone="info" />
              <s-stack gap="none">
                <s-text type="strong">Status Page</s-text>
                <s-text color="subdued">
                  Your public order tracking page.
                </s-text>
              </s-stack>
              <s-icon type="arrow-right" />
            </s-grid>
          </s-clickable>
        </Card>

        {dismissed ? (
          <s-stack alignItems="center">
            <s-button
              variant="tertiary"
              onClick={() =>
                fetcher.submit({ intent: "show" }, { method: "post" })
              }
            >
              Show setup guide
            </s-button>
          </s-stack>
        ) : null}
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
