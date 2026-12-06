import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { redirect, useFetcher, useLoaderData, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { copyStrategy } from "../models/split-tests.server";
import { METRIC_LABEL, MIN_DAYS, MIN_ORDERS_PER_GROUP, expectedDays, type Metric } from "../lib/split-test";

/** Strategies → Create split test. */

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [offers, busy, views] = await Promise.all([
    db.offer.findMany({ where: { shop, status: "ACTIVE" }, select: { id: true, title: true }, orderBy: { priority: "desc" } }),
    db.splitTest.findMany({ where: { shop, status: { in: ["DRAFT", "RUNNING"] } }, select: { strategyId: true } }),
    db.offerEvent.groupBy({ by: ["offerId"], where: { shop, type: "VIEW", createdAt: { gte: since } }, _count: { _all: true } }),
  ]);
  const inTest = new Set(busy.map((b) => b.strategyId));
  const perDay = Object.fromEntries(views.map((v) => [v.offerId, v._count._all / 30]));
  return {
    strategies: offers.filter((o) => !inTest.has(o.id)).map((o) => ({ ...o, ordersPerDay: perDay[o.id] ?? 0 })),
  };
};

const TYPES = ["AB", "HOLDOUT"] as const;
const METRICS = ["CONVERSION", "RPV", "AOV"] as const;
const MODES = ["MANUAL", "AUTO_SIG", "AUTO_DATE"] as const;

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const pick = <T extends string>(list: readonly T[], v: FormDataEntryValue | null, d: T) =>
    (list as readonly string[]).includes(String(v)) ? (String(v) as T) : d;

  const strategy = await db.offer.findFirst({ where: { id: String(fd.get("strategyId")), shop, status: "ACTIVE" } });
  const name = String(fd.get("name") ?? "").trim().slice(0, 100);
  const type = pick(TYPES, fd.get("type"), "AB");
  const winnerMode = pick(MODES, fd.get("winnerMode"), "MANUAL");
  const winnerDate = winnerMode === "AUTO_DATE" ? new Date(`${fd.get("winnerDate")}T12:00:00Z`) : null;

  if (!strategy) return { error: "Pick an active strategy to test" };
  if (!name) return { error: "Give the test a name" };
  if (winnerDate && !(winnerDate.getTime() > Date.now())) return { error: "Pick a date in the future" };
  const busy = await db.splitTest.findFirst({ where: { shop, strategyId: strategy.id, status: { in: ["DRAFT", "RUNNING"] } } });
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
      split: Math.max(10, Math.min(90, Math.round(Number(fd.get("split")) || 50))),
      metric: pick(METRICS, fd.get("metric"), "CONVERSION"),
      winnerMode,
      winnerDate,
      // A holdout needs no setup; A vs B starts once Variant B is configured.
      ...(type === "HOLDOUT" ? { status: "RUNNING", startedAt: new Date() } : {}),
    },
  });
  return redirect(variant ? `/app/strategies/${variant.id}` : `/app/split-tests/${test.id}`);
};

const STYLE = `
.st-types { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
@media (max-width: 640px) { .st-types { grid-template-columns:1fr; } }
.st-type { display:grid; grid-template-columns:20px 1fr; gap:8px; padding:14px 16px; border:1px solid #d4d4d4; border-radius:10px; cursor:pointer; background:#fff; }
.st-type[data-on="true"] { border:2px solid #005bd3; background:#f4f8ff; padding:13px 15px; }
.st-type input { margin:3px 0 0; accent-color:#1a1a1a; width:16px; height:16px; }
.st-type-body { display:flex; flex-wrap:wrap; align-items:center; gap:4px 8px; }
.st-type-text { flex-basis:100%; color:#616161; line-height:1.45; }
.st-type:has(input:focus-visible) { outline:2px solid #005bd3; outline-offset:2px; }
.st-bar { display:flex; height:40px; border-radius:8px; overflow:hidden; font-weight:600; font-size:13px; color:#fff; }
.st-bar > div { display:flex; align-items:center; justify-content:center; white-space:nowrap; overflow:hidden; min-width:0; }
.st-bar .b { background:#6a4ce2; }
.st-bar .a { background:#2c6ecb; }
.st-slider { display:flex; align-items:center; gap:16px; }
.st-slider input { flex:1; accent-color:#2c6ecb; }
.st-summary { display:grid; grid-template-columns:1fr auto; row-gap:14px; column-gap:12px; }
.st-summary dt { color:#616161; }
.st-summary dd { margin:0; text-align:right; font-weight:600; }
.st-check { display:flex; gap:6px; align-items:center; color:#8e1f0b; }
`;

