import { useEffect, useMemo, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useNavigation, useSearchParams } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { emptyStats, offerStats } from "../models/offers.server";
import { endTestsFor, settleTests } from "../models/split-tests.server";
import { STATUSES, STATUS_LABEL, parsePlacements, typeLabel, type Status } from "../lib/strategies";
import { PageTitle, formatMoney, timeAgo } from "../components/ui";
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
    where: { shop, status: { in: ["ACTIVE", "SCHEDULED"] }, endsAt: { lte: new Date() } },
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
    db.offerEvent.count({ where: { shop, type: "VIEW", createdAt: { gte: since } } }),
    admin.graphql(`#graphql
      query StrategiesShop { shop { currencyCode } }`),
  ]);
  const currency = ((await shopRes.json()).data?.shop?.currencyCode as string) || "USD";

  const labels: string[] = [];
  for (let i = days - 1; i >= 0; i--) labels.push(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10));
  const perDay = new Map(labels.map((l) => [l, 0]));
  for (const a of accepts) {
    const k = a.createdAt.toISOString().slice(0, 10);
    if (perDay.has(k)) perDay.set(k, perDay.get(k)! + a.revenue);
  }

  const round = (n: number) => Math.round(n * 100) / 100;
  const revenue = round(accepts.reduce((n, a) => n + a.revenue, 0));
  const avgUpsell = accepts.length ? round(revenue / accepts.length) : 0;
  const withTotal = accepts.filter((a) => a.orderTotal > 0);
  const aov = withTotal.length ? withTotal.reduce((n, a) => n + a.orderTotal, 0) / withTotal.length : 0;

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
        status: (STATUSES as readonly string[]).includes(o.status) ? (o.status as Status) : "DRAFT",
        type: typeLabel(parsePlacements(o.placements)),
        market: o.market === "ALL" ? "All" : o.market.split(",").length > 2 ? `${o.market.split(",").slice(0, 2).join(", ")} +${o.market.split(",").length - 2}` : o.market.split(",").join(", "),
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
  if (!ids.length) return { ok: false, message: "Select at least one strategy" };

  if (intent === "delete") {
    await endTestsFor(shop, ids);
    const { count } = await db.offer.deleteMany({ where });
    return { ok: true, message: `${count} ${count === 1 ? "strategy" : "strategies"} deleted` };
  }
  if (intent === "status") {
    const status = String(fd.get("status")) as Status;
    if (!STATUSES.includes(status) || status === "SCHEDULED") return { ok: false, message: "Unknown status" };
    if (status === "ACTIVE") {
      // A strategy can only go live with a product and at least one placement.
      const incomplete = await db.offer.count({ where: { ...where, OR: [{ productId: "" }, { placements: "[]" }] } });
      if (incomplete) return { ok: false, message: "Add a product and a placement before activating" };
      const now = new Date();
      const ended = await db.offer.count({ where: { ...where, endsAt: { lte: now } } });
      if (ended) return { ok: false, message: "A selected strategy has already ended. Change its end time first" };
      // Keep go-live times: those wait as scheduled.
      await db.offer.updateMany({ where: { ...where, startsAt: { gt: now } }, data: { status: "SCHEDULED", active: false } });
      await db.offer.updateMany({
        where: { ...where, OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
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
type Row = ReturnType<typeof useLoaderData<typeof loader>>["strategies"][number];

const STYLE = `
.pp-kpis { container-type:inline-size; }
.pp-kpis-grid { display:grid; grid-template-columns:repeat(2, 1fr); }
@container (inline-size > 900px) { .pp-kpis-grid { grid-template-columns:repeat(5, 1fr); } }
@container (inline-size > 560px) and (inline-size <= 900px) { .pp-kpis-grid { grid-template-columns:repeat(3, 1fr); } }
.pp-kpi { padding:14px 18px; border-right:1px solid #ebebeb; border-bottom:1px solid #ebebeb; display:flex; flex-direction:column; gap:6px; }
.pp-kpi-top { display:flex; justify-content:space-between; gap:8px; font-size:13px; }
.pp-kpi-label { border-bottom:1px dashed #b5b5b5; }
.pp-kpi-range { color:#8a8a8a; font-size:11px; white-space:nowrap; }
.pp-kpi-value { font-size:22px; font-weight:650; font-variant-numeric:tabular-nums; }
.pp-tabs { display:flex; gap:4px; flex-wrap:wrap; }
.pp-tab { all:unset; cursor:pointer; padding:6px 10px; border-radius:8px; color:#616161; font-size:13px; }
.pp-tab:hover { background:#f1f1f1; }
.pp-tab[aria-selected="true"] { background:#ebebeb; color:#303030; font-weight:600; }
.pp-tab:focus-visible { outline:2px solid #005bd3; }
.pp-th { border-bottom:1px dashed #b5b5b5; padding-bottom:1px; }
.pp-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
.pp-dot { display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:8px; vertical-align:middle; }
`;

const DOT: Record<Status, string> = { ACTIVE: "#29845a", SCHEDULED: "#005bd3", DRAFT: "#8a8a8a", ARCHIVED: "#cccccc" };

export default function Strategies() {
  const { days, currency, processedAt, kpis, chart, strategies, splitTests } = useLoaderData<typeof loader>();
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
    const modal = document.getElementById("delete-modal") as unknown as { showOverlay?: () => void; hideOverlay?: () => void } | null;
    if (confirmDelete.length) modal?.showOverlay?.();
    else modal?.hideOverlay?.();
  }, [confirmDelete]);

  useEffect(() => {
    if (fetcher.data && "message" in fetcher.data && fetcher.data.message)
      shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  const money = (n: number) => formatMoney(n, currency);
  const moneyAxis = (n: number) =>
    new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(n);

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { ALL: strategies.length, ACTIVE: 0, DRAFT: 0, SCHEDULED: 0, ARCHIVED: 0 };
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

  const allChecked = rows.length > 0 && rows.every((r) => selected.includes(r.id));
  const setParam = (k: string, v: string | null) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };
  const bulk = (data: Record<string, string>) => {
    fetcher.submit({ ...data, ids: JSON.stringify(selected) }, { method: "post" });
    setSelected([]);
  };

  const kpiTiles = [
    { label: "Upsell Revenue", value: money(kpis.revenue) },
    { label: "Average Upsell Value", value: money(kpis.avgUpsell) },
    {
      label: "Upsell vs. AOV",
      value: kpis.upsellVsAov === null ? "—" : `${kpis.upsellVsAov >= 0 ? "+" : ""}${kpis.upsellVsAov.toFixed(1)}%`,
    },
    { label: "Conversion Rate", value: `${kpis.conversion.toFixed(1)}%` },
    { label: "Views", value: kpis.views.toLocaleString() },
  ];
  const totalShown = chart.postPurchase.reduce((n, v) => n + v, 0) + chart.checkout.reduce((n, v) => n + v, 0);

  return (
    <s-page heading="Upsell Strategies" inlineSize="large">
      <style>{STYLE}</style>
      <s-stack gap="base">
        {/* Header */}
        <s-stack direction="inline" justifyContent="space-between" alignItems="start" gap="base">
          <PageTitle
            title="Upsell Strategies"
            subtitle={`Last processed ${timeAgo(processedAt) === "just now" ? "Just now" : timeAgo(processedAt)}`}
          />
          <s-stack direction="inline" gap="small" alignItems="center">
            {navigation.state === "loading" ? <s-spinner size="base" accessibilityLabel="Loading" /> : null}
            <s-button icon="settings" href="/app/settings">
              Settings
            </s-button>
            <s-button icon="calendar" commandFor="strategies-range">
              Last {days} days
            </s-button>
            <s-menu id="strategies-range" accessibilityLabel="Date range">
              {RANGES.map((r) => (
                <s-button key={r} onClick={() => setParam("range", String(r))}>
                  Last {r} days
                </s-button>
              ))}
            </s-menu>
            <s-button onClick={() => navigate("/app/split-tests/new")}>Create split test</s-button>
            <s-button variant="primary" onClick={() => navigate("/app/strategies/templates")}>
              Create strategy
            </s-button>
          </s-stack>
        </s-stack>

        {/* KPIs + chart */}
        <s-box background="base" border="base" borderRadius="large-100" overflow="hidden">
          <div className="pp-kpis">
            <div className="pp-kpis-grid">
              {kpiTiles.map((k) => (
                <div className="pp-kpi" key={k.label}>
                  <div className="pp-kpi-top">
                    <span className="pp-kpi-label">{k.label}</span>
                    <span className="pp-kpi-range">Last {days} days</span>
                  </div>
                  <div className="pp-kpi-value">{k.value}</div>
                </div>
              ))}
            </div>
          </div>
          <s-box padding="base">
            <s-stack gap="small">
              <s-stack direction="inline" justifyContent="end">
                <s-text type="strong">{money(totalShown)}</s-text>
              </s-stack>
              <MultiAreaChart
                labels={chart.labels}
                series={[
                  { key: "checkout", label: "Checkout", values: chart.checkout },
                  { key: "post", label: "Post Purchase", values: chart.postPurchase },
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
                    <s-table-header format="currency" listSlot="secondary">Post Purchase</s-table-header>
                  </s-table-header-row>
                  <s-table-body>
                    {chart.labels
                      .map((l, i) => ({ l, c: chart.checkout[i], p: chart.postPurchase[i] }))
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
          </s-box>
        </s-box>

        {/* Split tests in progress */}
        {splitTests.length ? (
          <s-section heading="Split tests">
            <s-stack gap="small">
              {splitTests.map((t) => (
                <s-stack key={t.id} direction="inline" justifyContent="space-between" alignItems="center" gap="small">
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-link href={`/app/split-tests/${t.id}`}>{t.name}</s-link>
                    <s-badge tone={t.status === "RUNNING" ? "info" : "neutral"}>
                      {t.status === "RUNNING" ? "Running" : "Setting up"}
                    </s-badge>
                    <s-text color="subdued">{t.type === "HOLDOUT" ? "Holdout" : "A vs B"}</s-text>
                  </s-stack>
                  <s-button variant="tertiary" onClick={() => navigate(`/app/split-tests/${t.id}`)}>
                    {t.status === "RUNNING" ? "View results" : "Continue setup"}
                  </s-button>
                </s-stack>
              ))}
            </s-stack>
          </s-section>
        ) : null}

        {/* Strategy list */}
        <s-section padding="none">
          <s-box padding="small-100">
            <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small">
              <div className="pp-tabs" role="tablist" aria-label="Filter by status">
                {(["ALL", ...STATUSES] as Tab[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    className="pp-tab"
                    aria-selected={tab === t}
                    onClick={() => setParam("tab", t === "ALL" ? null : t.toLowerCase())}
                  >
                    {t === "ALL" ? "All" : STATUS_LABEL[t]} ({counts[t]})
                  </button>
                ))}
              </div>
              <s-stack direction="inline" gap="small" alignItems="center">
                {searching ? (
                  <s-search-field
                    label="Search strategies"
                    labelAccessibilityVisibility="exclusive"
                    placeholder="Search by name"
                    value={query}
                    onInput={(e) => setQuery((e.currentTarget as unknown as { value: string }).value)}
                  />
                ) : null}
                <s-button icon="search" accessibilityLabel="Search" onClick={() => setSearching((v) => !v)} />
                <s-button icon={sortAsc ? "arrow-up" : "arrow-down"} onClick={() => setParam("sort", sortAsc ? null : "asc")}>
                  Last Updated
                </s-button>
                <s-button icon="menu-horizontal" accessibilityLabel="Bulk actions" commandFor="bulk-menu" disabled={!selected.length} />
                <s-menu id="bulk-menu" accessibilityLabel="Bulk actions">
                  <s-button onClick={() => bulk({ intent: "status", status: "ACTIVE" })}>Activate</s-button>
                  <s-button onClick={() => bulk({ intent: "status", status: "DRAFT" })}>Move to draft</s-button>
                  <s-button onClick={() => bulk({ intent: "status", status: "ARCHIVED" })}>Archive</s-button>
                  <s-button tone="critical" onClick={() => setConfirmDelete(selected)}>
                    Delete
                  </s-button>
                </s-menu>
              </s-stack>
            </s-stack>
          </s-box>

          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header>
                <s-checkbox
                  accessibilityLabel="Select all"
                  checked={allChecked}
                  onChange={() => setSelected(allChecked ? [] : rows.map((r) => r.id))}
                />
              </s-table-header>
              <s-table-header listSlot="primary">Name</s-table-header>
              <s-table-header><span className="pp-th">Type</span></s-table-header>
              <s-table-header><span className="pp-th">Market</span></s-table-header>
              <s-table-header format="numeric"><span className="pp-th">Views</span></s-table-header>
              <s-table-header format="numeric"><span className="pp-th">Upsells</span></s-table-header>
              <s-table-header format="currency" listSlot="secondary"><span className="pp-th">Revenue</span></s-table-header>
              <s-table-header format="numeric"><span className="pp-th">CVR</span></s-table-header>
              <s-table-header format="currency"><span className="pp-th">RPV</span></s-table-header>
              <s-table-header listSlot="inline"><span className="pp-th">Last Updated</span></s-table-header>
              <s-table-header>
                <span className="pp-sr">Actions</span>
              </s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rows.map((r) => (
                <StrategyRow
                  key={r.id}
                  r={r}
                  money={money}
                  checked={selected.includes(r.id)}
                  onCheck={() => setSelected((s) => (s.includes(r.id) ? s.filter((x) => x !== r.id) : [...s, r.id]))}
                  onEdit={() => navigate(`/app/strategies/${r.id}`)}
                  onDelete={() => setConfirmDelete([r.id])}
                />
              ))}
            </s-table-body>
          </s-table>
          {rows.length === 0 ? (
            <s-box padding="large-200">
              <s-stack alignItems="center" gap="small">
                <s-text color="subdued">{query ? "No strategies match your search." : "No strategies here yet."}</s-text>
                {!query && tab === "ALL" ? (
                  <s-button variant="primary" onClick={() => navigate("/app/strategies/templates")}>
                    Create strategy
                  </s-button>
                ) : null}
              </s-stack>
            </s-box>
          ) : null}
        </s-section>
      </s-stack>

      <s-modal
        id="delete-modal"
        heading={confirmDelete.length > 1 ? `Delete ${confirmDelete.length} strategies?` : "Delete strategy?"}
        onHide={() => setConfirmDelete([])}
      >
        <s-text>This also deletes their views and revenue history. It can&apos;t be undone.</s-text>
        <s-button slot="secondary-actions" onClick={() => setConfirmDelete([])}>
          Cancel
        </s-button>
        <s-button
          slot="primary-action"
          variant="primary"
          tone="critical"
          onClick={() => {
            fetcher.submit({ intent: "delete", ids: JSON.stringify(confirmDelete) }, { method: "post" });
            setSelected((s) => s.filter((id) => !confirmDelete.includes(id)));
            setConfirmDelete([]);
          }}
        >
          Delete
        </s-button>
      </s-modal>
    </s-page>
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
  const dash = (v: number | null, f: (n: number) => string) => (v === null || v === 0 ? "-" : f(v));

  return (
    <s-table-row clickDelegate={`edit-${r.id}`}>
      <s-table-cell>
        <s-checkbox accessibilityLabel={`Select ${r.name}`} checked={checked} onChange={onCheck} />
      </s-table-cell>
      <s-table-cell>
        <span className="pp-dot" style={{ background: DOT[r.status] }} title={STATUS_LABEL[r.status]} aria-label={STATUS_LABEL[r.status]} />
        <s-text>{r.name}</s-text>
      </s-table-cell>
      <s-table-cell>
        <s-text color="subdued">{r.type}</s-text>
      </s-table-cell>
      <s-table-cell>
        <s-text color="subdued">{r.market}</s-text>
      </s-table-cell>
      <s-table-cell>{dash(r.views, (n) => n.toLocaleString())}</s-table-cell>
      <s-table-cell>{dash(r.upsells, (n) => n.toLocaleString())}</s-table-cell>
      <s-table-cell>{dash(r.revenue, money)}</s-table-cell>
      <s-table-cell>{r.cvr === null ? "-" : `${r.cvr.toFixed(1)}%`}</s-table-cell>
      <s-table-cell>{r.rpv === null ? "-" : money(r.rpv)}</s-table-cell>
      <s-table-cell>
        {recent ? timeAgo(r.updatedAt) : updated.toLocaleDateString(undefined, { month: "short", day: "numeric" })}
      </s-table-cell>
      <s-table-cell>
        <s-stack direction="inline" gap="small-200">
          <s-button icon="chart-vertical" accessibilityLabel={`Analytics for ${r.name}`} href={`/app/strategies/${r.id}/analytics`} />
          <s-button id={`edit-${r.id}`} icon="edit" accessibilityLabel={`Edit ${r.name}`} onClick={onEdit} />
          <s-button icon="delete" accessibilityLabel={`Delete ${r.name}`} onClick={onDelete} />
        </s-stack>
      </s-table-cell>
    </s-table-row>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
