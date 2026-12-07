import { useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  Link,
  redirect,
  useFetcher,
  useLoaderData,
  useSearchParams,
} from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { copyStrategy } from "../models/split-tests.server";
import {
  METRIC_LABEL,
  MIN_DAYS,
  MIN_ORDERS_PER_GROUP,
  expectedDays,
  type Metric,
} from "../lib/split-test";

/** Strategies → Create split test. */

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [offers, busy, views] = await Promise.all([
    db.offer.findMany({
      where: { shop, status: "ACTIVE" },
      select: { id: true, title: true },
      orderBy: { priority: "desc" },
    }),
    db.splitTest.findMany({
      where: { shop, status: { in: ["DRAFT", "RUNNING"] } },
      select: { strategyId: true },
    }),
    db.offerEvent.groupBy({
      by: ["offerId"],
      where: { shop, type: "VIEW", createdAt: { gte: since } },
      _count: { _all: true },
    }),
  ]);
  const inTest = new Set(busy.map((b) => b.strategyId));
  const perDay = Object.fromEntries(
    views.map((v) => [v.offerId, v._count._all / 30]),
  );
  return {
    strategies: offers
      .filter((o) => !inTest.has(o.id))
      .map((o) => ({ ...o, ordersPerDay: perDay[o.id] ?? 0 })),
  };
};

const TYPES = ["AB", "HOLDOUT"] as const;
const METRICS = ["CONVERSION", "RPV", "AOV"] as const;
const MODES = ["MANUAL", "AUTO_SIG", "AUTO_DATE"] as const;

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const pick = <T extends string>(
    list: readonly T[],
    v: FormDataEntryValue | null,
    d: T,
  ) => ((list as readonly string[]).includes(String(v)) ? (String(v) as T) : d);

  const strategy = await db.offer.findFirst({
    where: { id: String(fd.get("strategyId")), shop, status: "ACTIVE" },
  });
  const name = String(fd.get("name") ?? "")
    .trim()
    .slice(0, 100);
  const type = pick(TYPES, fd.get("type"), "AB");
  const winnerMode = pick(MODES, fd.get("winnerMode"), "MANUAL");
  const winnerDate =
    winnerMode === "AUTO_DATE"
      ? new Date(`${fd.get("winnerDate")}T12:00:00Z`)
      : null;

  if (!strategy) return { error: "Pick an active strategy to test" };
  if (!name) return { error: "Give the test a name" };
  if (winnerDate && !(winnerDate.getTime() > Date.now()))
    return { error: "Pick a date in the future" };
  const busy = await db.splitTest.findFirst({
    where: {
      shop,
      strategyId: strategy.id,
      status: { in: ["DRAFT", "RUNNING"] },
    },
  });
  if (busy) return { error: "This strategy already has a split test" };

  const variant =
    type === "AB"
      ? await db.offer.create({
          data: {
            ...copyStrategy(strategy),
            shop,
            title: `${strategy.title} (Variant B)`,
            status: "DRAFT",
            active: false,
            priority: strategy.priority,
          },
        })
      : null;

  const test = await db.splitTest.create({
    data: {
      shop,
      name,
      hypothesis: String(fd.get("hypothesis") ?? "").slice(0, 250),
      type,
      strategyId: strategy.id,
      variantId: variant?.id ?? "",
      split: Math.max(
        10,
        Math.min(90, Math.round(Number(fd.get("split")) || 50)),
      ),
      metric: pick(METRICS, fd.get("metric"), "CONVERSION"),
      winnerMode,
      winnerDate,
      // A holdout needs no setup; A vs B starts once Variant B is configured.
      ...(type === "HOLDOUT"
        ? { status: "RUNNING", startedAt: new Date() }
        : {}),
    },
  });
  return redirect(
    variant ? `/app/strategies/${variant.id}` : `/app/split-tests/${test.id}`,
  );
};

function SplitIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    chart: (
      <>
        <path d="M3 19h5v12H3zM13 11h5v20h-5zM23 3h5v28h-5z" />
      </>
    ),
    layers: <path d="m16 3 13 7-13 7L3 10ZM3 16l13 7 13-7M3 22l13 7 13-7" />,
    target: (
      <>
        <path d="M27 10a13 13 0 1 1-6-6" />
        <circle cx="16" cy="17" r="7" />
        <path d="m16 17 13-13M23 4h6v6" />
      </>
    ),
    test: (
      <path d="M11 3h12M14 3v10L4 29c0 2 26 2 26 0L20 13V3M9 22h16M14 17h6" />
    ),
    traffic: (
      <>
        <circle cx="12" cy="9" r="5" />
        <path d="M2 28v-5c0-7 20-7 20 0v5ZM24 4a5 5 0 0 1 0 10M26 19c5 0 6 4 6 9" />
      </>
    ),
    settings: (
      <>
        <path d="m17 2 4 4 6 1 1 6 4 4-4 4-1 6-6 1-4 4-4-4-6-1-1-6-4-4 4-4 1-6 6-1Z" />
        <circle cx="17" cy="17" r="6" />
      </>
    ),
    details: (
      <>
        <path d="M6 3h14l8 8v20H6ZM20 3v9h8M11 17h12M11 23h12" />
      </>
    ),
    rocket: (
      <>
        <path d="M13 22 9 12C16 2 25 2 31 2c0 6 0 15-10 22ZM9 12l-6 3-2 9 11-3M21 24l-3 7-8 2 3-11M7 27l-4 5" />
        <circle cx="22" cy="11" r="4" />
      </>
    ),
    info: (
      <>
        <circle cx="16" cy="17" r="13" />
        <path d="M16 15v10M16 9h.01" />
      </>
    ),
    confidence: (
      <>
        <path d="m17 2 5 4 6 1 1 6 3 4-4 5-1 6-6 1-4 3-5-4-6-1-1-6-3-4 4-5 1-6 6-1Z" />
        <path d="m11 17 4 4 8-9" />
      </>
    ),
    clock: (
      <>
        <circle cx="16" cy="17" r="13" />
        <path d="M16 9v8l6 3" />
      </>
    ),
  };
  return (
    <svg
      className="st-icon"
      viewBox="0 0 34 34"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

const STYLE = `
body:has(.st-page) { margin:0; min-height:100vh; background:radial-gradient(ellipse at 80% -10%,#dfE9ff88,transparent 55%),linear-gradient(115deg,#fff,#f6f9ff 60%,#eef4ff); }
.st-page { box-sizing:border-box; width:100%; max-width:1200px; margin:0 auto; padding:14px 24px 30px; color:#070d3c; font:14px/1.4 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.st-page *,.st-page *::before,.st-page *::after { box-sizing:border-box; }
.st-page button,.st-page input,.st-page select,.st-page textarea { font-family:inherit; }
.st-page :is(a,button,input,select,textarea):focus-visible { outline:3px solid #0751ff; outline-offset:3px; }
.st-icon { display:block; width:25px; height:27px; flex:none; color:#0751ff; }
.st-page-header { display:flex; align-items:center; gap:16px; margin-bottom:20px; }
.st-page-logo { display:grid; place-items:center; width:54px; height:52px; flex:none; border:1px solid #266bff; border-radius:12px; color:#fff; background:linear-gradient(145deg,#0867ff,#0038c9); box-shadow:0 5px 8px #225be126,inset 0 1px 1px #5b99ff; }
.st-page-logo .st-icon { width:29px; height:29px; color:white; }
.st-page-header h1 { margin:0; font-size:25px; font-weight:800; line-height:1.15; letter-spacing:-.8px; }.st-page-header h1 span { color:#0751ff; }
.st-breadcrumb { display:inline-block; margin-top:5px; color:#344b82; text-decoration:none; font-size:13px; }.st-breadcrumb:hover { text-decoration:underline; }
.st-layout { display:grid; grid-template-columns:minmax(0,1.7fr) minmax(300px,1fr); gap:16px; align-items:start; }
.st-fields { display:flex; flex-direction:column; gap:14px; min-width:0; }
.st-panel { position:relative; overflow:hidden; padding:15px 20px; border:1px solid #cdd9f6; border-top-color:#dce5ff; border-radius:17px; background:linear-gradient(115deg,#fff,#f7faffb0); box-shadow:0 3px 5px #284f9e15,inset 0 1px 1px #fff; }
.st-section-heading { display:flex; align-items:flex-start; gap:13px; margin-bottom:11px; position:relative; z-index:1; }
.st-section-heading h2 { margin:0; font-size:15px; font-weight:800; line-height:1.25; letter-spacing:-.5px; }
.st-section-heading p { margin:3px 0 0; font-size:13px; line-height:1.4; }
.st-strategy-panel .st-section-heading { margin-bottom:12px; }.st-strategy-panel .st-no-strategy { position:relative; margin:0 0 0 39px; font-size:13px; font-weight:550; }
.st-strategy-wave { position:absolute; top:10px; bottom:10px; right:16px; width:33%; height:calc(100% - 20px); pointer-events:none; opacity:.65; }
.st-field { display:flex; flex-direction:column; gap:5px; position:relative; min-width:0; }.st-field>span { font-size:13px; font-weight:700; }
.st-strategy-panel .st-field { margin-left:39px; }
.st-field input,.st-field select,.st-field textarea { width:100%; min-width:0; border:1px solid #b7c6e2; border-radius:10px; padding:7px 10px; background:linear-gradient(#fff,#f7faff); box-shadow:0 2px 4px #294b9810,inset 0 1px 1px #fff; color:#102044; font-size:14px; line-height:1.35; }
.st-field input::placeholder,.st-field textarea::placeholder { color:#526286; opacity:1; }.st-field textarea { min-height:100px; resize:vertical; }
.st-types { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:14px; }
.st-type { display:grid; grid-template-columns:20px minmax(0,1fr); align-items:start; gap:10px; padding:12px; border:1px solid #e0e6f3; border-radius:13px; background:linear-gradient(#fff,#fcfdff); box-shadow:0 3px 5px #264c9e12; cursor:pointer; }
.st-type[data-on="true"] { border-color:#0751ff; background:linear-gradient(120deg,#eef6ff,#e6f1ff); box-shadow:0 0 0 1px #0751ff,0 4px 6px #2564dc19; }
.st-page input[type="radio"] { appearance:none; position:relative; width:20px; height:20px; margin:1px 0 0; border:2px solid #96a4bc; border-radius:50%; background:#fff; cursor:pointer; flex:none; }
.st-page input[type="radio"]:checked { border:6px solid #0647c3; }.st-choice input[type="radio"]:checked { border-color:#0b267d; }
.st-type-body { display:flex; flex-wrap:wrap; align-items:center; gap:4px 7px; min-width:0; }.st-type-body>.st-icon { flex-basis:auto; width:24px; height:25px; margin-right:calc(100% - 24px); margin-bottom:4px; }.st-type-body strong { font-size:14px; font-weight:750; letter-spacing:-.35px; line-height:1.3; }
.st-type-text { flex-basis:100%; color:#35456f; font-size:14px; line-height:1.35; }
.st-holdout-badge { padding:2px 9px; color:#702be3; background:#e7d9ff; border-radius:13px; font-size:12px; font-weight:600; }
.st-type:has(input:focus-visible),.st-choice:has(input:focus-visible) { outline:2px solid #0751ff; outline-offset:2px; }
.st-bar { display:flex; height:41px; overflow:hidden; border-radius:10px; color:white; font-size:14px; font-weight:750; margin:16px 0 14px; }
.st-bar>div { display:flex; align-items:center; justify-content:center; overflow:hidden; min-width:0; white-space:nowrap; }
.st-bar .b { background:linear-gradient(110deg,#8a3aff,#713bff); }.st-bar .a { background:linear-gradient(110deg,#087fff,#0059ff); }
.st-slider { display:flex; align-items:center; gap:16px; margin:0 0 13px; }.st-slider>span { font-size:14px; font-weight:750; min-width:34px; text-align:right; }
.st-slider input { appearance:none; min-width:0; flex:1; height:7px; border:1px solid #a8b7d0; border-radius:8px; cursor:pointer; box-shadow:inset 0 1px 2px #687c9c44; }
.st-slider input::-webkit-slider-thumb { appearance:none; width:20px; height:20px; border:5px solid #0875ff; border-radius:50%; background:#fff; box-shadow:0 2px 5px #296adb33; }
.st-slider input::-moz-range-thumb { width:11px; height:11px; border:5px solid #0875ff; border-radius:50%; background:#fff; box-shadow:0 2px 5px #296adb33; }
.st-traffic-note { margin:0; color:#485a81; font-size:13px; }
.st-choice-list { display:flex; flex-direction:column; gap:3px; }.st-choice { display:flex; align-items:flex-start; gap:17px; padding:7px 4px; border-radius:11px; cursor:pointer; }.st-choice[data-on="true"] { background:linear-gradient(105deg,#eff5ff,#d7e3ff); }
.st-choice strong { display:block; font-size:14px; font-weight:700; line-height:1.3; letter-spacing:-.25px; }.st-choice small { display:block; font-size:13px; line-height:1.4; }.st-choice-list input { margin-top:2px; }
.st-choice-legend { margin:0 0 4px; font-size:14px; font-weight:750; }.st-automation-date { margin:9px 0; }
.st-info { display:flex; align-items:flex-start; gap:9px; font-size:13px; line-height:1.4; }.st-info .st-icon { width:18px; height:20px; }.st-automation-note { margin:12px 0 0; }
.st-details-fields { display:flex; flex-direction:column; gap:10px; }.st-counted-input { position:relative; }.st-counted-input input { padding-right:66px; }.st-counted-input textarea { padding-bottom:26px; }.st-counter { position:absolute; right:10px; bottom:7px; color:#526286; font-size:13px; pointer-events:none; }.st-field-note { margin:5px 0 0; color:#526286; font-size:13px; }
.st-launch { position:sticky; top:18px; padding:0; border:1px solid #d1ddff; border-radius:17px; background:linear-gradient(120deg,#fff,#f9fbff); overflow:hidden; box-shadow:0 7px 12px #2b5dde29; }
.st-launch-heading { position:relative; isolation:isolate; display:flex; align-items:center; gap:14px; overflow:hidden; padding:17px 20px; color:white; background:linear-gradient(115deg,#003fdf,#0062ff); }
.st-launch-heading .st-icon { width:28px; height:28px; color:white; }.st-launch-heading h2 { margin:0; font-size:16px; font-weight:800; letter-spacing:-.5px; }.st-launch-wave { position:absolute; z-index:-1; inset:auto 0 0 auto; width:70%; height:100%; pointer-events:none; }
.st-launch-body { padding:16px 20px 20px; }.st-summary { margin:0 0 9px; }.st-summary>div { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,auto); align-items:center; gap:10px; padding:9px 7px; border-bottom:1px solid #dce5f6; }
.st-summary dt { display:flex; align-items:center; gap:13px; font-size:14px; }.st-summary dt .st-icon { width:18px; height:20px; }.st-summary dd { margin:0; min-width:0; text-align:right; font-size:14px; font-weight:750; overflow-wrap:anywhere; }
.st-requirements { margin:0 0 12px; padding:12px; border-radius:12px; background:linear-gradient(110deg,#eaf4ff,#e6f1ff); font-size:14px; }.st-requirements .st-icon { width:20px; height:22px; }
.st-launch-divider { margin:12px 0; border:0; border-top:1px solid #e4eaf8; }
.st-check { display:flex; align-items:center; gap:10px; margin:0 0 11px; padding:11px 12px; border-radius:12px; background:linear-gradient(100deg,#fff0f4,#fcecf3); color:#bc0047; font-size:14px; font-weight:750; }.st-check::before { content:""; width:18px; height:18px; flex:none; border:2px solid #df0053; border-radius:50%; }
.st-submit { display:flex; align-items:center; justify-content:center; gap:7px; width:100%; min-height:43px; border:1px solid #0751ff; border-radius:10px; padding:11px; color:#fff; background:linear-gradient(#1684ff,#0751ff 65%,#0034c6); box-shadow:0 4px 6px #2b5dde26; font:750 14px/1.3 Inter,sans-serif; cursor:pointer; }.st-submit:disabled { border-color:#c3c9d5; background:linear-gradient(120deg,#c3c7d1,#b7becd); color:white; box-shadow:none; cursor:not-allowed; }.st-submit-triangle { width:0; height:0; border-top:6px solid transparent; border-bottom:6px solid transparent; border-left:9px solid currentColor; }
.st-loading { width:15px; height:15px; border:2px solid #ffffff88; border-top-color:#fff; border-radius:50%; animation:st-spin .7s linear infinite; }@keyframes st-spin { to { transform:rotate(360deg); } }
.st-launch-note { margin:18px 0 0; padding:10px 7px 0; border-top:1px solid #edf1fa; font-size:14px; }
@media(max-width:900px) { .st-page { padding:16px 18px 28px; }.st-layout { grid-template-columns:minmax(0,1.5fr) minmax(280px,1fr); gap:14px; }.st-panel { padding:15px; }.st-type { padding:11px 9px; gap:7px; }.st-type-body strong,.st-type-text { font-size:13px; }.st-launch-body { padding:14px; }.st-launch-heading { padding:16px; }.st-summary dt { gap:8px; } }
@media(max-width:740px) { .st-layout { grid-template-columns:minmax(0,1fr); }.st-launch { position:static; }.st-page-header h1 { font-size:22px; }.st-page { padding:14px 14px 25px; }.st-page-header { gap:13px; }.st-type { padding:12px; }.st-type-body strong,.st-type-text { font-size:14px; } }
@media(max-width:440px) { .st-types { grid-template-columns:1fr; }.st-page-header h1 { font-size:20px; }.st-panel { padding:14px; }.st-choice { gap:12px; }.st-bar { font-size:12px; }.st-strategy-panel .st-field,.st-strategy-panel .st-no-strategy { margin-left:0; } }
@media(prefers-reduced-motion:reduce) { .st-loading { animation:none; } }
`;

export default function NewSplitTest() {
  const { strategies } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [params] = useSearchParams();
  const initial =
    strategies.find((s) => s.id === params.get("strategy"))?.id ??
    strategies[0]?.id ??
    "";

  const [strategyId, setStrategyId] = useState(initial);
  const [type, setType] = useState<(typeof TYPES)[number]>("AB");
  const [split, setSplit] = useState(50);
  const [metric, setMetric] = useState<Metric>("CONVERSION");
  const [winnerMode, setWinnerMode] =
    useState<(typeof MODES)[number]>("MANUAL");
  const [winnerDate, setWinnerDate] = useState("");
  const [name, setName] = useState("");
  const [hypothesis, setHypothesis] = useState("");

  const strategy = strategies.find((s) => s.id === strategyId);
  const days = strategy ? expectedDays(strategy.ordersPerDay, split) : null;
  const holdout = type === "HOLDOUT";
  const bLabel = holdout ? "Holdout" : "Variant (B)";
  const aLabel = holdout ? "Strategy" : "Control (A)";

  const problem = !strategy
    ? "Pick a strategy to test"
    : !name.trim()
      ? "Name the test"
      : winnerMode === "AUTO_DATE" && !winnerDate
        ? "Pick the date to apply the leader"
        : "";
  const error =
    fetcher.data && "error" in fetcher.data ? fetcher.data.error : "";

  const submit = () =>
    fetcher.submit(
      {
        strategyId,
        type,
        split: String(split),
        metric,
        winnerMode,
        winnerDate,
        name,
        hypothesis,
      },
      { method: "post" },
    );

  return (
    <main className="st-page">
      <style>{STYLE}</style>
      <header className="st-page-header">
        <div className="st-page-logo">
          <SplitIcon name="chart" />
        </div>
        <div>
          <h1>
            Create a <span>Split Test</span>
          </h1>
          <Link className="st-breadcrumb" to="/app/strategies">
            Strategies
          </Link>
        </div>
      </header>
      <div className="st-layout">
        <div className="st-fields">
          <section
            className="st-panel st-strategy-panel"
            aria-labelledby="st-strategy-heading"
          >
            <svg
              className="st-strategy-wave"
              viewBox="0 0 240 100"
              preserveAspectRatio="none"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M0 100C110 90 111 90 154 51S219 7 240 0V100Z"
                fill="#b1ceff"
              />
              <path
                d="M0 100C132 74 163 98 240 41V100Z"
                fill="#91bfff"
                opacity=".5"
              />
            </svg>
            <div className="st-section-heading">
              <SplitIcon name="layers" />
              <div>
                <h2 id="st-strategy-heading">Strategy</h2>
                <p>
                  {holdout
                    ? "Part of the orders will see no offer from this strategy."
                    : "We'll copy this strategy as Variant B."}
                </p>
              </div>
            </div>
            {strategies.length ? (
              <label className="st-field">
                <span>Strategy to test</span>
                <select
                  value={strategyId}
                  onChange={(event) => setStrategyId(event.currentTarget.value)}
                >
                  {strategies.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="st-no-strategy">
                No active strategies to test. Activate a strategy first.
              </p>
            )}
          </section>

          <section className="st-panel" aria-labelledby="st-type-heading">
            <div className="st-section-heading">
              <SplitIcon name="target" />
              <h2 id="st-type-heading">What do you want to test?</h2>
            </div>
            <div className="st-types" role="radiogroup" aria-label="Test type">
              {(
                [
                  [
                    "AB",
                    "Strategy A vs Strategy B",
                    "Test two variations of your strategy against each other.",
                    "",
                  ],
                  [
                    "HOLDOUT",
                    "Strategy vs No Offers",
                    "Measure whether upsells help at all. The holdout group sees no offers from this strategy.",
                    "Holdout",
                  ],
                ] as const
              ).map(([value, title, text, badge]) => (
                <label className="st-type" data-on={type === value} key={value}>
                  <input
                    type="radio"
                    name="type"
                    value={value}
                    checked={type === value}
                    onChange={() => setType(value)}
                  />
                  <span className="st-type-body">
                    <SplitIcon name={value === "AB" ? "test" : "layers"} />
                    <strong>{title}</strong>
                    {badge ? (
                      <span className="st-holdout-badge">{badge}</span>
                    ) : null}
                    <span className="st-type-text">{text}</span>
                  </span>
                </label>
              ))}
            </div>
          </section>

          <section className="st-panel" aria-labelledby="st-traffic-heading">
            <div className="st-section-heading">
              <SplitIcon name="traffic" />
              <div>
                <h2 id="st-traffic-heading">Traffic split</h2>
                <p>
                  Share of orders that see {holdout ? "no offer" : "Variant B"}.
                </p>
              </div>
            </div>
            <div className="st-bar" aria-hidden="true">
              <div className="b" style={{ width: `${split}%` }}>
                {bLabel} {split}%
              </div>
              <div className="a" style={{ width: `${100 - split}%` }}>
                {aLabel} {100 - split}%
              </div>
            </div>
            <div className="st-slider">
              <input
                type="range"
                min={10}
                max={90}
                step={5}
                value={split}
                aria-label={`${bLabel} share of orders`}
                style={{
                  background: `linear-gradient(to right,#0751ff 0%,#0751ff ${((split - 10) / 80) * 100}%,#c9d3e4 ${((split - 10) / 80) * 100}%,#c9d3e4 100%)`,
                }}
                onChange={(event) => setSplit(Number(event.target.value))}
              />
              <span>{split}%</span>
            </div>
            <p className="st-traffic-note">
              {holdout ? "Holdout" : "Variant B"} {split}% ·{" "}
              {holdout ? "Strategy" : "Control"} {100 - split}%
            </p>
          </section>

          <section className="st-panel" aria-labelledby="st-metric-heading">
            <div className="st-section-heading">
              <SplitIcon name="chart" />
              <div>
                <h2 id="st-metric-heading">Primary metric</h2>
                <p>Determines the winner.</p>
              </div>
            </div>
            <div
              className="st-choice-list"
              role="radiogroup"
              aria-label="Primary metric"
            >
              {(
                [
                  [
                    "CONVERSION",
                    "Percentage of orders that accept an upsell offer",
                  ],
                  [
                    "RPV",
                    "Average confirmed upsell revenue per order that saw the offer",
                  ],
                  ["AOV", "Average increase in order value from upsells"],
                ] as const
              ).map(([value, details]) => (
                <label
                  className="st-choice"
                  data-on={metric === value}
                  aria-label={METRIC_LABEL[value]}
                  key={value}
                >
                  <input
                    type="radio"
                    name="metric"
                    value={value}
                    checked={metric === value}
                    onChange={() => setMetric(value)}
                  />
                  <span>
                    <strong>
                      {METRIC_LABEL[value]}
                      {value === "CONVERSION" ? " (Recommended)" : ""}
                    </strong>
                    <small>{details}</small>
                  </span>
                </label>
              ))}
            </div>
          </section>

          <section className="st-panel" aria-labelledby="st-automation-heading">
            <div className="st-section-heading">
              <SplitIcon name="settings" />
              <div>
                <h2 id="st-automation-heading">Automation</h2>
                <p>Optional. Decide how the winner gets applied.</p>
              </div>
            </div>
            <div className="st-choice-legend" id="st-winner-heading">
              Winner application
            </div>
            <div
              className="st-choice-list"
              role="radiogroup"
              aria-labelledby="st-winner-heading"
            >
              {(
                [
                  ["MANUAL", "Manual — I'll pick the winner myself"],
                  [
                    "AUTO_SIG",
                    "Auto-apply as soon as the test reaches significance",
                  ],
                  ["AUTO_DATE", "Auto-apply the current leader on a date"],
                ] as const
              ).map(([value, label]) => (
                <label
                  className="st-choice"
                  data-on={winnerMode === value}
                  aria-label={label}
                  key={value}
                >
                  <input
                    type="radio"
                    name="winnerMode"
                    value={value}
                    checked={winnerMode === value}
                    onChange={() => setWinnerMode(value)}
                  />
                  <span>
                    <strong>{label}</strong>
                  </span>
                </label>
              ))}
            </div>
            {winnerMode === "AUTO_DATE" ? (
              <label className="st-field st-automation-date">
                <span>Apply the leader on</span>
                <input
                  type="date"
                  value={winnerDate}
                  onChange={(event) => setWinnerDate(event.currentTarget.value)}
                />
              </label>
            ) : null}
            <p className="st-info st-automation-note">
              <SplitIcon name="info" />
              <span>
                {winnerMode === "MANUAL"
                  ? "You'll see the results on the test page and choose the winner there."
                  : holdout
                    ? "If the holdout wins, the strategy is paused. If the strategy wins, it keeps running."
                    : "If Variant B wins, its setup replaces the original strategy. Either way Variant B is archived when the test ends."}
              </span>
            </p>
          </section>

          <section className="st-panel" aria-labelledby="st-details-heading">
            <div className="st-section-heading">
              <SplitIcon name="details" />
              <div>
                <h2 id="st-details-heading">Details</h2>
                <p>
                  Name the test and optionally note what you expect to learn.
                </p>
              </div>
            </div>
            <div className="st-details-fields">
              <label className="st-field">
                <span>Test name</span>
                <div className="st-counted-input">
                  <input
                    type="text"
                    placeholder="e.g. Best sellers vs recently viewed"
                    value={name}
                    maxLength={100}
                    onChange={(event) => setName(event.currentTarget.value)}
                  />
                  <span className="st-counter" aria-hidden="true">
                    {name.length}/100
                  </span>
                </div>
              </label>
              <div>
                <label className="st-field">
                  <span>Hypothesis (optional)</span>
                  <div className="st-counted-input">
                    <textarea
                      placeholder="e.g. Free gift lifts accept rate 5%"
                      rows={4}
                      maxLength={250}
                      value={hypothesis}
                      aria-describedby="st-hypothesis-note"
                      onChange={(event) =>
                        setHypothesis(event.currentTarget.value)
                      }
                    />
                    <span className="st-counter" aria-hidden="true">
                      {hypothesis.length}/250
                    </span>
                  </div>
                </label>
                <p id="st-hypothesis-note" className="st-field-note">
                  {hypothesis.length}/250 · Optional note for later.
                </p>
              </div>
            </div>
          </section>
        </div>

        <aside className="st-launch" aria-labelledby="st-launch-heading">
          <div className="st-launch-heading">
            <SplitIcon name="rocket" />
            <h2 id="st-launch-heading">Ready to launch</h2>
            <svg
              className="st-launch-wave"
              viewBox="0 0 300 70"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path
                d="M20 70c90-48 95-5 166-23S246 32 300 9v61Z"
                fill="#83b8ff"
                opacity=".55"
              />
              <path
                d="M90 70c70-31 79 13 152-15l58-37v52Z"
                fill="#a9d1ff"
                opacity=".55"
              />
            </svg>
          </div>
          <div className="st-launch-body">
            <dl className="st-summary">
              <div>
                <dt>
                  <SplitIcon name="layers" />
                  Strategy
                </dt>
                <dd>{strategy?.title ?? "—"}</dd>
              </div>
              <div>
                <dt>
                  <SplitIcon name="test" />
                  Test type
                </dt>
                <dd>{holdout ? "Holdout" : "A vs B"}</dd>
              </div>
              <div>
                <dt>
                  <SplitIcon name="traffic" />
                  Traffic
                </dt>
                <dd>
                  {split}% / {100 - split}%
                </dd>
              </div>
              <div>
                <dt>
                  <SplitIcon name="confidence" />
                  Confidence
                </dt>
                <dd>95%</dd>
              </div>
              <div>
                <dt>
                  <SplitIcon name="clock" />
                  Expected duration
                </dt>
                <dd>{days ? `~${days} days` : "—"}</dd>
              </div>
            </dl>
            <p className="st-info st-requirements">
              <SplitIcon name="info" />
              <span>
                {MIN_ORDERS_PER_GROUP.toLocaleString("en-US")} orders per group
                and at least {MIN_DAYS} days before a winner can be called.
              </span>
            </p>
            <hr className="st-launch-divider" />
            {problem || error ? (
              <div className="st-check" role="alert">
                {error || problem}
              </div>
            ) : null}
            <button
              type="button"
              className="st-submit"
              disabled={!!problem || fetcher.state !== "idle"}
              aria-busy={fetcher.state !== "idle"}
              onClick={submit}
            >
              {fetcher.state !== "idle" ? (
                <span className="st-loading" aria-hidden="true" />
              ) : (
                <span className="st-submit-triangle" aria-hidden="true" />
              )}
              {holdout ? "Launch test" : "Setup Test Strategy →"}
            </button>
            <p className="st-info st-launch-note">
              <SplitIcon name="info" />
              <span>
                {holdout
                  ? "The test starts right away."
                  : "Configure Variant B before launching."}
              </span>
            </p>
          </div>
        </aside>
      </div>
    </main>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
