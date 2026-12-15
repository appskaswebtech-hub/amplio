import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { redirect, useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { applyWinner, settleTests, testResults } from "../models/split-tests.server";
import { parseModules, parseRules } from "../lib/strategy-config";
import { METRIC_LABEL, MIN_DAYS, MIN_ORDERS_PER_GROUP, type Arm, type Metric } from "../lib/split-test";
import { formatMoney } from "../components/ui";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  await settleTests(shop);
  const test = await db.splitTest.findFirst({ where: { id: params.id, shop } });
  if (!test) throw redirect("/app/strategies");

  const [offers, results, res] = await Promise.all([
    db.offer.findMany({
      where: { shop, id: { in: [test.strategyId, test.variantId].filter(Boolean) } },
      select: { id: true, title: true, status: true, modules: true, productId: true },
    }),
    test.status === "DRAFT" ? null : testResults(test),
    admin.graphql(`#graphql
      query SplitTestShop { shop { currencyCode } }`),
  ]);
  const currency = (await res.json()).data?.shop?.currencyCode ?? "USD";
  const a = offers.find((o) => o.id === test.strategyId) ?? null;
  const b = offers.find((o) => o.id === test.variantId) ?? null;
  return {
    test: {
      ...test,
      startedAt: test.startedAt?.toISOString() ?? null,
      endedAt: test.endedAt?.toISOString() ?? null,
      winnerDate: test.winnerDate?.toISOString().slice(0, 10) ?? null,
    },
    a: a && { id: a.id, title: a.title },
    b: b && { id: b.id, title: b.title, ready: parseModules(b.modules).length > 0 || parseRules(b.modules).length > 0 || !!b.productId },
    results,
    currency,
    daysRunning: test.startedAt ? Math.floor(((test.endedAt ?? new Date()).getTime() - test.startedAt.getTime()) / 86_400_000) : 0,
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const test = await db.splitTest.findFirst({ where: { id: params.id, shop } });
  if (!test) throw redirect("/app/strategies");
  const fd = await request.formData();
  const intent = String(fd.get("intent"));

  if (intent === "launch" && test.status === "DRAFT") {
    const a = await db.offer.findFirst({ where: { id: test.strategyId, shop, status: "ACTIVE" } });
    if (!a) return { ok: false, message: "The original strategy must be active to launch the test" };
    await db.splitTest.update({ where: { id: test.id }, data: { status: "RUNNING", startedAt: new Date() } });
    return { ok: true, message: "Split test launched" };
  }
  if (intent === "apply" && test.status === "RUNNING") {
    const winner = String(fd.get("winner")) as Arm;
    if (!["A", "B", "HOLDOUT"].includes(winner)) return { ok: false, message: "Unknown winner" };
    await applyWinner(test, winner);
    return { ok: true, message: winner === "A" ? "Original strategy kept" : winner === "B" ? "Variant B applied" : "Strategy paused" };
  }
  if (intent === "end" && test.status !== "ENDED") {
    await applyWinner(test, "");
    return { ok: true, message: "Test ended, nothing changed" };
  }
  if (intent === "delete") {
    // Variant B only exists for the test: drop it unless it was kept.
    if (test.variantId) await db.offer.deleteMany({ where: { id: test.variantId, shop, status: { in: ["DRAFT", "ARCHIVED"] } } });
    await db.splitTest.delete({ where: { id: test.id } });
    throw redirect("/app/strategies");
  }
  return { ok: false, message: "Nothing to do" };
};

const STATUS_TONE = { DRAFT: "neutral", RUNNING: "info", ENDED: "success" } as const;
const STATUS_TEXT = { DRAFT: "Setting up", RUNNING: "Running", ENDED: "Ended" } as const;

/** Label on the left, value on the right. */
function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="small" alignItems="center">
      <s-text color="subdued">{label}</s-text>
      <s-text type="strong">{children}</s-text>
    </s-grid>
  );
}

