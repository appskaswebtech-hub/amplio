import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { parseSupportCosts, type EditTypeKey } from "../lib/support-costs";
import { formatMoney } from "../components/ui";
import { AreaChart, Sparkline, shortDate } from "../components/charts";

const RANGES = [7, 30, 90] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const asked = Number(new URL(request.url).searchParams.get("range"));
  const days = (RANGES as readonly number[]).includes(asked) ? asked : 30;
  const since = new Date(Date.now() - days * 86_400_000);

  const [settings, accepts, edits, activeOffers, offerCount, editCount, viewCount, shopRes] = await Promise.all([
    getSettings(shop),
    db.offerEvent.findMany({
      where: { shop, type: "ACCEPT", createdAt: { gte: since } },
      select: { revenue: true, createdAt: true },
    }),
    db.orderEditLog.findMany({
      where: { shop, createdAt: { gte: since } },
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

  // Per-day buckets (UTC), oldest first, zero-filled.
  const dayKeys: string[] = [];
  for (let i = days - 1; i >= 0; i--) dayKeys.push(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10));
  const revenue = new Map(dayKeys.map((k) => [k, 0]));
  const editsPerDay = new Map(dayKeys.map((k) => [k, 0]));
  // Minutes saved per edit type (Settings → Analytics); types switched off count 0.
  const costs = parseSupportCosts(settings.supportCosts, settings.supportCostPerEdit);
  const minutesFor = (action: string) => {
    const t = costs.types[action as EditTypeKey];
    return t?.on ? t.minutes : 0;
  };
  const minutesPerDay = new Map(dayKeys.map((k) => [k, 0]));
  const ordersPerDay = new Map(dayKeys.map((k) => [k, new Set<string>()]));
  for (const a of accepts) {
    const k = a.createdAt.toISOString().slice(0, 10);
    if (revenue.has(k)) revenue.set(k, revenue.get(k)! + a.revenue);
  }
  for (const e of edits) {
    const k = e.createdAt.toISOString().slice(0, 10);
    if (!editsPerDay.has(k)) continue;
    editsPerDay.set(k, editsPerDay.get(k)! + 1);
    minutesPerDay.set(k, minutesPerDay.get(k)! + minutesFor(e.action));
    ordersPerDay.get(k)!.add(e.orderId);
  }

  const round = (n: number) => Math.round(n * 100) / 100;
  const totalRevenue = round(accepts.reduce((n, a) => n + a.revenue, 0));
  const editedOrders = new Set(edits.map((e) => e.orderId)).size;
  const series = dayKeys.map((k) => ({
    label: k,
    revenue: round(revenue.get(k)!),
    minutes: minutesPerDay.get(k)!,
    perEdit: ordersPerDay.get(k)!.size ? round(revenue.get(k)! / ordersPerDay.get(k)!.size) : 0,
    edits: editsPerDay.get(k)!,
  }));

  const steps = [
    { done: !!settings.thankYouSeenAt, title: "Add Order Editing to the Thank You page", href: "shopify://admin/settings/checkout" },
    { done: !!settings.orderStatusSeenAt, title: "Add Order Editing to the Order Status page", href: "shopify://admin/settings/checkout" },
    { done: offerCount > 0, title: "Create your first upsell strategy", href: "/app/strategies" },
    { done: viewCount > 0, title: "Turn on the post-purchase page", href: "shopify://admin/settings/checkout" },
    { done: editCount > 0, title: "Place a test order and confirm edits sync to your warehouse", href: `https://${host}` },
  ];

  // Things the merchant should look at. "warning" = something is off, "info" = a tip.
  const alerts: { tone: "warning" | "info"; title: string; text: string; href: string }[] = [];
  if (offerCount > 0 && activeOffers === 0)
    alerts.push({ tone: "warning", title: "No upsell is running", text: "All strategies are paused, so customers see no offers.", href: "/app/strategies" });
  if (!settings.editEnabled)
    alerts.push({ tone: "warning", title: "Order editing is turned off", text: "Customers can't fix their own orders right now.", href: "/app/app-blocks" });
  if (!settings.thankYouSeenAt)
    alerts.push({ tone: "info", title: "Thank you page block not seen yet", text: "Add the app block in the checkout editor.", href: "shopify://admin/settings/checkout" });
  if (!settings.orderStatusSeenAt)
    alerts.push({ tone: "info", title: "Order status block not seen yet", text: "Add the app block to the order status page.", href: "shopify://admin/settings/checkout" });
  if (offerCount > 0 && viewCount === 0)
    alerts.push({ tone: "info", title: "Upsells have no views yet", text: "Choose this app under Settings → Checkout → Post-purchase page.", href: "shopify://admin/settings/checkout" });

  return {
    days,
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
    steps,
    alerts,
    welcomeDismissed: settings.welcomeDismissed,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  await updateSettings(session.shop, { welcomeDismissed: fd.get("intent") === "dismiss" });
  return { ok: true };
};

function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

type MetricKey = "revenue" | "minutes" | "perEdit" | "edits";

const STYLE = `
.pp-dash-h1 { margin:0; font-size:1.625rem; line-height:2rem; font-weight:650; letter-spacing:-0.01em; }
.pp-metrics { container-type:inline-size; }
.pp-metrics-grid { display:grid; grid-template-columns:repeat(2, 1fr); }
@container (inline-size > 760px) { .pp-metrics-grid { grid-template-columns:repeat(4, 1fr); } }
.pp-metric { all:unset; box-sizing:border-box; cursor:pointer; padding:14px 16px; display:flex; flex-direction:column; gap:6px;
  border-bottom:1px solid #ebebeb; border-right:1px solid #ebebeb; box-shadow: inset 0 0 0 0 #303030; color:#303030; }
.pp-metric:hover { background:#f7f7f7; }
.pp-metric:focus-visible { outline:2px solid #005bd3; outline-offset:-2px; }
.pp-metric[aria-selected="true"] { box-shadow: inset 3px 0 0 0 #303030; background:#fafafa; }
.pp-metric-top { display:flex; justify-content:space-between; gap:8px; font-size:13px; }
.pp-metric-label { border-bottom:1px dashed #b5b5b5; font-weight:500; }
.pp-metric-range { color:#8a8a8a; font-size:12px; white-space:nowrap; }
.pp-metric-row { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.pp-metric-value { font-size:20px; font-weight:650; font-variant-numeric:tabular-nums; white-space:nowrap; }
.pp-metric .pp-spark { color:#303030; flex:1 1 auto; max-width:120px; }
.pp-progress { width:200px; height:6px; border-radius:3px; background:#e3e3e3; overflow:hidden; }
.pp-progress > div { height:100%; background:#29845a; border-radius:3px; }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .pp-metric { color:#e3e3e3; border-color:#333; }
  :root:where(:not([data-theme="light"])) .pp-metric .pp-spark { color:#e3e3e3; }
}
`;

export default function Dashboard() {
  const { days, currency, trackingUrl, totals, series, steps, alerts, welcomeDismissed } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const fetcher = useFetcher<typeof action>();
  const [metric, setMetric] = useState<MetricKey>("revenue");
  const [showSteps, setShowSteps] = useState(true);
  const [showAlerts, setShowAlerts] = useState(false);

  const money = (n: number) => formatMoney(n, currency);
  const moneyAxis = (n: number) =>
    new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(n);
  const count = (n: number) => n.toLocaleString();

  const metrics: { key: MetricKey; label: string; value: string; format: (n: number) => string; axis: (n: number) => string; note: string }[] = [
    { key: "revenue", label: "Revenue", value: money(totals.revenue), format: money, axis: moneyAxis, note: "Upsell revenue from accepted offers." },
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
    { key: "edits", label: "Order Edits", value: count(totals.edits), format: count, axis: count, note: "Address, contact, item and cancel edits by customers." },
  ];
  const current = metrics.find((m) => m.key === metric)!;
  const points = series.map((s) => ({ label: s.label, value: s[metric] }));
  const hasData = points.some((p) => p.value > 0);

  const dismissed = fetcher.formData ? fetcher.formData.get("intent") === "dismiss" : welcomeDismissed;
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
    href.startsWith("/") ? {} : { target: href.startsWith("shopify:") ? ("_top" as const) : ("_blank" as const) };

  return (
    <s-page inlineSize="base">
      <style>{STYLE}</style>
      <s-stack gap="large">
        {/* Header */}
        <s-stack direction="inline" justifyContent="space-between" alignItems="start" gap="base">
          <s-stack gap="small-200">
            <h1 className="pp-dash-h1">Welcome to Amplio</h1>
            <s-text color="subdued">Earn revenue as customers edit their order self-service.</s-text>
          </s-stack>
          <s-stack direction="inline" gap="small" alignItems="center">
            {navigation.state === "loading" ? <s-spinner size="base" accessibilityLabel="Loading" /> : null}
            <s-button icon="calendar" commandFor="range-menu">
              Last {days} days
            </s-button>
            <s-menu id="range-menu" accessibilityLabel="Date range">
              {RANGES.map((r) => (
                <s-button key={r} onClick={() => navigate(`?range=${r}`, { replace: true })}>
                  Last {r} days
                </s-button>
              ))}
            </s-menu>
          </s-stack>
        </s-stack>

        {/* Awaiting action */}
        <s-stack gap="small">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center">
            <s-stack direction="inline" gap="small" alignItems="center">
              <s-icon type="archive" />
              <s-text>Awaiting Action</s-text>
            </s-stack>
            {alerts.length ? (
              <s-button variant="tertiary" onClick={() => setShowAlerts((v) => !v)}>
                {showAlerts ? "Hide alerts" : "All alerts"}
              </s-button>
            ) : null}
          </s-stack>
          <s-box background="base" border="base" borderRadius="large-100">
            {alerts.length ? (
              <s-stack gap="none">
                <s-clickable padding="base" onClick={() => setShowAlerts((v) => !v)} accessibilityLabel={alertSummary}>
                  <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                    <s-stack direction="inline" gap="small" alignItems="center">
                      <s-icon type={warnings ? "alert-triangle" : "info"} tone={warnings ? "warning" : "info"} />
                      <s-text>{alertSummary}</s-text>
                    </s-stack>
                    <s-icon type={showAlerts ? "chevron-up" : "arrow-right"} />
                  </s-stack>
                </s-clickable>
                {showAlerts
                  ? alerts.map((a) => (
                      <s-stack key={a.title} gap="none">
                        <s-divider />
                        <s-clickable href={a.href} {...external(a.href)} padding="base" accessibilityLabel={a.title}>
                          <s-stack direction="inline" gap="small" alignItems="start">
                            <s-badge tone={a.tone}>{a.tone === "warning" ? "Warning" : "Info"}</s-badge>
                            <s-stack gap="none">
                              <s-text type="strong">{a.title}</s-text>
                              <s-text color="subdued">{a.text}</s-text>
                            </s-stack>
                          </s-stack>
                        </s-clickable>
                      </s-stack>
                    ))
                  : null}
              </s-stack>
            ) : (
              <s-box padding="base">
                <s-stack direction="inline" gap="small" alignItems="center">
                  <s-icon type="check-circle" tone="success" />
                  <s-text>Nothing needs your attention</s-text>
                </s-stack>
              </s-box>
            )}
          </s-box>
        </s-stack>

        {/* KPI tabs + chart */}
        <s-box background="base" border="base" borderRadius="large-100" overflow="hidden">
          <div className="pp-metrics">
            <div className="pp-metrics-grid" role="tablist" aria-label="Metrics">
              {metrics.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  role="tab"
                  className="pp-metric"
                  aria-selected={metric === m.key}
                  title={m.note}
                  onClick={() => setMetric(m.key)}
                >
                  <span className="pp-metric-top">
                    <span className="pp-metric-label">{m.label}</span>
                    <span className="pp-metric-range">Last {days} days</span>
                  </span>
                  <span className="pp-metric-row">
                    <span className="pp-metric-value">{m.value}</span>
                    <Sparkline data={series.map((s) => s[m.key])} />
                  </span>
                </button>
              ))}
            </div>
          </div>
          <s-box padding="base">
            {hasData ? (
              <s-stack gap="small">
                <AreaChart data={points} format={current.format} axisFormat={current.axis} label={`${current.label}, last ${days} days`} />
                <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
                  <s-text color="subdued">{current.note}</s-text>
                  <details>
                    <summary style={{ cursor: "pointer" }}>
                      <s-text color="subdued">Show as table</s-text>
                    </summary>
                    <s-table variant="auto">
                      <s-table-header-row>
                        <s-table-header listSlot="primary">Day</s-table-header>
                        <s-table-header format="numeric" listSlot="secondary">{current.label}</s-table-header>
                      </s-table-header-row>
                      <s-table-body>
                        {points
                          .filter((p) => p.value > 0)
                          .reverse()
                          .map((p) => (
                            <s-table-row key={p.label}>
                              <s-table-cell>{shortDate(p.label)}</s-table-cell>
                              <s-table-cell>{current.format(p.value)}</s-table-cell>
                            </s-table-row>
                          ))}
                      </s-table-body>
                    </s-table>
                  </details>
                </s-stack>
              </s-stack>
            ) : (
              <s-box padding="large-300">
                <s-stack alignItems="center" gap="small-200">
                  <s-text>No {current.label.toLowerCase()} in the last {days} days yet.</s-text>
                  <s-text color="subdued">The chart fills in as customers edit orders and accept upsells.</s-text>
                </s-stack>
              </s-box>
            )}
          </s-box>
        </s-box>

        {/* Welcome / setup guide */}
        {dismissed ? null : (
          <s-section>
            <s-stack gap="base">
              <s-stack direction="inline" justifyContent="space-between" alignItems="start" gap="base">
                <h2 className="pp-dash-h1" style={{ fontSize: "1.375rem" }}>
                  Eliminate support tickets and upsell product with the Amplio app.
                </h2>
                <s-stack direction="inline" gap="none">
                  <s-button variant="tertiary" icon="menu-horizontal" accessibilityLabel="More actions" commandFor="guide-menu" />
                  <s-menu id="guide-menu" accessibilityLabel="Setup guide actions">
                    <s-button onClick={() => setShowSteps((v) => !v)}>{showSteps ? "Hide steps" : "Show steps"}</s-button>
                    <s-button onClick={() => fetcher.submit({ intent: "dismiss" }, { method: "post" })}>Dismiss guide</s-button>
                  </s-menu>
                  <s-button
                    variant="tertiary"
                    icon="x"
                    accessibilityLabel="Dismiss guide"
                    onClick={() => fetcher.submit({ intent: "dismiss" }, { method: "post" })}
                  />
                </s-stack>
              </s-stack>
              <s-paragraph>
                Amplio lets your customers edit their orders after checkout - update shipping addresses, change contact
                info, add products via upsells, and apply discount codes. Every self-service edit means fewer support
                tickets and more revenue for your store.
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

              <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
                <s-stack direction="inline" alignItems="center" gap="small">
                  <s-text color="subdued">
                    {done} of {steps.length} completed
                  </s-text>
                  <div
                    className="pp-progress"
                    role="progressbar"
                    aria-label="Setup progress"
                    aria-valuemin={0}
                    aria-valuemax={steps.length}
                    aria-valuenow={done}
                  >
                    <div style={{ width: `${(done / steps.length) * 100}%` }} />
                  </div>
                </s-stack>
                <s-button variant="tertiary" icon={showSteps ? "chevron-up" : "chevron-down"} onClick={() => setShowSteps((v) => !v)}>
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
                      <s-stack direction="inline" gap="base" alignItems="center">
                        <s-icon type={s.done ? "check-circle-filled" : "circle"} tone={s.done ? "success" : "neutral"} />
                        <s-text>{s.title}</s-text>
                      </s-stack>
                    </s-clickable>
                  ))}
                </s-stack>
              ) : null}
            </s-stack>
          </s-section>
        )}

        {/* Tracking page */}
        <s-clickable href={trackingUrl} target="_blank" padding="base" borderRadius="large-100" background="base" border="base">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center">
            <s-stack direction="inline" gap="small" alignItems="center">
              <s-icon type="check-circle" />
              <s-text>Status Page</s-text>
            </s-stack>
            <s-icon type="arrow-right" />
          </s-stack>
        </s-clickable>

        {dismissed ? (
          <s-stack alignItems="center">
            <s-button variant="tertiary" onClick={() => fetcher.submit({ intent: "show" }, { method: "post" })}>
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