export default function NewSplitTest() {
  const { strategies } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [params] = useSearchParams();
  const initial = strategies.find((s) => s.id === params.get("strategy"))?.id ?? strategies[0]?.id ?? "";

  const [strategyId, setStrategyId] = useState(initial);
  const [type, setType] = useState<(typeof TYPES)[number]>("AB");
  const [split, setSplit] = useState(50);
  const [metric, setMetric] = useState<Metric>("CONVERSION");
  const [winnerMode, setWinnerMode] = useState<(typeof MODES)[number]>("MANUAL");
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
  const error = fetcher.data && "error" in fetcher.data ? fetcher.data.error : "";

  const submit = () =>
    fetcher.submit(
      { strategyId, type, split: String(split), metric, winnerMode, winnerDate, name, hypothesis },
      { method: "post" },
    );

  return (
    <s-page heading="Create a Split Test">
      <style>{STYLE}</style>
      <s-link slot="breadcrumb-actions" href="/app/strategies">
        Strategies
      </s-link>

      <s-section heading="Strategy">
        <s-stack gap="base">
          <s-text color="subdued">
            {holdout ? "Part of the orders will see no offer from this strategy." : "We'll copy this strategy as Variant B."}
          </s-text>
          {strategies.length ? (
            <s-select label="Strategy to test" value={strategyId} onChange={(e) => setStrategyId(e.currentTarget.value)}>
              {strategies.map((s) => (
                <s-option key={s.id} value={s.id}>
                  {s.title}
                </s-option>
              ))}
            </s-select>
          ) : (
            <s-text>No active strategies to test. Activate a strategy first.</s-text>
          )}
        </s-stack>
      </s-section>

      <s-section heading="What do you want to test?">
        <div className="st-types" role="radiogroup" aria-label="Test type">
          {(
            [
              ["AB", "Strategy A vs Strategy B", "Test two variations of your strategy against each other.", ""],
              [
                "HOLDOUT",
                "Strategy vs No Offers",
                "Measure whether upsells help at all. The holdout group sees no offers from this strategy.",
                "Holdout",
              ],
            ] as const
          ).map(([value, title, text, badge]) => (
            <label className="st-type" data-on={type === value} key={value}>
              <input type="radio" name="type" value={value} checked={type === value} onChange={() => setType(value)} />
              <span className="st-type-body">
                <strong>{title}</strong>
                {badge ? <s-badge>{badge}</s-badge> : null}
                <span className="st-type-text">{text}</span>
              </span>
            </label>
          ))}
        </div>
      </s-section>

      <s-section heading="Traffic split">
        <s-stack gap="base">
          <s-text color="subdued">Share of orders that see {holdout ? "no offer" : "Variant B"}.</s-text>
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
              onChange={(e) => setSplit(Number(e.target.value))}
            />
            <s-text>{split}%</s-text>
          </div>
          <s-text color="subdued">
            {holdout ? "Holdout" : "Variant B"} {split}% · {holdout ? "Strategy" : "Control"} {100 - split}%
          </s-text>
        </s-stack>
      </s-section>

      <s-section heading="Primary metric">
        <s-stack gap="base">
          <s-text color="subdued">Determines the winner.</s-text>
          <s-choice-list
            label="Primary metric"
            labelAccessibilityVisibility="exclusive"
            values={[metric]}
            onChange={(e) => setMetric(((e.currentTarget as unknown as { values: string[] }).values[0] ?? "CONVERSION") as Metric)}
          >
            <s-choice value="CONVERSION">
              {METRIC_LABEL.CONVERSION} <s-badge>Recommended</s-badge>
              <s-text slot="details">Percentage of orders that accept an upsell offer</s-text>
            </s-choice>
            <s-choice value="RPV">
              {METRIC_LABEL.RPV}
              <s-text slot="details">Average confirmed upsell revenue per order that saw the offer</s-text>
            </s-choice>
            <s-choice value="AOV">
              {METRIC_LABEL.AOV}
              <s-text slot="details">Average increase in order value from upsells</s-text>
            </s-choice>
          </s-choice-list>
        </s-stack>
      </s-section>

      <s-section heading="Automation">
        <s-stack gap="base">
          <s-text color="subdued">Optional. Decide how the winner gets applied.</s-text>
          <s-choice-list
            label="Winner application"
            values={[winnerMode]}
            onChange={(e) =>
              setWinnerMode(((e.currentTarget as unknown as { values: string[] }).values[0] ?? "MANUAL") as (typeof MODES)[number])
            }
          >
            <s-choice value="MANUAL">Manual — I&apos;ll pick the winner myself</s-choice>
            <s-choice value="AUTO_SIG">Auto-apply as soon as the test reaches significance</s-choice>
            <s-choice value="AUTO_DATE">Auto-apply the current leader on a date</s-choice>
          </s-choice-list>
          {winnerMode === "AUTO_DATE" ? (
            <s-date-field label="Apply the leader on" value={winnerDate} onChange={(e) => setWinnerDate(e.currentTarget.value)} />
          ) : null}
          <s-text color="subdued">
            {winnerMode === "MANUAL"
              ? "You'll see the results on the test page and choose the winner there."
              : holdout
                ? "If the holdout wins, the strategy is paused. If the strategy wins, it keeps running."
                : "If Variant B wins, its setup replaces the original strategy. Either way Variant B is archived when the test ends."}
          </s-text>
        </s-stack>
      </s-section>

      <s-section heading="Details">
        <s-stack gap="base">
          <s-text color="subdued">Name the test and optionally note what you expect to learn.</s-text>
          <s-text-field
            label="Test name"
            placeholder="e.g. Best sellers vs recently viewed"
            value={name}
            maxLength={100}
            onInput={(e) => setName(e.currentTarget.value)}
          />
          <s-text-area
            label="Hypothesis (optional)"
            placeholder="e.g. Free gift lifts accept rate 5%"
            rows={4}
            maxLength={250}
            value={hypothesis}
            details={`${hypothesis.length}/250 · Optional note for later.`}
            onInput={(e) => setHypothesis(e.currentTarget.value)}
          />
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Ready to launch">
        <s-stack gap="base">
          <dl className="st-summary">
            <dt>Strategy</dt>
            <dd>{strategy?.title ?? "—"}</dd>
            <dt>Test type</dt>
            <dd>{holdout ? "Holdout" : "A vs B"}</dd>
            <dt>Traffic</dt>
            <dd>
              {split}% / {100 - split}%
            </dd>
            <dt>Confidence</dt>
            <dd>95%</dd>
            <dt>Expected duration</dt>
            <dd>{days ? `~${days} days` : "—"}</dd>
          </dl>
          <s-text color="subdued">
            {MIN_ORDERS_PER_GROUP.toLocaleString("en-US")} orders per group and at least {MIN_DAYS} days before a winner can be
            called.
          </s-text>
          <s-divider />
          {problem || error ? (
            <div className="st-check">
              <s-icon type="alert-circle" tone="critical" size="small" />
              <s-text tone="critical">{error || problem}</s-text>
            </div>
          ) : null}
          <s-stack direction="inline">
            <s-button
              variant="primary"
              disabled={!!problem}
              onClick={submit}
              {...(fetcher.state !== "idle" ? { loading: true } : {})}
            >
              {holdout ? "Launch test" : "Setup Test Strategy →"}
            </s-button>
          </s-stack>
          <s-text color="subdued">
            {holdout ? "The test starts right away." : "Configure Variant B before launching."}
          </s-text>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