export default function SplitTestPage() {
  const { test, a, b, results, currency, daysRunning } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const money = (n: number) => formatMoney(n, currency);
  const busy = (intent: string) => (fetcher.state !== "idle" && fetcher.formData?.get("intent") === intent ? { loading: true } : {});
  const send = (data: Record<string, string>) => fetcher.submit(data, { method: "post" });

  useEffect(() => {
    if (fetcher.data?.message) shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  const holdout = test.type === "HOLDOUT";
  const bName = holdout ? "Holdout (no offer)" : "Variant B";
  const metric = test.metric as Metric;
  const fmtMetric = (v: number) => (metric === "RPV" ? money(v) : `${v.toFixed(2)}%`);
  const days = daysRunning;
  const status = test.status as keyof typeof STATUS_TEXT;

  return (
    <s-page heading={test.name}>
      <s-link slot="breadcrumb-actions" href="/app/strategies">
        Strategies
      </s-link>
      <s-button slot="secondary-actions" tone="critical" commandFor="delete-test" command="--show">
        Delete test
      </s-button>

      {!a ? (
        <s-banner tone="warning" heading="The original strategy was deleted">
          End or delete this test.
        </s-banner>
      ) : null}

      {status === "DRAFT" ? (
        <s-section heading="Set up Variant B">
          <s-stack gap="base">
            <s-text color="subdued">
              Variant B is a copy of &quot;{a?.title}&quot;. Change what you want to test - product, discount, texts - then launch.
              Customers don&apos;t see Variant B until the test runs.
            </s-text>
            {b && !b.ready ? <s-banner tone="warning">Variant B has no product to offer yet.</s-banner> : null}
            <s-stack direction="inline" gap="small">
              {b ? <s-button onClick={() => navigate(`/app/strategies/${b.id}`)}>Edit Variant B</s-button> : null}
              <s-button variant="primary" disabled={!b?.ready || !a} onClick={() => send({ intent: "launch" })} {...busy("launch")}>
                Launch test
              </s-button>
            </s-stack>
          </s-stack>
        </s-section>
      ) : null}

      {results ? (
        <>
          <s-section heading="Results">
            <s-stack gap="base">
              <s-table>
                <s-table-header-row>
                  <s-table-header listSlot="primary">Group</s-table-header>
                  <s-table-header format="numeric">Orders</s-table-header>
                  <s-table-header format="numeric">Upsells</s-table-header>
                  <s-table-header format="numeric" listSlot="secondary">
                    Conversion
                  </s-table-header>
                  <s-table-header format="currency">Revenue</s-table-header>
                  <s-table-header format="currency">Rev. per visitor</s-table-header>
                  <s-table-header format="numeric">AOV increase</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {(
                    [
                      ["A", `Control (A)${a ? ` · ${a.title}` : ""}`, results.control],
                      [holdout ? "HOLDOUT" : "B", bName, results.variant],
                    ] as const
                  ).map(([arm, label, s]) => {
                    const leading = results.leader === arm && !!(results.control.orders || results.variant.orders);
                    return (
                      <s-table-row key={arm}>
                        <s-table-cell>
                          <s-stack direction="inline" gap="small" alignItems="center">
                            <s-text type={leading ? "strong" : undefined}>{label}</s-text>
                            {leading ? <s-badge tone="success">Leading</s-badge> : null}
                          </s-stack>
                        </s-table-cell>
                        <s-table-cell>{s.orders.toLocaleString("en-US")}</s-table-cell>
                        <s-table-cell>{s.accepts.toLocaleString("en-US")}</s-table-cell>
                        <s-table-cell>{s.conversion.toFixed(2)}%</s-table-cell>
                        <s-table-cell>{money(s.revenue)}</s-table-cell>
                        <s-table-cell>{money(s.rpv)}</s-table-cell>
                        <s-table-cell>{s.aovLift.toFixed(2)}%</s-table-cell>
                      </s-table-row>
                    );
                  })}
                </s-table-body>
              </s-table>
              <s-text>
                {METRIC_LABEL[metric]}: {bName} {fmtMetric(results.variant.mean)} vs control {fmtMetric(results.control.mean)} (
                {results.lift >= 0 ? "+" : ""}
                {results.lift.toFixed(1)}%) · {(results.confidence * 100).toFixed(0)}% confidence
              </s-text>
              {results.significant ? (
                <s-banner tone="success" heading={`${results.leader === "A" ? "Control (A)" : bName} wins`}>
                  The difference is significant at 95% confidence.
                </s-banner>
              ) : (
                <s-text color="subdued">
                  {results.ready
                    ? "Enough data, but no significant difference yet."
                    : `A winner can be called after ${MIN_ORDERS_PER_GROUP.toLocaleString("en-US")} orders per group and ${MIN_DAYS} days.`}
                </s-text>
              )}
            </s-stack>
          </s-section>

          {status === "RUNNING" ? (
            <s-section heading="Pick the winner">
              <s-stack gap="base">
                <s-text color="subdued">
                  {holdout
                    ? "Keep the strategy running, or pause it if showing no offer did better."
                    : "Applying Variant B copies its setup onto the original strategy. Variant B is archived either way."}
                </s-text>
                <s-stack direction="inline" gap="small">
                  <s-button onClick={() => send({ intent: "apply", winner: "A" })} {...busy("apply")}>
                    {holdout ? "Keep strategy" : "Keep original (A)"}
                  </s-button>
                  <s-button
                    variant="primary"
                    onClick={() => send({ intent: "apply", winner: holdout ? "HOLDOUT" : "B" })}
                    {...busy("apply")}
                  >
                    {holdout ? "Pause strategy" : "Apply Variant B"}
                  </s-button>
                  <s-button variant="tertiary" onClick={() => send({ intent: "end" })} {...busy("end")}>
                    End without changes
                  </s-button>
                </s-stack>
              </s-stack>
            </s-section>
          ) : null}
        </>
      ) : null}

      <s-section slot="aside" heading="Test">
        <s-stack gap="base">
          <s-stack gap="small">
            <SummaryRow label="Status">
              <s-badge tone={STATUS_TONE[status]}>{STATUS_TEXT[status]}</s-badge>
            </SummaryRow>
            <SummaryRow label="Strategy">{a?.title ?? "—"}</SummaryRow>
            <SummaryRow label="Test type">{holdout ? "Holdout" : "A vs B"}</SummaryRow>
            <SummaryRow label="Traffic">
              {test.split}% / {100 - test.split}%
            </SummaryRow>
            <SummaryRow label="Primary metric">{METRIC_LABEL[metric]}</SummaryRow>
            <SummaryRow label="Winner">
              {test.status === "ENDED"
                ? test.winner === "B"
                  ? "Variant B applied"
                  : test.winner === "HOLDOUT"
                    ? "Holdout (paused)"
                    : test.winner === "A"
                      ? "Original kept"
                      : "None"
                : test.winnerMode === "MANUAL"
                  ? "You pick"
                  : test.winnerMode === "AUTO_SIG"
                    ? "Auto at significance"
                    : `Auto on ${test.winnerDate}`}
            </SummaryRow>
          </s-stack>
          {status === "RUNNING" && results ? (
            <s-stack gap="small-300">
              <s-text color="subdued">
                Day {days} of at least {MIN_DAYS} · {Math.min(results.control.orders, results.variant.orders).toLocaleString("en-US")} /{" "}
                {MIN_ORDERS_PER_GROUP.toLocaleString("en-US")} orders in the smaller group
              </s-text>
              <s-stack direction="inline">
                <s-badge
                  tone={
                    days >= MIN_DAYS && Math.min(results.control.orders, results.variant.orders) >= MIN_ORDERS_PER_GROUP
                      ? "success"
                      : "info"
                  }
                >
                  {Math.min(100, Math.round((Math.min(results.control.orders, results.variant.orders) / MIN_ORDERS_PER_GROUP) * 100))}% of
                  the orders needed
                </s-badge>
              </s-stack>
            </s-stack>
          ) : null}
          {test.hypothesis ? (
            <s-stack gap="small-300">
              <s-text type="strong">Hypothesis</s-text>
              <s-text color="subdued">{test.hypothesis}</s-text>
            </s-stack>
          ) : null}
        </s-stack>
      </s-section>

      <s-modal id="delete-test" heading="Delete this split test?">
        <s-text>
          {test.status === "ENDED"
            ? "The results are removed. Your strategies stay as they are."
            : "The test stops and Variant B is deleted. The original strategy keeps running."}
        </s-text>
        <s-button slot="primary-action" variant="primary" tone="critical" onClick={() => send({ intent: "delete" })} {...busy("delete")}>
          Delete
        </s-button>
        <s-button slot="secondary-actions" commandFor="delete-test" command="--hide">
          Cancel
        </s-button>
      </s-modal>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
