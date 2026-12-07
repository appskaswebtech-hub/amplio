import { useEffect, useMemo, useState } from "react";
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
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { emptyStats, offerStats } from "../models/offers.server";
import { endTestsFor, settleTests } from "../models/split-tests.server";
import {
  STATUSES,
  STATUS_LABEL,
  parsePlacements,
  typeLabel,
  type Status,
} from "../lib/strategies";
import { formatMoney, timeAgo } from "../components/ui";
import { MultiAreaChart, shortDate } from "../components/charts";

const RANGES = [7, 30, 90] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const asked = Number(new URL(request.url).searchParams.get("range"));
  const days = (RANGES as readonly number[]).includes(asked) ? asked : 30;
  const since = new Date(Date.now() - days * 86_400_000);

  // Scheduled strategies whose start time has passed are live now.
  await db.offer.updateMany({
    where: { shop, status: "SCHEDULED", startsAt: { lte: new Date() } },
    data: { status: "ACTIVE", active: true },
  });
  // ...and live ones whose end time has passed are paused (back to draft).
  await db.offer.updateMany({
    where: {
      shop,
      status: { in: ["ACTIVE", "SCHEDULED"] },
      endsAt: { lte: new Date() },
    },
    data: { status: "DRAFT", active: false },
  });

  await settleTests(shop);
  const splitTests = await db.splitTest.findMany({
    where: { shop, status: { in: ["DRAFT", "RUNNING"] } },
    select: { id: true, name: true, status: true, type: true },
    orderBy: { createdAt: "desc" },
  });

  const [offers, stats, accepts, views, shopRes] = await Promise.all([
    db.offer.findMany({ where: { shop }, orderBy: { updatedAt: "desc" } }),
    offerStats(shop, since),
    db.offerEvent.findMany({
      where: { shop, type: "ACCEPT", createdAt: { gte: since } },
      select: { revenue: true, orderTotal: true, createdAt: true },
    }),
    db.offerEvent.count({
      where: { shop, type: "VIEW", createdAt: { gte: since } },
    }),
    admin.graphql(`#graphql
      query StrategiesShop { shop { currencyCode } }`),
  ]);
  const currency =
    ((await shopRes.json()).data?.shop?.currencyCode as string) || "USD";

  const labels: string[] = [];
  for (let i = days - 1; i >= 0; i--)
    labels.push(
      new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10),
    );
  const perDay = new Map(labels.map((l) => [l, 0]));
  for (const a of accepts) {
    const k = a.createdAt.toISOString().slice(0, 10);
    if (perDay.has(k)) perDay.set(k, perDay.get(k)! + a.revenue);
  }

  const round = (n: number) => Math.round(n * 100) / 100;
  const revenue = round(accepts.reduce((n, a) => n + a.revenue, 0));
  const avgUpsell = accepts.length ? round(revenue / accepts.length) : 0;
  const withTotal = accepts.filter((a) => a.orderTotal > 0);
  const aov = withTotal.length
    ? withTotal.reduce((n, a) => n + a.orderTotal, 0) / withTotal.length
    : 0;

  return {
    splitTests,
    days,
    currency,
    processedAt: new Date().toISOString(),
    kpis: {
      revenue,
      avgUpsell,
      upsellVsAov: aov ? (avgUpsell / aov) * 100 : null,
      conversion: views ? (accepts.length / views) * 100 : 0,
      views,
    },
    chart: {
      labels,
      // No checkout upsell exists yet, so checkout revenue is truly zero.
      checkout: labels.map(() => 0),
      postPurchase: labels.map((l) => round(perDay.get(l)!)),
    },
    strategies: offers.map((o) => {
      const s = stats[o.id] ?? emptyStats();
      return {
        id: o.id,
        name: o.title || "Untitled Strategy",
        status: (STATUSES as readonly string[]).includes(o.status)
          ? (o.status as Status)
          : "DRAFT",
        type: typeLabel(parsePlacements(o.placements)),
        market:
          o.market === "ALL"
            ? "All"
            : o.market.split(",").length > 2
              ? `${o.market.split(",").slice(0, 2).join(", ")} +${o.market.split(",").length - 2}`
              : o.market.split(",").join(", "),
        views: s.views,
        upsells: s.accepts,
        revenue: round(s.revenue),
        cvr: s.views ? (s.accepts / s.views) * 100 : null,
        rpv: s.views ? s.revenue / s.views : null,
        updatedAt: o.updatedAt.toISOString(),
        recent: Date.now() - o.updatedAt.getTime() < 7 * 86_400_000,
      };
    }),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const intent = String(fd.get("intent"));

  let ids: string[] = [];
  try {
    const raw = JSON.parse(String(fd.get("ids") || "[]"));
    ids = Array.isArray(raw) ? raw.map(String).slice(0, 500) : [];
  } catch {
    ids = [];
  }
  const where = { shop, id: { in: ids } };
  if (!ids.length)
    return { ok: false, message: "Select at least one strategy" };

  if (intent === "delete") {
    await endTestsFor(shop, ids);
    const { count } = await db.offer.deleteMany({ where });
    return {
      ok: true,
      message: `${count} ${count === 1 ? "strategy" : "strategies"} deleted`,
    };
  }
  if (intent === "status") {
    const status = String(fd.get("status")) as Status;
    if (!STATUSES.includes(status) || status === "SCHEDULED")
      return { ok: false, message: "Unknown status" };
    if (status === "ACTIVE") {
      // A strategy can only go live with a product and at least one placement.
      const incomplete = await db.offer.count({
        where: { ...where, OR: [{ productId: "" }, { placements: "[]" }] },
      });
      if (incomplete)
        return {
          ok: false,
          message: "Add a product and a placement before activating",
        };
      const now = new Date();
      const ended = await db.offer.count({
        where: { ...where, endsAt: { lte: now } },
      });
      if (ended)
        return {
          ok: false,
          message:
            "A selected strategy has already ended. Change its end time first",
        };
      // Keep go-live times: those wait as scheduled.
      await db.offer.updateMany({
        where: { ...where, startsAt: { gt: now } },
        data: { status: "SCHEDULED", active: false },
      });
      await db.offer.updateMany({
        where: {
          ...where,
          OR: [{ startsAt: null }, { startsAt: { lte: now } }],
        },
        data: { status: "ACTIVE", active: true },
      });
      return { ok: true, message: "Activated" };
    }
    await db.offer.updateMany({ where, data: { status, active: false } });
    return { ok: true, message: `Moved to ${STATUS_LABEL[status]}` };
  }
  return { ok: false, message: "Unknown action" };
};

