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
import { Card, KpiCard, StatusBadge, formatMoney } from "../components/ui";
import { MultiAreaChart, shortDate } from "../components/charts";
import { DateRangePicker } from "../components/date-range-picker";
import { inRange, resolveRange } from "../lib/date-range";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const range = resolveRange(new URL(request.url).searchParams);
  const { since, until, days } = range;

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

  const [offers, stats, accepts, viewRows, shopRes] = await Promise.all([
    db.offer.findMany({ where: { shop }, orderBy: { updatedAt: "desc" } }),
    offerStats(shop, since, until),
    db.offerEvent.findMany({
      where: { shop, type: "ACCEPT", createdAt: { gte: since, lt: until } },
      select: { revenue: true, orderTotal: true, createdAt: true },
    }),
    db.offerEvent.findMany({
      where: { shop, type: "VIEW", createdAt: { gte: since, lt: until } },
      select: { createdAt: true },
    }),
    admin.graphql(`#graphql
      query StrategiesShop { shop { currencyCode } }`),
  ]);
  const currency = ((await shopRes.json()).data?.shop?.currencyCode as string) || "USD";

  const labels = range.labels;
  const perDay = new Map(labels.map((l) => [l, 0]));
  const acceptsPerDay = new Map(labels.map((l) => [l, 0]));
  const orderSumPerDay = new Map(labels.map((l) => [l, 0]));
  const viewsPerDay = new Map(labels.map((l) => [l, 0]));
  for (const a of accepts) {
    const k = a.createdAt.toISOString().slice(0, 10);
    if (!perDay.has(k)) continue;
    perDay.set(k, perDay.get(k)! + a.revenue);
    acceptsPerDay.set(k, acceptsPerDay.get(k)! + 1);
    orderSumPerDay.set(k, orderSumPerDay.get(k)! + a.orderTotal);
  }
  for (const v of viewRows) {
    const k = v.createdAt.toISOString().slice(0, 10);
    if (viewsPerDay.has(k)) viewsPerDay.set(k, viewsPerDay.get(k)! + 1);
  }
  const views = viewRows.length;

  const round = (n: number) => Math.round(n * 100) / 100;
  const revenue = round(accepts.reduce((n, a) => n + a.revenue, 0));
  const avgUpsell = accepts.length ? round(revenue / accepts.length) : 0;
  const withTotal = accepts.filter((a) => a.orderTotal > 0);
  const aov = withTotal.length ? withTotal.reduce((n, a) => n + a.orderTotal, 0) / withTotal.length : 0;

  return {
    splitTests,
    days,
    currency,
    range: { key: range.key, from: range.from, to: range.to, label: range.label },
    kpis: {
      revenue,
      avgUpsell,
      upsellVsAov: aov ? (avgUpsell / aov) * 100 : null,
      conversion: views ? (accepts.length / views) * 100 : 0,
      views,
    },
    sparks: {
      revenue: labels.map((l) => round(perDay.get(l)!)),
      avgUpsell: labels.map((l) => (acceptsPerDay.get(l)! ? round(perDay.get(l)! / acceptsPerDay.get(l)!) : 0)),
      upsellVsAov: labels.map((l) => (orderSumPerDay.get(l)! ? (perDay.get(l)! / orderSumPerDay.get(l)!) * 100 : 0)),
      conversion: labels.map((l) => (viewsPerDay.get(l)! ? (acceptsPerDay.get(l)! / viewsPerDay.get(l)!) * 100 : 0)),
      views: labels.map((l) => viewsPerDay.get(l)!),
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
        page: typeLabel(parsePlacements(o.placements)),
        type: o.productSelection === "GRID" ? "Product grid" : "Single product",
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
  if (!ids.length) return { ok: false, message: "Select at least one strategy" };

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
    if (!STATUSES.includes(status) || status === "SCHEDULED") return { ok: false, message: "Unknown status" };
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
          message: "A selected strategy has already ended. Change its end time first",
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

type Tab = Status | "SYSTEM";
type Row = ReturnType<typeof useLoaderData<typeof loader>>["strategies"][number];

export default function Strategies() {
  const { range, currency, kpis, sparks, chart, strategies, splitTests } = useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const asked = (params.get("tab") || "active").toUpperCase();
  const tab: Tab = (["ACTIVE", "DRAFT", "ARCHIVED", "SYSTEM", "SCHEDULED"] as const).find((t) => t === asked) ?? "ACTIVE";
  const sortAsc = params.get("sort") === "asc";
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string[]>([]);
  const [showTable, setShowTable] = useState(false);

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
    const c: Record<Tab, number> = { ACTIVE: 0, DRAFT: 0, SCHEDULED: 0, ARCHIVED: 0, SYSTEM: 0 };
    for (const s of strategies) c[s.status]++;
    // Scheduled strategies are listed with the active ones.
    c.ACTIVE += c.SCHEDULED;
    return c;
  }, [strategies]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const inTab = (s: Row) => (tab === "ACTIVE" ? s.status === "ACTIVE" || s.status === "SCHEDULED" : s.status === tab);
    const list = strategies.filter(inTab).filter((s) => !q || s.name.toLowerCase().includes(q));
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
    { label: "Upsell Revenue", value: money(kpis.revenue), spark: sparks.revenue },
    { label: "Average Upsell Value", value: money(kpis.avgUpsell), spark: sparks.avgUpsell },
    {
      label: "Upsell vs. AOV",
      value: kpis.upsellVsAov === null ? "—" : `${kpis.upsellVsAov >= 0 ? "+" : ""}${kpis.upsellVsAov.toFixed(1)}%`,
      spark: sparks.upsellVsAov,
    },
    { label: "Conversion Rate", value: `${kpis.conversion.toFixed(1)}%`, spark: sparks.conversion },
    { label: "Views", value: kpis.views.toLocaleString(), spark: sparks.views },
  ];
  const totalShown = chart.postPurchase.reduce((n, v) => n + v, 0) + chart.checkout.reduce((n, v) => n + v, 0);
  // Like the reference: Active (n) | Drafts (n) · Archived (n) · System. "Scheduled" only appears from the Schedule button.
  const TABS: Array<{ key: Tab; label: string; count: boolean }> = [
    { key: "ACTIVE", label: "Active", count: true },
    { key: "DRAFT", label: "Drafts", count: true },
    { key: "ARCHIVED", label: "Archived", count: true },
    { key: "SYSTEM", label: "System", count: false },
    ...(tab === "SCHEDULED" ? [{ key: "SCHEDULED" as Tab, label: "Scheduled", count: true }] : []),
  ];
  const tabLabel = TABS.find((t) => t.key === tab)?.label ?? "Active";

  return (
    <s-page heading="Upsell Strategies" inlineSize="large">
      {/* Top bar, like the reference: Schedule · Split tests · Create strategy · ⋯ */}
      <s-button slot="secondary-actions" icon="calendar" onClick={() => setParam("tab", "scheduled")}>
        Schedule
      </s-button>
      <s-button slot="secondary-actions" icon="chart-vertical" commandFor="split-tests-menu">
        Split tests
      </s-button>
      <s-button slot="secondary-actions" icon="menu-horizontal" accessibilityLabel="More" commandFor="page-more-menu" />
      <s-button slot="primary-action" variant="primary" onClick={() => navigate("/app/strategies/templates")}>
        Create strategy
      </s-button>
      <s-menu id="split-tests-menu" accessibilityLabel="Split tests">
        {splitTests.map((t) => (
          <s-button key={t.id} onClick={() => navigate(`/app/split-tests/${t.id}`)}>
            {`${t.name} · ${t.status === "RUNNING" ? "Running" : "Setting up"}`}
          </s-button>
        ))}
        <s-button icon="plus" onClick={() => navigate("/app/split-tests/new")}>
          Create split test
        </s-button>
      </s-menu>
      <s-menu id="page-more-menu" accessibilityLabel="More actions">
        <s-button icon="settings" onClick={() => navigate("/app/settings")}>
          Settings
        </s-button>
        <s-button icon="chart-histogram-growth" onClick={() => navigate("/app/analytics")}>
          Analytics
        </s-button>
      </s-menu>

      <s-query-container>
        <s-stack gap="base">
          {/* Date range */}
          <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small">
            <s-stack direction="inline" gap="small" alignItems="center">
              <DateRangePicker id="strategies-range" range={range} />
              {navigation.state === "loading" ? <s-spinner size="base" accessibilityLabel="Loading" /> : null}
            </s-stack>
            <s-text color="subdued">Last processed just now</s-text>
          </s-stack>

          {/* KPIs */}
          <s-grid gridTemplateColumns="@container (inline-size > 900px) 1fr 1fr 1fr 1fr 1fr, 1fr 1fr" gap="base">
            {kpiTiles.map((k) => (
              <KpiCard key={k.label} label={k.label} value={k.value} spark={k.spark} />
            ))}
          </s-grid>

          {/* Revenue chart */}
          <Card padding={16}>
            <s-stack gap="small">
              <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                <s-text type="strong">Upsell revenue over time</s-text>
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
                label={`Upsell revenue per day by placement, ${inRange(range)}`}
              />
              <s-stack direction="inline" justifyContent="end">
                <s-button variant="tertiary" onClick={() => setShowTable((v) => !v)}>
                  {showTable ? "Hide table" : "Show as table"}
                </s-button>
              </s-stack>
              {showTable ? (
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
              ) : null}
            </s-stack>
          </Card>

          {/* Strategy list */}
          <s-section padding="none">
            <style>{TOOLBAR_CSS}</style>
            <div className="st-bar">
              <div className="st-tabs" role="tablist" aria-label="Strategy status">
                {TABS.map((t, i) => (
                  <span key={t.key} style={{ display: "contents" }}>
                    <button
                      type="button"
                      role="tab"
                      className="st-tab"
                      aria-selected={tab === t.key}
                      onClick={() => {
                        setSelected([]);
                        setParam("tab", t.key === "ACTIVE" ? null : t.key.toLowerCase());
                      }}
                    >
                      {t.count ? `${t.label} (${counts[t.key]})` : t.label}
                    </button>
                    {i === 0 ? <span className="st-sep" aria-hidden="true" /> : null}
                  </span>
                ))}
              </div>
              <div className="st-tools">
                {searching ? (
                  <s-search-field
                    label="Search strategies"
                    labelAccessibilityVisibility="exclusive"
                    placeholder="Search by name"
                    value={query}
                    onInput={(e) => setQuery((e.currentTarget as unknown as { value: string }).value)}
                  />
                ) : null}
                <button
                  type="button"
                  className="st-pill"
                  aria-label="Search and filter"
                  aria-pressed={searching}
                  onClick={() => setSearching((v) => !v)}
                >
                  <s-icon type="search" />
                  <s-icon type="filter" />
                </button>
                <button
                  type="button"
                  className="st-round"
                  aria-label={sortAsc ? "Sort: oldest updated first" : "Sort: last updated first"}
                  onClick={() => setParam("sort", sortAsc ? null : "asc")}
                >
                  <s-icon type="sort" />
                </button>
                {selected.length ? (
                  <>
                    <s-button icon="menu-horizontal" accessibilityLabel="Bulk actions" commandFor="bulk-menu" />
                    <s-menu id="bulk-menu" accessibilityLabel="Bulk actions">
                      <s-button onClick={() => bulk({ intent: "status", status: "ACTIVE" })}>Activate</s-button>
                      <s-button onClick={() => bulk({ intent: "status", status: "DRAFT" })}>Move to draft</s-button>
                      <s-button onClick={() => bulk({ intent: "status", status: "ARCHIVED" })}>Archive</s-button>
                      <s-button tone="critical" onClick={() => setConfirmDelete(selected)}>
                        Delete
                      </s-button>
                    </s-menu>
                  </>
                ) : null}
              </div>
            </div>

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
                <s-table-header>Type</s-table-header>
                <s-table-header>Page</s-table-header>
                <s-table-header listSlot="inline">Status</s-table-header>
                <s-table-header format="currency" listSlot="secondary">
                  Revenue
                </s-table-header>
                <s-table-header format="numeric">Conversion</s-table-header>
                <s-table-header format="currency">RPV</s-table-header>
                <s-table-header>
                  <s-text accessibilityVisibility="exclusive">Actions</s-text>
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
              <s-box padding="large">
                <s-stack alignItems="center" gap="small-300">
                  <s-text type="strong">{query ? "No strategies match your search" : `No ${tabLabel.toLowerCase()} strategies`}</s-text>
                  <s-text color="subdued">
                    {query
                      ? "Try another name."
                      : tab === "ACTIVE"
                        ? "Nothing is live yet."
                        : tab === "SYSTEM"
                          ? "Strategies Amplio runs automatically show here."
                          : "Nothing here yet."}
                  </s-text>
                </s-stack>
              </s-box>
            ) : null}
          </s-section>
        </s-stack>
      </s-query-container>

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

