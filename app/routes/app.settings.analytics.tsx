import { useEffect, useRef, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { StateSaveBar, useResyncOnLoad } from "../components/state-save-bar";
import { Form, useActionData, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import {
  EDIT_TYPE_KEYS,
  EDIT_TYPE_LABEL,
  defaultSupportCosts,
  parseSupportCosts,
  type SupportCosts,
} from "../lib/support-costs";
import { SettingsCard, SettingsHeading } from "../components/settings-ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [s, res] = await Promise.all([
    getSettings(session.shop),
    admin.graphql(`#graphql
      query SettingsAnalyticsShop { shop { currencyCode } }`),
  ]);
  const currency =
    ((await res.json()).data?.shop?.currencyCode as string) || "USD";
  return {
    currency,
    costs: parseSupportCosts(s.supportCosts, s.supportCostPerEdit),
    defaults: defaultSupportCosts(s.supportCostPerEdit),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  // parseSupportCosts clamps every number and fills anything missing.
  const costs = parseSupportCosts(
    String((await request.formData()).get("supportCosts") ?? "{}"),
    s.supportCostPerEdit,
  );
  await updateSettings(session.shop, { supportCosts: JSON.stringify(costs) });
  return { ok: true, message: "Support savings saved" };
};

export default function AnalyticsSettings() {
  const d = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const shopify = useAppBridge();
  const [costs, setCosts] = useState<SupportCosts>(d.costs);
  const formRef = useRef<HTMLFormElement>(null);
  useResyncOnLoad(d.costs, setCosts);
  const symbol =
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: d.currency,
      currencyDisplay: "narrowSymbol",
    })
      .formatToParts(0)
      .find((p) => p.type === "currency")?.value ?? d.currency;

  useEffect(() => {
    if (result) shopify.toast.show(result.message, { isError: !result.ok });
  }, [result, shopify]);
  const value = JSON.stringify(costs);
  const dirty = value !== JSON.stringify(d.costs);

  const num = (s: string) => {
    const n = Number(s.replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const setType = (
    k: (typeof EDIT_TYPE_KEYS)[number],
    patch: Partial<SupportCosts["types"][typeof k]>,
  ) =>
    setCosts((c) => ({
      ...c,
      types: { ...c.types, [k]: { ...c.types[k], ...patch } },
    }));

  return (
    <Form method="post" ref={formRef}>
      <StateSaveBar
        id="analytics-save-bar"
        dirty={dirty}
        onSave={() => formRef.current?.requestSubmit()}
        onDiscard={() => setCosts(d.costs)}
      />
      <input type="hidden" name="supportCosts" value={value} />
      <s-stack gap="base">
        <SettingsHeading>Analytics</SettingsHeading>
        <SettingsCard
          heading="Support savings per edit type"
          description="Each self-service edit replaces an action a support agent would otherwise perform manually, saving your team time and money. Set the estimated minutes and cost per edit type. This counts agent labor only - a product addition's revenue is tracked separately under Upsell Revenue, so including it here is not a double-count. Turn off any type you don't consider a genuine support deflection."
        >
          <s-banner tone="info">
            Costs are in your store currency ({d.currency}). A support ticket
            typically costs the price of a few minutes of agent time; set it to
            your fully-loaded agent cost (labor + overhead) per edit.
          </s-banner>

          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Edit type</s-table-header>
              <s-table-header>Counts as support</s-table-header>
              <s-table-header format="numeric">Minutes</s-table-header>
              <s-table-header format="numeric">Cost ({symbol})</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {EDIT_TYPE_KEYS.map((k) => {
                const t = costs.types[k];
                return (
                  <s-table-row key={k}>
                    <s-table-cell>
                      <s-text color={t.on ? undefined : "subdued"}>
                        {EDIT_TYPE_LABEL[k]}
                      </s-text>
                    </s-table-cell>
                    <s-table-cell>
                      <s-checkbox
                        accessibilityLabel={`${EDIT_TYPE_LABEL[k]} counts as support`}
                        checked={t.on}
                        onChange={(e) =>
                          setType(k, { on: e.currentTarget.checked })
                        }
                      />
                    </s-table-cell>
                    <s-table-cell>
                      <s-number-field
                        label={`${EDIT_TYPE_LABEL[k]} minutes`}
                        labelAccessibilityVisibility="exclusive"
                        min={0}
                        max={600}
                        value={String(t.minutes)}
                        disabled={!t.on}
                        onInput={(e) =>
                          setType(k, { minutes: num(e.currentTarget.value) })
                        }
                      />
                    </s-table-cell>
                    <s-table-cell>
                      <s-number-field
                        label={`${EDIT_TYPE_LABEL[k]} cost`}
                        labelAccessibilityVisibility="exclusive"
                        min={0}
                        step={0.01}
                        value={String(t.cost)}
                        disabled={!t.on}
                        onInput={(e) =>
                          setType(k, { cost: num(e.currentTarget.value) })
                        }
                      />
                    </s-table-cell>
                  </s-table-row>
                );
              })}
            </s-table-body>
          </s-table>

          <s-divider />

          <s-stack gap="small-300">
            <s-text type="strong">WISMO savings (tracking page)</s-text>
            <s-text color="subdued">
              Estimated support tickets deflected when customers self-serve via
              the tracking page: lookups × deflection rate × cost per ticket.
            </s-text>
          </s-stack>
          <s-query-container>
            <s-grid
              gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr"
              gap="base"
            >
              <s-number-field
                label="Deflection rate (% of lookups)"
                min={0}
                max={100}
                suffix="%"
                value={String(costs.wismoRate)}
                onInput={(e) => {
                  const v = Math.min(100, num(e.currentTarget.value));
                  setCosts((c) => ({ ...c, wismoRate: v }));
                }}
              />
              <s-number-field
                label={`Cost per deflected ticket (${symbol})`}
                min={0}
                step={0.01}
                value={String(costs.wismoCost)}
                onInput={(e) => {
                  const v = num(e.currentTarget.value);
                  setCosts((c) => ({ ...c, wismoCost: v }));
                }}
              />
            </s-grid>
          </s-query-container>
          <s-stack direction="inline">
            <s-button onClick={() => setCosts(d.defaults)}>
              Reset to defaults
            </s-button>
          </s-stack>
        </SettingsCard>
      </s-stack>
    </Form>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