type Tab = "ALL" | Status;
type Row = ReturnType<
  typeof useLoaderData<typeof loader>
>["strategies"][number];

function StrategyIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    chart: (
      <>
        <path d="M4 3v26h26M8 21l8-9 5 4 9-11M23 5h7v7" />
      </>
    ),
    revenue: (
      <>
        <ellipse cx="14" cy="7" rx="11" ry="4" />
        <path d="M3 7v18c0 5 22 5 22 0V7M3 14c0 5 22 5 22 0M3 21c0 5 22 5 22 0M25 18c5 0 7 1 7 4v7c-2 3-6 3-10 2M26 25c2 1 4 1 6 0" />
      </>
    ),
    average: (
      <>
        <path d="M18 3h12v12L13 32 1 20ZM25 8h.01" />
        <circle cx="25" cy="8" r="1" />
      </>
    ),
    rate: <path d="m19 1-14 19h11l-3 13 15-21H17Z" />,
    conversion: (
      <>
        <path d="m17 2 5 4 6 1 1 6 3 4-4 5-1 6-6 1-4 3-5-4-6-1-1-6-3-4 4-5 1-6 6-1Z" />
        <path d="m11 23 12-13" />
        <circle cx="12" cy="11" r="2" />
        <circle cx="23" cy="23" r="2" />
      </>
    ),
    views: (
      <>
        <path d="M1 17S7 7 17 7s16 10 16 10-6 10-16 10S1 17 1 17Z" />
        <circle cx="17" cy="17" r="5" />
      </>
    ),
    calendar: (
      <>
        <rect x="4" y="7" width="26" height="24" rx="3" />
        <path d="M10 3v9M24 3v9M4 15h26M10 21h3M20 21h3M10 26h3" />
      </>
    ),
    settings: (
      <>
        <path d="m17 2 4 4 6 1 1 6 4 4-4 4-1 6-6 1-4 4-4-4-6-1-1-6-4-4 4-4 1-6 6-1Z" />
        <circle cx="17" cy="17" r="6" />
      </>
    ),
    test: (
      <>
        <path d="M11 3h12M14 3v10L4 29c0 2 26 2 26 0L20 13V3M9 22h16M14 17h6" />
      </>
    ),
    create: (
      <>
        <circle cx="17" cy="17" r="13" />
        <path d="M17 8v18M8 17h18" />
      </>
    ),
    search: (
      <>
        <circle cx="14" cy="14" r="10" />
        <path d="m22 22 9 9" />
      </>
    ),
    sort: <path d="M11 3v25M6 8l5-5 5 5M23 31V6m-5 20 5 5 5-5" />,
    edit: (
      <>
        <path d="m5 22-2 9 9-3L30 10l-6-6ZM20 8l6 6" />
      </>
    ),
    delete: (
      <>
        <path d="M4 8h26M12 8V3h10v5M8 8l2 23h15l2-23M14 14v11M21 14v11" />
      </>
    ),
  };
  return (
    <svg
      className="pp-strategy-icon"
      viewBox="0 0 34 34"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

const STYLE = `
body:has(.pp-strategies-page) { margin:0; min-height:100vh; background:radial-gradient(ellipse at 62% -15%,#d0e0ff88,transparent 55%),linear-gradient(130deg,#f5f8ff,#f9fbff 55%,#edf4ff); }
.pp-strategies-page { box-sizing:border-box; position:relative; isolation:isolate; width:100%; max-width:1200px; margin:0 auto; padding:16px 18px 30px; color:#080b3c; font:15px/1.4 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.pp-strategies-page *,.pp-strategies-page *::before,.pp-strategies-page *::after { box-sizing:border-box; }
.pp-strategies-layout { display:flex; flex-direction:column; gap:20px; }
.pp-strategies-page :is(button,a,select,input,summary):focus-visible { outline:3px solid #0751ff; outline-offset:3px; }
.pp-strategy-icon { display:block; width:28px; height:28px; flex:none; }
.pp-strategies-header { display:flex; align-items:center; justify-content:space-between; gap:20px; }
.pp-strategies-title-group { display:flex; align-items:center; gap:17px; flex-shrink:0; }
.pp-strategies-logo { display:grid; place-items:center; width:66px; height:64px; border:1px solid #72aaff; border-radius:19px; color:white; background:linear-gradient(140deg,#439cff,#2d7fff); box-shadow:0 5px 8px #3375da2b,inset 0 1px 1px #74b4ff; }
.pp-strategies-logo .pp-strategy-icon { width:43px; height:43px; }
.pp-strategies-title-group h1 { position:relative; display:inline-block; margin:0; font-size:33px; font-weight:800; line-height:1.1; letter-spacing:-1.4px; }
.pp-strategies-title-group h1>span { color:#0751ff; }
.pp-strategies-title-group p { margin:7px 0 0; font-size:17px; font-weight:600; letter-spacing:-.3px; }
.pp-strategies-rays { position:absolute; right:-28px; top:-2px; width:24px; height:37px; color:#0751ff; }
.pp-strategies-header-actions { display:flex; align-items:center; justify-content:flex-end; flex-wrap:wrap; gap:10px; }
.pp-strategy-button { display:inline-flex; align-items:center; justify-content:center; flex:none; gap:8px; min-height:40px; padding:8px 13px; border:1px solid #b7caff; border-radius:15px; color:#0a1044; background:linear-gradient(#fff,#eaf1ff); box-shadow:0 4px 6px #1b5dd32b,inset 0 1px 1px #fff; font:700 13px/1.3 Inter,sans-serif; text-decoration:none; white-space:nowrap; cursor:pointer; }
.pp-strategy-button .pp-strategy-icon { width:20px; height:21px; color:#073cff; }
.pp-strategy-button:hover { background:linear-gradient(#fff,#dae7ff); }
.pp-strategy-primary { color:white; border-color:#0751ff; background:linear-gradient(#1282ff,#0751ff 55%,#0030c2); box-shadow:0 5px 7px #1b5dd33b,inset 0 1px 1px #69b8ff; }
.pp-strategy-primary .pp-strategy-icon { color:white; }.pp-strategy-primary:hover { background:linear-gradient(#0775ff,#0034cf); }
.pp-strategies-date { gap:6px; }
.pp-strategies-date select { border:0; background:transparent; color:inherit; font:inherit; max-width:130px; cursor:pointer; }
.pp-kpis-grid { display:grid; grid-template-columns:1.04fr 1fr 1fr 1fr 1fr; gap:13px; }
.pp-kpi { position:relative; overflow:hidden; min-width:0; min-height:112px; padding:15px 17px; border:1px solid #d7e1ff; border-top-color:#e9efff; border-radius:22px; background:linear-gradient(115deg,#fff,#f7f9ff); color:#080b3c; box-shadow:0 7px 10px #1b5dd324,inset 0 1px 1px #fff; }
.pp-kpi:first-child { color:white; border-color:#72aaff; background:linear-gradient(170deg,#128cff,#0055ff 48%,#0031bf); box-shadow:0 7px 10px #1b5dd338,inset 0 1px 1px #59b9ff; }
.pp-kpi-top { display:flex; align-items:flex-start; gap:13px; position:relative; z-index:1; }
.pp-kpi-top>.pp-strategy-icon { width:29px; height:31px; color:#0751ff; }
.pp-kpi:first-child .pp-kpi-top>.pp-strategy-icon { color:white; }.pp-kpi:nth-child(2) .pp-kpi-top>.pp-strategy-icon { color:#9b25ff; }.pp-kpi:nth-child(4) .pp-kpi-top>.pp-strategy-icon { color:#00b97b; }.pp-kpi:nth-child(5) .pp-kpi-top>.pp-strategy-icon { color:#ff8a32; }
.pp-kpi-label { display:block; font-size:13px; font-weight:750; letter-spacing:-.4px; line-height:1.18; }
.pp-kpi-range { display:block; margin-top:4px; font-size:12px; white-space:nowrap; color:#4b577f; }
.pp-kpi:first-child .pp-kpi-range { color:#e5edff; }
.pp-kpi-value { position:relative; z-index:1; margin-top:17px; font-size:26px; font-weight:800; letter-spacing:-.8px; line-height:1.1; font-variant-numeric:tabular-nums; white-space:nowrap; }
.pp-kpi-flourish { position:absolute; right:0; bottom:8px; width:48%; height:40px; color:#65a7ff; pointer-events:none; }
.pp-kpi:first-child .pp-kpi-flourish { color:#9dc7ff; }.pp-kpi:nth-child(2) .pp-kpi-flourish { color:#b847ff; }.pp-kpi:nth-child(4) .pp-kpi-flourish { color:#35d394; }.pp-kpi:nth-child(5) .pp-kpi-flourish { color:#ffa34d; }
.pp-strategy-chart-panel { position:relative; margin-top:19px; padding:15px 20px 13px; border:1px solid #d8e5ff; border-radius:24px; background:radial-gradient(ellipse at 50% 55%,#edf3ff66,transparent 65%),linear-gradient(120deg,#ffffffc9,#f4f8ffb8); box-shadow:0 6px 10px #1b5dd324,inset 0 1px 1px #fff; }
.pp-strategy-chart-total { display:flex; justify-content:flex-end; margin-bottom:2px; }
.pp-strategy-chart-total strong { padding:7px 18px; border:1px solid #c6d7ff; border-radius:14px; background:linear-gradient(#fff,#f1f6ff); box-shadow:0 3px 4px #1b5dd31c; font-size:13px; font-weight:750; }
.pp-strategies-page .pp-multi { --s1:#0751ff; --s2:#00bf8c; --grid:#dfE8fc; --axis-text:#11174d; --tip-bg:#fff; --tip-text:#080b3c; --surface:#fff; font-family:inherit; }
.pp-strategies-page .pp-legend { gap:22px; margin-top:10px; font-size:13px; }
.pp-strategies-page .pp-key { position:relative; width:21px; margin-right:4px; }
.pp-strategies-page .pp-key::after { content:""; position:absolute; width:7px; height:7px; left:7px; top:-2px; border-radius:50%; background:inherit; }
.pp-strategy-chart-panel details summary { width:fit-content; cursor:pointer; color:#080b3c; font-weight:650; font-size:14px; }
.pp-strategies-list { overflow:hidden; padding:13px 9px 10px; border:1px solid #e1eaff; border-radius:24px; background:linear-gradient(120deg,#ffffffc7,#f6f9ffb8); box-shadow:0 7px 12px #1b5dd326,inset 0 0 0 1px #fff; }
.pp-strategies-toolbar { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin:0 0 12px; }
.pp-tabs { display:flex; flex-wrap:wrap; gap:4px; }
.pp-tab { all:unset; box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center; min-height:33px; padding:6px 17px; border:1px solid #c4d5ff; border-radius:20px; background:linear-gradient(#fff,#f0f5ff); color:#111a50; box-shadow:0 3px 5px #1b5dd323; font-size:13px; font-weight:650; cursor:pointer; }
.pp-tab:hover { background:#e8f0ff; }.pp-tab[aria-selected="true"] { color:white; border-color:#0751ff; background:linear-gradient(#087cff,#0751ff 65%,#0030c4); box-shadow:0 4px 6px #1b5dd338; }
.pp-strategies-tools { display:flex; align-items:center; gap:10px; }
.pp-strategies-tools .pp-strategy-button { min-height:33px; padding:6px 13px; border-radius:12px; font-size:13px; }.pp-strategies-tools .pp-strategy-square { width:36px; padding:6px; }
.pp-strategies-search { width:180px; max-width:40vw; padding:7px 10px; border:1px solid #b7caff; border-radius:10px; color:#080b3c; background:#fff; font:inherit; font-size:13px; }
.pp-strategies-table-scroll { overflow-x:auto; }
.pp-strategies-table { width:100%; border-collapse:separate; border-spacing:0; font-size:13px; white-space:nowrap; }
.pp-strategies-table th { padding:9px 10px; background:linear-gradient(110deg,#dce8ff,#d4e2ff); font-size:13px; font-weight:750; text-align:left; }
.pp-strategies-table th:first-child { border-radius:12px 0 0 12px; width:32px; }.pp-strategies-table th:last-child { border-radius:0 12px 12px 0; }
.pp-strategies-table td { padding:12px 10px; border-bottom:1px solid #e2eafe; }
.pp-strategies-table tbody tr { cursor:pointer; }.pp-strategies-table tbody tr:hover { background:#eaf1ff; }
.pp-strategies-table :is(th,td):nth-child(n+5):nth-child(-n+9) { text-align:right; }
.pp-strategies-table input[type="checkbox"] { display:block; width:17px; height:17px; margin:0; accent-color:#0751ff; cursor:pointer; }
.pp-strategy-subdued { color:#4c587a; }
.pp-dot { display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:8px; vertical-align:middle; }
.pp-strategy-row-actions { display:flex; align-items:center; gap:4px; }
.pp-strategy-row-action { display:grid; place-items:center; width:27px; height:29px; padding:4px; border:1px solid #d9e4ff; border-radius:8px; color:#0751ff; background:#f7faff; cursor:pointer; }.pp-strategy-row-action .pp-strategy-icon { width:18px; height:18px; }
.pp-strategies-empty { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px; min-height:185px; padding:20px; text-align:center; }
.pp-strategies-empty-art { width:86px; height:65px; }.pp-strategies-empty p { margin:0; font-size:16px; font-weight:600; }.pp-strategies-empty .pp-strategy-button { min-width:160px; }
.pp-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
@media(max-width:1100px) { .pp-strategies-header { flex-wrap:wrap; }.pp-strategies-header-actions { justify-content:flex-start; }.pp-strategies-title-group h1 { font-size:33px; } }
@media(max-width:900px) { .pp-kpis-grid { grid-template-columns:repeat(3,minmax(0,1fr)); }.pp-kpi { min-height:112px; }.pp-strategies-tools { flex-wrap:wrap; }.pp-strategy-chart-panel { padding:14px; } }
@media(max-width:600px) { .pp-strategies-page { padding:16px 12px 24px; }.pp-strategies-layout { gap:16px; }.pp-strategies-title-group { gap:13px; }.pp-strategies-title-group h1 { font-size:26px; letter-spacing:-1px; }.pp-strategies-title-group p { font-size:15px; }.pp-strategies-logo { width:54px; height:54px; border-radius:15px; }.pp-strategies-logo .pp-strategy-icon { width:35px; height:35px; }.pp-strategies-header-actions { gap:8px; }.pp-strategy-button { font-size:12px; padding:8px 10px; }.pp-kpis-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }.pp-kpi { padding:14px; }.pp-kpi-top { gap:10px; }.pp-kpi-label { font-size:13px; }.pp-kpi-top>.pp-strategy-icon { width:25px; }.pp-kpi-value { font-size:24px; }.pp-strategy-chart-panel { padding:12px 6px; }.pp-strategies-list { padding:12px 8px; }.pp-tab { padding:6px 12px; font-size:12px; }.pp-strategies-rays { display:none; }.pp-strategies-table { min-width:930px; } }
`;

const DOT: Record<Status, string> = {
  ACTIVE: "#29845a",
  SCHEDULED: "#005bd3",
  DRAFT: "#8a8a8a",
  ARCHIVED: "#cccccc",
};

export default function Strategies() {
  const { days, currency, processedAt, kpis, chart, strategies, splitTests } =
    useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const tab = ((params.get("tab") || "ALL").toUpperCase() as Tab) || "ALL";
  const sortAsc = params.get("sort") === "asc";
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string[]>([]);

  // Open/close the delete confirmation when a delete is requested.
  useEffect(() => {
    const modal = document.getElementById("delete-modal") as unknown as {
      showOverlay?: () => void;
      hideOverlay?: () => void;
    } | null;
    if (confirmDelete.length) modal?.showOverlay?.();
    else modal?.hideOverlay?.();
  }, [confirmDelete]);

  useEffect(() => {
    if (fetcher.data && "message" in fetcher.data && fetcher.data.message)
      shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  const money = (n: number) => formatMoney(n, currency);
  const moneyAxis = (n: number) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);

  const counts = useMemo(() => {
    const c: Record<Tab, number> = {
      ALL: strategies.length,
      ACTIVE: 0,
      DRAFT: 0,
      SCHEDULED: 0,
      ARCHIVED: 0,
    };
    for (const s of strategies) c[s.status]++;
    return c;
  }, [strategies]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = strategies
      .filter((s) => tab === "ALL" || s.status === tab)
      .filter((s) => !q || s.name.toLowerCase().includes(q));
    return sortAsc ? [...list].reverse() : list;
  }, [strategies, tab, query, sortAsc]);

  const allChecked =
    rows.length > 0 && rows.every((r) => selected.includes(r.id));
  const setParam = (k: string, v: string | null) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };
  const bulk = (data: Record<string, string>) => {
    fetcher.submit(
      { ...data, ids: JSON.stringify(selected) },
      { method: "post" },
    );
    setSelected([]);
  };

  const kpiTiles = [
    { label: "Upsell Revenue", value: money(kpis.revenue) },
    { label: "Average Upsell Value", value: money(kpis.avgUpsell) },
    {
      label: "Upsell vs. AOV",
      value:
        kpis.upsellVsAov === null
          ? "—"
          : `${kpis.upsellVsAov >= 0 ? "+" : ""}${kpis.upsellVsAov.toFixed(1)}%`,
    },
    { label: "Conversion Rate", value: `${kpis.conversion.toFixed(1)}%` },
    { label: "Views", value: kpis.views.toLocaleString() },
  ];
  const totalShown =
    chart.postPurchase.reduce((n, v) => n + v, 0) +
    chart.checkout.reduce((n, v) => n + v, 0);

  return (
    <main className="pp-strategies-page">
      <style>{STYLE}</style>
      <div className="pp-strategies-layout">
        {/* Header */}
        <header className="pp-strategies-header">
          <div className="pp-strategies-title-group">
            <div className="pp-strategies-logo">
              <StrategyIcon name="chart" />
            </div>
            <div>
              <h1>
                Upsell <span>Strategies</span>
                <svg
                  className="pp-strategies-rays"
                  viewBox="0 0 26 40"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="m3 8 15-7M6 20h17M4 31l15 7" />
                </svg>
              </h1>
              <p>
                Last processed{" "}
                {timeAgo(processedAt) === "just now"
                  ? "Just now"
                  : timeAgo(processedAt)}
              </p>
            </div>
          </div>
          <div className="pp-strategies-header-actions">
            {navigation.state === "loading" ? (
              <s-spinner size="base" accessibilityLabel="Loading" />
            ) : null}
            <Link className="pp-strategy-button" to="/app/settings">
              <StrategyIcon name="settings" />
              Settings
            </Link>
            <label className="pp-strategy-button pp-strategies-date">
              <StrategyIcon name="calendar" />
              <select
                aria-label="Date range"
                value={days}
                onChange={(event) => setParam("range", event.target.value)}
              >
                {RANGES.map((range) => (
                  <option key={range} value={range}>
                    Last {range} days
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="pp-strategy-button"
              onClick={() => navigate("/app/split-tests/new")}
            >
              <StrategyIcon name="test" />
              Create split test
            </button>
            <button
              type="button"
              className="pp-strategy-button pp-strategy-primary"
              onClick={() => navigate("/app/strategies/templates")}
            >
              <StrategyIcon name="create" />
              Create strategy
            </button>
          </div>
        </header>

        {/* KPIs + chart */}
        <section className="pp-strategy-overview" aria-label="Strategy metrics">
          <div className="pp-kpis">
            <div className="pp-kpis-grid">
              {kpiTiles.map((k, index) => (
                <div className="pp-kpi" key={k.label}>
                  <div className="pp-kpi-top">
                    <StrategyIcon
                      name={
                        ["revenue", "average", "rate", "conversion", "views"][
                          index
                        ]
                      }
                    />
                    <div>
                      <span className="pp-kpi-label">{k.label}</span>
                      <span className="pp-kpi-range">Last {days} days</span>
                    </div>
                  </div>
                  <div className="pp-kpi-value">{k.value}</div>
                  <svg
                    className="pp-kpi-flourish"
                    viewBox="0 0 120 42"
                    fill="none"
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient
                        id={`pp-strategy-flourish-${index}`}
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop stopColor="currentColor" stopOpacity=".3" />
                        <stop
                          offset="1"
                          stopColor="currentColor"
                          stopOpacity="0"
                        />
                      </linearGradient>
                    </defs>
                    <path
                      d="M0 39C22 14 29 26 48 24S73 1 92 5 106 11 120 8V42H0Z"
                      fill={`url(#pp-strategy-flourish-${index})`}
                    />
                    <path
                      d="M0 39C22 14 29 26 48 24S73 1 92 5 106 11 120 8"
                      stroke="currentColor"
                      strokeWidth="2.5"
                    />
                  </svg>
                </div>
              ))}
            </div>
          </div>
          <div className="pp-strategy-chart-panel">
            <s-stack gap="small">
              <div className="pp-strategy-chart-total">
                <strong>{money(totalShown)}</strong>
              </div>
              <MultiAreaChart
                labels={chart.labels}
                series={[
                  {
                    key: "checkout",
                    label: "Checkout",
                    values: chart.checkout,
                  },
                  {
                    key: "post",
                    label: "Post Purchase",
                    values: chart.postPurchase,
                  },
                ]}
                format={money}
                axisFormat={moneyAxis}
                label={`Upsell revenue per day by placement, last ${days} days`}
              />
              <details>
                <summary style={{ cursor: "pointer" }}>
                  <s-text color="subdued">Show as table</s-text>
                </summary>
                <s-table variant="auto">
                  <s-table-header-row>
                    <s-table-header listSlot="primary">Day</s-table-header>
                    <s-table-header format="currency">Checkout</s-table-header>
                    <s-table-header format="currency" listSlot="secondary">
                      Post Purchase
                    </s-table-header>
                  </s-table-header-row>
                  <s-table-body>
                    {chart.labels
                      .map((l, i) => ({
                        l,
                        c: chart.checkout[i],
                        p: chart.postPurchase[i],
                      }))
                      .filter((r) => r.c || r.p)
                      .reverse()
                      .map((r) => (
                        <s-table-row key={r.l}>
                          <s-table-cell>{shortDate(r.l)}</s-table-cell>
                          <s-table-cell>{money(r.c)}</s-table-cell>
                          <s-table-cell>{money(r.p)}</s-table-cell>
                        </s-table-row>
                      ))}
                  </s-table-body>
                </s-table>
              </details>
            </s-stack>
          </div>
        </section>

        {/* Split tests in progress */}
        {splitTests.length ? (
          <s-section heading="Split tests">
            <s-stack gap="small">
              {splitTests.map((t) => (
                <s-stack
                  key={t.id}
                  direction="inline"
                  justifyContent="space-between"
                  alignItems="center"
                  gap="small"
                >
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-link href={`/app/split-tests/${t.id}`}>{t.name}</s-link>
                    <s-badge tone={t.status === "RUNNING" ? "info" : "neutral"}>
                      {t.status === "RUNNING" ? "Running" : "Setting up"}
                    </s-badge>
                    <s-text color="subdued">
                      {t.type === "HOLDOUT" ? "Holdout" : "A vs B"}
                    </s-text>
                  </s-stack>
                  <s-button
                    variant="tertiary"
                    onClick={() => navigate(`/app/split-tests/${t.id}`)}
                  >
                    {t.status === "RUNNING" ? "View results" : "Continue setup"}
                  </s-button>
                </s-stack>
              ))}
            </s-stack>
          </s-section>
        ) : null}

        {/* Strategy list */}
        <section className="pp-strategies-list" aria-label="Strategies">
          <div className="pp-strategies-toolbar">
            <div
              className="pp-tabs"
              role="tablist"
              aria-label="Filter by status"
            >
              {(["ALL", ...STATUSES] as Tab[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  className="pp-tab"
                  aria-selected={tab === t}
                  onClick={() =>
                    setParam("tab", t === "ALL" ? null : t.toLowerCase())
                  }
                >
                  {t === "ALL" ? "All" : STATUS_LABEL[t]} ({counts[t]})
                </button>
              ))}
            </div>
            <div className="pp-strategies-tools">
              {searching ? (
                <input
                  type="search"
                  className="pp-strategies-search"
                  aria-label="Search strategies"
                  placeholder="Search by name"
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                />
              ) : null}
              <button
                type="button"
                className="pp-strategy-button pp-strategy-square"
                aria-label="Search"
                aria-expanded={searching}
                onClick={() => setSearching((v) => !v)}
              >
                <StrategyIcon name="search" />
              </button>
              <button
                type="button"
                className="pp-strategy-button"
                onClick={() => setParam("sort", sortAsc ? null : "asc")}
              >
                <StrategyIcon name="sort" />
                Last Updated
              </button>
              <s-button
                icon="menu-horizontal"
                accessibilityLabel="Bulk actions"
                commandFor="bulk-menu"
                disabled={!selected.length}
              />
              <s-menu id="bulk-menu" accessibilityLabel="Bulk actions">
                <s-button
                  onClick={() => bulk({ intent: "status", status: "ACTIVE" })}
                >
                  Activate
                </s-button>
                <s-button
                  onClick={() => bulk({ intent: "status", status: "DRAFT" })}
                >
                  Move to draft
                </s-button>
                <s-button
                  onClick={() => bulk({ intent: "status", status: "ARCHIVED" })}
                >
                  Archive
                </s-button>
                <s-button
                  tone="critical"
                  onClick={() => setConfirmDelete(selected)}
                >
                  Delete
                </s-button>
              </s-menu>
            </div>
          </div>

          <div className="pp-strategies-table-scroll">
            <table className="pp-strategies-table">
              <thead>
                <tr>
                  <th scope="col">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allChecked}
                      onChange={() =>
                        setSelected(allChecked ? [] : rows.map((r) => r.id))
                      }
                    />
                  </th>
                  <th scope="col">Name</th>
                  <th scope="col">
                    <span className="pp-th">Type</span>
                  </th>
                  <th scope="col">
                    <span className="pp-th">Market</span>
                  </th>
                  <th scope="col">
                    <span className="pp-th">Views</span>
                  </th>
                  <th scope="col">
                    <span className="pp-th">Upsells</span>
                  </th>
                  <th scope="col">
                    <span className="pp-th">Revenue</span>
                  </th>
                  <th scope="col">
                    <span className="pp-th">CVR</span>
                  </th>
                  <th scope="col">
                    <span className="pp-th">RPV</span>
                  </th>
                  <th scope="col">
                    <span className="pp-th">Last Updated</span>
                  </th>
                  <th scope="col">
                    <span className="pp-sr">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <StrategyRow
                    key={r.id}
                    r={r}
                    money={money}
                    checked={selected.includes(r.id)}
                    onCheck={() =>
                      setSelected((s) =>
                        s.includes(r.id)
                          ? s.filter((x) => x !== r.id)
                          : [...s, r.id],
                      )
                    }
                    onEdit={() => navigate(`/app/strategies/${r.id}`)}
                    onDelete={() => setConfirmDelete([r.id])}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 0 ? (
            <div className="pp-strategies-empty">
              <svg
                className="pp-strategies-empty-art"
                viewBox="0 0 110 80"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="m30 35 25-10 25 10v29L55 74 30 64Z"
                  fill="#c8ddff"
                  stroke="#7296ff"
                  strokeWidth="1.5"
                />
                <path
                  d="M55 46v28M30 35l25 11 25-11"
                  stroke="#7296ff"
                  strokeWidth="1.5"
                />
                <path
                  d="m30 35-13-9 27-11 11 10ZM80 35l13-9-27-11-11 10Z"
                  fill="#a6c7ff"
                  stroke="#507dff"
                  strokeWidth="1.5"
                />
                <path
                  d="m30 35-13 9 27 10 11-8ZM80 35l13 9-27 10-11-8Z"
                  fill="#dceaff"
                  stroke="#7296ff"
                  strokeWidth="1.5"
                />
                <path
                  d="m27 13-5-6M51 9V2M80 13l5-6M93 20l8-2"
                  stroke="#527aff"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              </svg>
              <p>
                {query
                  ? "No strategies match your search."
                  : "No strategies here yet."}
              </p>
              {!query && tab === "ALL" ? (
                <button
                  type="button"
                  className="pp-strategy-button pp-strategy-primary"
                  onClick={() => navigate("/app/strategies/templates")}
                >
                  Create strategy
                </button>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      <s-modal
        id="delete-modal"
        heading={
          confirmDelete.length > 1
            ? `Delete ${confirmDelete.length} strategies?`
            : "Delete strategy?"
        }
        onHide={() => setConfirmDelete([])}
      >
        <s-text>
          This also deletes their views and revenue history. It can&apos;t be
          undone.
        </s-text>
        <s-button slot="secondary-actions" onClick={() => setConfirmDelete([])}>
          Cancel
        </s-button>
        <s-button
          slot="primary-action"
          variant="primary"
          tone="critical"
          onClick={() => {
            fetcher.submit(
              { intent: "delete", ids: JSON.stringify(confirmDelete) },
              { method: "post" },
            );
            setSelected((s) => s.filter((id) => !confirmDelete.includes(id)));
            setConfirmDelete([]);
          }}
        >
          Delete
        </s-button>
      </s-modal>
    </main>
  );
}

function StrategyRow({
  r,
  money,
  checked,
  onCheck,
  onEdit,
  onDelete,
}: {
  r: Row;
  money: (n: number) => string;
  checked: boolean;
  onCheck: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const updated = new Date(r.updatedAt);
  const recent = r.recent;
  const dash = (v: number | null, f: (n: number) => string) =>
    v === null || v === 0 ? "-" : f(v);

  return (
    <tr
      onClick={(event) => {
        if (!(event.target as Element).closest("button, a, input, label"))
          onEdit();
      }}
    >
      <td>
        <input
          type="checkbox"
          aria-label={`Select ${r.name}`}
          checked={checked}
          onChange={onCheck}
        />
      </td>
      <td>
        <span
          className="pp-dot"
          style={{ background: DOT[r.status] }}
          title={STATUS_LABEL[r.status]}
          aria-label={STATUS_LABEL[r.status]}
        />
        <span>{r.name}</span>
      </td>
      <td>
        <span className="pp-strategy-subdued">{r.type}</span>
      </td>
      <td>
        <span className="pp-strategy-subdued">{r.market}</span>
      </td>
      <td>{dash(r.views, (n) => n.toLocaleString())}</td>
      <td>{dash(r.upsells, (n) => n.toLocaleString())}</td>
      <td>{dash(r.revenue, money)}</td>
      <td>{r.cvr === null ? "-" : `${r.cvr.toFixed(1)}%`}</td>
      <td>{r.rpv === null ? "-" : money(r.rpv)}</td>
      <td>
        {recent
          ? timeAgo(r.updatedAt)
          : updated.toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })}
      </td>
      <td>
        <div className="pp-strategy-row-actions">
          <Link
            className="pp-strategy-row-action"
            aria-label={`Analytics for ${r.name}`}
            to={`/app/strategies/${r.id}/analytics`}
          >
            <StrategyIcon name="chart" />
          </Link>
          <button
            type="button"
            className="pp-strategy-row-action"
            id={`edit-${r.id}`}
            aria-label={`Edit ${r.name}`}
            onClick={onEdit}
          >
            <StrategyIcon name="edit" />
          </button>
          <button
            type="button"
            className="pp-strategy-row-action"
            aria-label={`Delete ${r.name}`}
            onClick={onDelete}
          >
            <StrategyIcon name="delete" />
          </button>
        </div>
      </td>
    </tr>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