const TOOLBAR_CSS = `
.st-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px}
.st-tabs{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.st-tab{all:unset;box-sizing:border-box;height:32px;padding:0 12px;display:inline-flex;align-items:center;border-radius:10px;color:#303030;font-weight:550;cursor:pointer}
.st-tab:hover{background:#f1f1f1}
.st-tab[aria-selected="true"]{background:#ebebeb}
.st-sep{width:1px;height:20px;background:#e3e3e3;margin:0 4px}
.st-tools{display:flex;align-items:center;gap:8px}
.st-pill{all:unset;box-sizing:border-box;height:32px;padding:0 10px;display:inline-flex;align-items:center;gap:6px;border-radius:10px;background:#f1f1f1;cursor:pointer}
.st-round{all:unset;box-sizing:border-box;width:32px;height:32px;display:grid;place-items:center;border-radius:10px;background:#f1f1f1;cursor:pointer}
.st-pill:hover,.st-round:hover,.st-pill[aria-pressed="true"]{background:#e3e3e3}
.st-tab:focus-visible,.st-pill:focus-visible,.st-round:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
`;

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
  return (
    <s-table-row clickDelegate={`edit-${r.id}`}>
      <s-table-cell>
        <s-checkbox accessibilityLabel={`Select ${r.name}`} checked={checked} onChange={onCheck} />
      </s-table-cell>
      <s-table-cell>
        <s-text>{r.name}</s-text>
      </s-table-cell>
      <s-table-cell>
        <s-text color="subdued">{r.type}</s-text>
      </s-table-cell>
      <s-table-cell>
        <s-text color="subdued">{r.page}</s-text>
      </s-table-cell>
      <s-table-cell>
        <StatusBadge status={r.status} />
      </s-table-cell>
      <s-table-cell>{r.revenue ? money(r.revenue) : "-"}</s-table-cell>
      <s-table-cell>{r.cvr === null ? "-" : `${r.cvr.toFixed(1)}%`}</s-table-cell>
      <s-table-cell>{r.rpv === null ? "-" : money(r.rpv)}</s-table-cell>
      <s-table-cell>
        <s-stack direction="inline" gap="small-200">
          <s-button
            icon="chart-vertical"
            variant="tertiary"
            accessibilityLabel={`Analytics for ${r.name}`}
            href={`/app/strategies/${r.id}/analytics`}
          />
          <s-button id={`edit-${r.id}`} icon="edit" variant="tertiary" accessibilityLabel={`Edit ${r.name}`} onClick={onEdit} />
          <s-button icon="delete" variant="tertiary" accessibilityLabel={`Delete ${r.name}`} onClick={onDelete} />
        </s-stack>
      </s-table-cell>
    </s-table-row>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
