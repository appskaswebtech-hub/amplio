import { useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  useFetcher,
  useLoaderData,
  useNavigate,
  useNavigation,
} from "react-router";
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
  for (let i = days - 1; i >= 0; i--)
    dayKeys.push(
      new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10),
    );
  const revenue = new Map(dayKeys.map((k) => [k, 0]));
  const editsPerDay = new Map(dayKeys.map((k) => [k, 0]));
  // Minutes saved per edit type (Settings → Analytics); types switched off count 0.
  const costs = parseSupportCosts(
    settings.supportCosts,
    settings.supportCostPerEdit,
  );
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
    perEdit: ordersPerDay.get(k)!.size
      ? round(revenue.get(k)! / ordersPerDay.get(k)!.size)
      : 0,
    edits: editsPerDay.get(k)!,
  }));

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
  await updateSettings(session.shop, {
    welcomeDismissed: fd.get("intent") === "dismiss",
  });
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
body:has(.pp-dashboard) { margin:0; min-height:100vh; background:radial-gradient(ellipse at 80% 0%,#d8e5ff88,transparent 42%),linear-gradient(135deg,#fff,#f7f8ff 60%,#eef4ff); }
.pp-dashboard { box-sizing:border-box; isolation:isolate; position:relative; width:100%; max-width:1200px; margin:0 auto; padding:20px 24px 30px; color:#080a38; font:15px/1.4 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.pp-dashboard *, .pp-dashboard *::before, .pp-dashboard *::after { box-sizing:border-box; }
.pp-dashboard button,.pp-dashboard select { font-family:inherit; }
.pp-dashboard button { cursor:pointer; }
.pp-dashboard :is(button,a,select,summary):focus-visible { outline:3px solid #0751ff; outline-offset:3px; }
.pp-dashboard-layout { display:flex; flex-direction:column; gap:16px; }
.pp-header-wave { position:absolute; top:0; right:0; width:63%; height:125px; z-index:-1; pointer-events:none; }
.pp-header { display:flex; align-items:flex-start; justify-content:space-between; gap:18px; margin-bottom:20px; }
.pp-dash-h1 { position:relative; display:inline-block; margin:0; font-size:clamp(28px,3.18vw,40px); font-weight:800; line-height:1.12; letter-spacing:-1.7px; }
.pp-brand { color:#0751ff; }
.pp-title-rays { position:absolute; right:-34px; top:0; width:28px; height:42px; color:#0751ff; }
.pp-subtitle { position:relative;  margin:6px 0 0; color:#3c446f; font-size:19px; font-weight:600; letter-spacing:-.5px; }
.pp-subtitle::before,.pp-subtitle::after { content:""; position:absolute; border-top:2px solid #0751ff; border-radius:50%; }
.pp-subtitle::before { left:47%; bottom:-9px; width:135px; height:4px; transform:rotate(-1deg); }
.pp-subtitle::after { left:54%; bottom:-16px; width:76px; height:3px; }
.pp-header-actions { display:flex; align-items:center; gap:24px; padding-top:4px; flex-shrink:0; }
.pp-date { display:flex; align-items:center; gap:10px; min-height:54px; padding:10px 18px; border:1px solid #a6bfff; border-radius:21px; background:linear-gradient(#fff,#e9eeff); box-shadow:0 6px 8px #2364e32b,inset 0 1px 1px #fff; color:#0751ff; }
.pp-date select { border:0; background:transparent; color:#080a38; font-size:18px; font-weight:750; cursor:pointer; max-width:175px; }
.pp-bell { position:relative; width:65px; height:54px; display:grid; place-items:center; border:1px solid #d4e1ff; border-radius:20px; background:linear-gradient(#fff,#e8efff); color:#003edb; box-shadow:0 6px 9px #2364e32b; }
.pp-bell svg { width:30px; height:32px; }
.pp-bell-dot { position:absolute; top:-3px; right:9px; width:14px; height:14px; border:3px solid white; background:#ff2634; border-radius:50%; }
.pp-alert-heading { display:flex; align-items:center; justify-content:space-between; margin:0 0 4px; }
.pp-alert-heading h2 { margin:0; display:flex; align-items:center; gap:12px; font-size:19px; font-weight:800; letter-spacing:-.6px; }
.pp-alert-heading h2 s-icon { color:#0751ff; }
.pp-alert-toggle { display:flex; align-items:center; gap:10px; padding:0 8px; border:0; background:transparent; color:#0046e8; font-size:18px; font-weight:750; }
.pp-alert-panel { overflow:hidden; border:1px solid #9dbaff; border-radius:20px; background:linear-gradient(110deg,#e1eaff,#c8daff); }
.pp-alert-summary { width:100%; min-height:43px; display:flex; align-items:center; justify-content:space-between; padding:8px 24px; color:#0046e8; border:0; background:transparent; }
.pp-alert-summary>span { display:flex; align-items:center; gap:18px; color:#080a38; font-size:16px; font-weight:750; }
.pp-alert-summary>span>s-icon { color:#0751ff; }
.pp-metrics-grid { display:grid; grid-template-columns:1.08fr 1fr 1fr .96fr; gap:15px; }
.pp-metric { all:unset; box-sizing:border-box; position:relative; display:flex; flex-direction:column; gap:12px; min-width:0; min-height:116px; overflow:hidden; padding:15px 22px; border:1px solid #c1caff; border-radius:21px; color:#080a38; background:linear-gradient(125deg,#fff,#fafaff); box-shadow:0 6px 8px #2453d62b,inset 0 1px 1px #fff; cursor:pointer; transition:transform .15s; }
.pp-metric:hover { transform:translateY(-2px); }
.pp-metric[aria-selected="true"] { color:white; border-color:#0052f5; background:linear-gradient(170deg,#0786ff 0%,#0051f3 28%,#0032c5 80%,#0021ab); box-shadow:0 6px 9px #1754da3b,inset 0 2px 3px #62b7ff; }
.pp-metric-top { display:flex; align-items:flex-start; gap:18px; position:relative; z-index:1; }
.pp-metric-icon { flex:none; width:32px; height:36px; color:#0647eb; }
.pp-metric:nth-child(2) .pp-metric-icon { color:#5430ff; }
.pp-metric[aria-selected="true"] .pp-metric-icon { color:white; }
.pp-metric-label { display:block; font-size:15px; font-weight:800; line-height:1.12; letter-spacing:-.5px; }
.pp-metric-range { display:block; margin-top:4px; font-size:14px; color:#37446c; }
.pp-metric[aria-selected="true"] .pp-metric-range { color:#eaf1ff; }
.pp-metric-row { display:flex; align-items:flex-end; margin-top:auto; }
.pp-metric-value { position:relative; z-index:1; font-size:29px; font-weight:800; line-height:1.1; letter-spacing:-.8px; font-variant-numeric:tabular-nums; white-space:nowrap; }
.pp-metric .pp-spark { position:absolute; right:17px; bottom:14px; width:38%; max-width:110px; height:40px; color:#7653ff; }
.pp-metric[aria-selected="true"] .pp-spark { color:#fff; }
.pp-metric:nth-child(3) .pp-spark { color:#13c6e8; }
.pp-metric:nth-child(4) .pp-spark { color:#e34df4; }
.pp-chart-panel { position:relative; overflow:hidden; margin-top:17px; border:1px solid #c7d7ff; border-top:2px solid white; border-radius:23px; background:linear-gradient(115deg,#fff9,#f7f7ff); box-shadow:0 6px 10px #2453d629; }
.pp-chart-content { padding:18px; }
.pp-dashboard .pp-chart { --series-1:#0751ff; --fill:#75a1ff; --grid:#e6eafa; --axis-text:#455078; --tip-bg:#fff; --tip-text:#080a38; }
.pp-empty-chart { position:relative; isolation:isolate; min-height:134px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; padding:12px 20px 16px 36%; text-align:center; }
.pp-empty-chart::before,.pp-empty-chart::after { content:""; position:absolute; z-index:-1; border-radius:50%; pointer-events:none; }
.pp-empty-chart::before { left:-65px; bottom:-73px; width:490px; height:120px; transform:rotate(8deg); background:linear-gradient(150deg,#95c3ff,#dbe9ff); box-shadow:75px -10px 0 #c9ddff88; }
.pp-empty-chart::after { right:-55px; bottom:-62px; width:345px; height:123px; transform:rotate(-20deg); background:linear-gradient(140deg,#a7d4ff,#6bacff); box-shadow:-80px -12px 0 #c6dcff99; }
.pp-empty-art { position:absolute; left:0; top:21px; bottom:21px; width:35.5%; display:flex; justify-content:center; align-items:center; border-right:1px solid #ada8ff; }
.pp-empty-art img { width:245px; max-width:85%; height:122px; object-fit:contain; filter:drop-shadow(0 4px 4px #527ed51f); }
.pp-empty-bars { height:35px; display:flex; align-items:flex-end; gap:4px; margin-bottom:7px; }
.pp-empty-bars i { display:block; width:9px; height:10px; border-radius:3px 3px 2px 2px; background:linear-gradient(#0751ff,#003ace); }
.pp-empty-bars i:nth-child(2) { height:17px; }.pp-empty-bars i:nth-child(3) { height:25px; }.pp-empty-bars i:nth-child(4) { height:34px; }
.pp-empty-chart strong { font-size:20px; font-weight:800; letter-spacing:-.5px; }.pp-empty-chart p { margin:0; color:#3d4573; font-size:16px; font-weight:500; letter-spacing:-.4px; }
.pp-guide { padding:16px 24px 17px; border:1px solid #b8caff; border-bottom-color:#d1dfff; border-radius:24px; background:linear-gradient(115deg,#fff,#f9f9ff); box-shadow:0 6px 9px #2453d626; }
.pp-guide-layout { display:flex; flex-direction:column; gap:8px; }
.pp-guide-title { margin:0; font-size:22px; font-weight:800; line-height:1.2; letter-spacing:-.9px; }
.pp-guide-copy { position:relative; padding-right:230px; min-height:116px; }
.pp-guide-copy p { margin:0 0 20px; font-size:14px; font-weight:500; line-height:1.4; letter-spacing:-.3px; }
.pp-quick-label { display:block; margin-bottom:4px; font-size:17px; font-weight:800; letter-spacing:-.4px; }
.pp-quick-links { display:flex; flex-wrap:wrap; gap:13px; }
.pp-quick-links a { display:inline-flex; align-items:center; justify-content:center; gap:10px; min-height:42px; padding:7px 17px; border:1px solid #bccfff; border-radius:22px; background:linear-gradient(#fff,#f0f5ff); color:#080a38; box-shadow:0 5px 7px #2465df20,inset 0 1px 1px #fff; font-size:15px; font-weight:750; text-decoration:none; white-space:nowrap; }
.pp-quick-links s-icon { color:#0751ff; }
.pp-quick-links a:last-child { padding-left:20px; padding-right:22px; color:white; border-color:#0751ff; background:linear-gradient(#168cff,#064bfa 52%,#002ac4); box-shadow:0 6px 8px #2465df38,inset 0 1px 1px #6dbdff; }
.pp-quick-links a:last-child svg { stroke:currentColor; }
.pp-shop-art { position:absolute; right:33px; top:-2px; width:220px; height:137px; pointer-events:none; }
.pp-shop-art img { width:100%; height:100%; object-fit:contain; filter:drop-shadow(0 5px 5px #5080e52a); }
.pp-progress-row { display:flex; justify-content:space-between; align-items:center; gap:16px; margin:6px 0 1px; }
.pp-progress-summary { display:flex; align-items:center; gap:24px; font-size:16px; font-weight:750; letter-spacing:-.4px; }
.pp-progress { width:310px; max-width:28vw; height:9px; overflow:hidden; border-radius:8px; background:#bfd0ff; }
.pp-progress>div { height:100%; border-radius:8px; background:linear-gradient(90deg,#65b4ff,#3c9eff); }
.pp-steps-toggle { display:flex; align-items:center; gap:3px; padding:0; border:0; background:transparent; color:#080a38; font-size:14px; font-weight:750; }
.pp-steps { display:flex; flex-direction:column; gap:6px; margin-top:2px; }
.pp-step {
    display: flex;
    align-items: center;
    min-height: 30px;
    padding: 15px 20px;
    border-radius: 8px;
    background: linear-gradient(105deg,#f0f3ff,#dae5ff);
    color: #080a38;
    font-size: 18px;
    line-height: 1.3;
    font-weight: 550;
    letter-spacing: -.4px;
    text-decoration: none;
}
.pp-step s-icon { color:#243269; }.pp-step[data-done="true"] s-icon { color:#179d91; }.pp-step:hover { background:#d6e2ff; }
.pp-status { display:flex; align-items:center; justify-content:space-between; gap:16px; min-height:54px; padding:10px 25px; border:1px solid #acc5ff; border-top:2px solid white; border-radius:24px; background:linear-gradient(115deg,#fff,#edf2ff 65%,#fafcff); box-shadow:0 7px 10px #2465df2c,inset 0 0 0 1px white; color:#080a38; font-size:20px; font-weight:800; letter-spacing:-.4px; text-decoration:none; }
.pp-status>span { display:flex; align-items:center; gap:18px; }.pp-status s-icon { color:#0751ff; }
@media(max-width:1050px) { .pp-dashboard { padding-left:20px; padding-right:20px; }.pp-header-actions { gap:14px; }.pp-subtitle { font-size:17px; }.pp-date { padding:10px 12px; }.pp-date select { font-size:16px; }.pp-bell { width:54px; }.pp-metric { padding:14px 16px; }.pp-metric-top { gap:14px; }.pp-metric-label { font-size:14px; }.pp-metric-value { font-size:26px; }.pp-metric-icon { width:28px; height:32px; }.pp-guide-title { font-size:20px; }.pp-guide-copy { padding-right:200px; }.pp-shop-art { width:190px; right:5px; }.pp-empty-art img { width:210px; }.pp-empty-chart p { font-size:14px; } }
@media(max-width:760px) { .pp-dashboard { padding:18px 16px 26px; }.pp-header { flex-wrap:wrap; margin-bottom:12px; }.pp-header-actions { padding:0; }.pp-metrics-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }.pp-metric { min-height:116px; }.pp-subtitle::before,.pp-subtitle::after { display:none; }.pp-dash-h1 { letter-spacing:-1px; }.pp-empty-art { display:none; }.pp-empty-chart { padding:16px; min-height:140px; }.pp-guide { padding:16px; }.pp-guide-copy { padding-right:0; min-height:0; }.pp-shop-art { display:none; }.pp-guide-title { font-size:18px; }.pp-progress-summary { flex-wrap:wrap; gap:8px; font-size:14px; }.pp-progress { max-width:36vw; }.pp-step {
    display: flex;
    align-items: center;
    min-height: 30px;
    padding: 15px 20px;
    border-radius: 8px;
    background: linear-gradient(105deg,#f0f3ff,#dae5ff);
    color: #080a38;
    font-size: 18px;
    line-height: 1.3;
    font-weight: 550;
    letter-spacing: -.4px;
    text-decoration: none;
}.pp-steps { gap:8px; }.pp-progress-row { gap:8px; }.pp-steps-toggle { white-space:nowrap; font-size:13px; }.pp-alert-heading h2 { font-size:17px; }.pp-alert-toggle { font-size:16px; }.pp-quick-links { gap:10px; }.pp-header-wave { width:80%; height:100px; } }
@media(max-width:420px) { .pp-metric-top { gap:10px; }.pp-metric-label { font-size:13px; }.pp-metric-value { font-size:23px; }.pp-metric .pp-spark { width:32%; right:12px; }.pp-quick-links a { padding:7px 12px; font-size:14px; }.pp-title-rays { display:none; } }
@media(prefers-reduced-motion:reduce) { .pp-metric { transition:none; } }
`;

export default function Dashboard() {
  const {
    days,
    currency,
    trackingUrl,
    totals,
    series,
    steps,
    alerts,
    welcomeDismissed,
  } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const fetcher = useFetcher<typeof action>();
  const [metric, setMetric] = useState<MetricKey>("revenue");
  const [showSteps, setShowSteps] = useState(true);
  const [showAlerts, setShowAlerts] = useState(false);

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
  const points = series.map((s) => ({ label: s.label, value: s[metric] }));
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
    <main className="pp-dashboard">
      <style>{STYLE}</style>
      <svg
        className="pp-header-wave"
        viewBox="0 0 740 125"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M0 77C145 104 159-34 320-25H740V0H366C228-8 201 120 40 96Z"
          fill="#c6d9ff"
          opacity=".65"
        />
        <path
          d="M20 78C141 91 183-22 277-24H398C273-14 227 98 82 97Z"
          fill="#8db6ff"
          opacity=".7"
        />
      </svg>
      <div className="pp-dashboard-layout">
        {/* Header */}
        <header className="pp-header">
          <div>
            <h1 className="pp-dash-h1">
              Welcome to <span className="pp-brand">Amplio</span>
              <svg
                className="pp-title-rays"
                viewBox="0 0 28 42"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="m5 9 8-7M11 21l15-2M12 33l8 4" />
              </svg>
            </h1>
            <p className="pp-subtitle">
              Earn revenue as customers edit their order self-service.
            </p>
          </div>
          <div className="pp-header-actions">
            {navigation.state === "loading" ? (
              <s-spinner size="base" accessibilityLabel="Loading" />
            ) : null}
            <label className="pp-date">
              <s-icon type="calendar" />
              <select
                aria-label="Date range"
                value={days}
                onChange={(event) =>
                  navigate(`?range=${event.target.value}`, { replace: true })
                }
              >
                {RANGES.map((r) => (
                  <option key={r} value={r}>
                    Last {r} days
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="pp-bell"
              aria-label={showAlerts ? "Hide alerts" : "Show alerts"}
              aria-expanded={showAlerts}
              onClick={() => setShowAlerts((v) => !v)}
            >
              <svg
                viewBox="0 0 28 32"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 23h18l-2-4v-7a7 7 0 0 0-14 0v7ZM11 27c1 4 5 4 6 0M14 3V1" />
              </svg>
              {alerts.length ? <span className="pp-bell-dot" /> : null}
            </button>
          </div>
        </header>

        {/* Awaiting action */}
        <s-stack gap="small">
          <div className="pp-alert-heading">
            <h2>
              <s-icon type="archive" />
              Awaiting Action
            </h2>
            {alerts.length ? (
              <button
                type="button"
                className="pp-alert-toggle"
                aria-expanded={showAlerts}
                onClick={() => setShowAlerts((v) => !v)}
              >
                {showAlerts ? "Hide alerts" : "All alerts"}
                <s-icon type="arrow-right" />
              </button>
            ) : null}
          </div>
          <div className="pp-alert-panel">
            {alerts.length ? (
              <s-stack gap="none">
                <button
                  type="button"
                  className="pp-alert-summary"
                  onClick={() => setShowAlerts((v) => !v)}
                  aria-label={alertSummary}
                  aria-expanded={showAlerts}
                >
                  <span>
                    <s-icon
                      type={warnings ? "alert-triangle" : "info"}
                      tone={warnings ? "warning" : "info"}
                    />
                    {alertSummary}
                  </span>
                  <s-icon type={showAlerts ? "chevron-up" : "arrow-right"} />
                </button>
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
                          <s-stack
                            direction="inline"
                            gap="small"
                            alignItems="start"
                          >
                            <s-badge tone={a.tone}>
                              {a.tone === "warning" ? "Warning" : "Info"}
                            </s-badge>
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
          </div>
        </s-stack>

        {/* KPI tabs + chart */}
        <div>
          <div className="pp-metrics">
            <div
              className="pp-metrics-grid"
              role="tablist"
              aria-label="Metrics"
            >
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
                    <svg
                      className="pp-metric-icon"
                      viewBox="0 0 28 30"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      {m.key === "revenue" ? (
                        <>
                          <ellipse cx="11" cy="6" rx="8" ry="3" />
                          <path d="M3 6v14c0 4 16 4 16 0V6M3 12c0 4 16 4 16 0M3 17c0 4 16 4 16 0M20 15c7 0 7 4 0 5M20 20v6c4 0 6-1 6-3v-6" />
                        </>
                      ) : null}
                      {m.key === "minutes" ? (
                        <>
                          <circle cx="14" cy="15" r="12" />
                          <path d="M14 7v8l6 2" />
                        </>
                      ) : null}
                      {m.key === "perEdit" ? (
                        <path d="M3 18h5v10H3zM12 10h5v18h-5zM21 2h5v26h-5z" />
                      ) : null}
                      {m.key === "edits" ? (
                        <>
                          <path d="m4 20-2 8 8-2L26 10l-6-6ZM16 8l6 6M4 20l6 6" />
                        </>
                      ) : null}
                    </svg>
                    <span>
                      <span className="pp-metric-label">{m.label}</span>
                      <span className="pp-metric-range">Last {days} days</span>
                    </span>
                  </span>
                  <span className="pp-metric-row">
                    <span className="pp-metric-value">{m.value}</span>
                    {series.some((point) => point[m.key] > 0) ? (
                      <Sparkline data={series.map((point) => point[m.key])} />
                    ) : (
                      // Decorative flourish for empty cards; values and the main chart still use real data.
                      <svg
                        className="pp-spark"
                        viewBox="0 0 110 44"
                        fill="none"
                        aria-hidden="true"
                      >
                        <defs>
                          <linearGradient
                            id={`pp-card-fill-${m.key}`}
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop stopColor="currentColor" stopOpacity=".35" />
                            <stop
                              offset="1"
                              stopColor="currentColor"
                              stopOpacity="0"
                            />
                          </linearGradient>
                        </defs>
                        <path
                          d="M1 38C20 23 25 29 42 30C69 34 78 3 103 3H109V44H1Z"
                          fill={`url(#pp-card-fill-${m.key})`}
                        />
                        <path
                          d="M1 38C20 23 25 29 42 30C69 34 78 3 103 3"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                        />
                      </svg>
                    )}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className="pp-chart-panel">
            {hasData ? (
              <div className="pp-chart-content">
                <s-stack gap="small">
                  <AreaChart
                    data={points}
                    format={current.format}
                    axisFormat={current.axis}
                    label={`${current.label}, last ${days} days`}
                  />
                  <s-stack
                    direction="inline"
                    justifyContent="space-between"
                    alignItems="center"
                    gap="base"
                  >
                    <s-text color="subdued">{current.note}</s-text>
                    <details>
                      <summary style={{ cursor: "pointer" }}>
                        <s-text color="subdued">Show as table</s-text>
                      </summary>
                      <s-table variant="auto">
                        <s-table-header-row>
                          <s-table-header listSlot="primary">
                            Day
                          </s-table-header>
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
                                <s-table-cell>
                                  {shortDate(p.label)}
                                </s-table-cell>
                                <s-table-cell>
                                  {current.format(p.value)}
                                </s-table-cell>
                              </s-table-row>
                            ))}
                        </s-table-body>
                      </s-table>
                    </details>
                  </s-stack>
                </s-stack>
              </div>
            ) : (
              <div className="pp-empty-chart">
                <div className="pp-empty-art" aria-hidden="true">
                  <img
                    src="/images/dashboard-laptop.png"
                    alt=""
                    width="245"
                    height="137"
                  />
                </div>
                <div className="pp-empty-bars" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
                <strong>
                  No {current.label.toLowerCase()} in the last {days} days yet.
                </strong>
                <p>
                  The chart fills in as customers edit orders and accept
                  upsells.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Welcome / setup guide */}
        {dismissed ? null : (
          <section className="pp-guide">
            <div className="pp-guide-layout">
              <s-stack
                direction="inline"
                justifyContent="space-between"
                alignItems="start"
                gap="base"
              >
                <h2 className="pp-guide-title">
                  Eliminate support tickets and upsell product with the{" "}
                  <span className="pp-brand">Amplio</span> app.
                </h2>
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
                      fetcher.submit({ intent: "dismiss" }, { method: "post" })
                    }
                  />
                </s-stack>
              </s-stack>
              <div className="pp-guide-copy">
                <p>
                  Amplio lets your customers edit their orders after checkout -
                  update shipping addresses, change contact info, add products
                  via upsells, and apply discount codes. Every self-service edit
                  means fewer support tickets and more revenue for your store.
                </p>

                <strong className="pp-quick-label">Quick links</strong>
                <div className="pp-quick-links">
                  <a href="/app/settings">
                    <s-icon type="settings" />
                    Settings
                  </a>
                  <a href="/app/app-blocks">
                    <s-icon type="apps" />
                    Editing modules
                  </a>
                  <a href="/app/strategies">
                    <svg
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#0751ff"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="m12 2 10 5-10 5L2 7ZM2 12l10 5 10-5M2 17l10 5 10-5" />
                    </svg>
                    Create an upsell
                  </a>
                </div>
                <div className="pp-shop-art" aria-hidden="true">
                  <img
                    src="/images/dashboard-storefront.png"
                    alt=""
                    width="220"
                    height="137"
                  />
                </div>
              </div>

              <div className="pp-progress-row">
                <div className="pp-progress-summary">
                  <span>
                    {done} of {steps.length} completed
                  </span>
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
                </div>
                <button
                  type="button"
                  className="pp-steps-toggle"
                  aria-expanded={showSteps}
                  onClick={() => setShowSteps((v) => !v)}
                >
                  {showSteps ? "Hide steps" : "Show steps"}
                  <s-icon type={showSteps ? "chevron-up" : "chevron-down"} />
                </button>
              </div>

              {showSteps ? (
                <div className="pp-steps">
                  {steps.map((s) => (
                    <a
                      key={s.title}
                      className="pp-step"
                      data-done={s.done}
                      href={s.href}
                      {...external(s.href)}
                    >
                      <s-stack
                        direction="inline"
                        gap="base"
                        alignItems="center"
                      >
                        <s-icon
                          type={s.done ? "check-circle-filled" : "circle"}
                          tone={s.done ? "success" : "neutral"}
                        />
                        <span>{s.title}</span>
                      </s-stack>
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          </section>
        )}

        {/* Tracking page */}
        <a
          className="pp-status"
          href={trackingUrl}
          target="_blank"
          rel="noreferrer"
        >
          <span>
            <svg
              width="32"
              height="32"
              viewBox="0 0 32 32"
              fill="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient
                  id="pp-status-blue"
                  x1="16"
                  y1="1"
                  x2="16"
                  y2="31"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop stopColor="#64c4ff" />
                  <stop offset=".5" stopColor="#1976ff" />
                  <stop offset="1" stopColor="#0751ff" />
                </linearGradient>
              </defs>
              <circle
                cx="16"
                cy="16"
                r="14"
                fill="url(#pp-status-blue)"
                stroke="#0751ff"
                strokeWidth="2"
              />
              <path
                d="m9 16 5 5 9-10"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>Status Page</span>
          </span>
          <s-icon type="arrow-right" />
        </a>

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
      </div>
    </main>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
