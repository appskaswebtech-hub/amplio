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
import {
  GeneralCard as SettingsCard,
  ThemeSettingsHeading as SettingsHeading,
  SettingsText,
  SettingsNotice,
  SettingsButton,
  SettingsWave,
  GENERAL_STYLE,
  POST_STYLE,
} from "../components/settings-theme";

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

const STYLE = `
.pp-cost { width:100%; border-collapse:collapse; font-size:13px; }
.pp-cost th { text-align:left; font-weight:550; padding:10px 12px; border-bottom:1px solid #e3e3e3; vertical-align:bottom; }
.pp-cost td { padding:6px 12px; border-bottom:1px solid #ebebeb; vertical-align:middle; }
.pp-cost .c { text-align:center; }
.pp-cost .r { text-align:right; }
.pp-cost input[type="number"] { font:inherit; width:100%; max-width:110px; height:30px; border:1px solid #8a8a8a; border-radius:8px; padding:0 8px; box-sizing:border-box; }
.pp-cost input[type="checkbox"] { width:16px; height:16px; accent-color:#005bd3; }
.pp-cost input:focus-visible { outline:2px solid #005bd3; outline-offset:1px; }
.pp-cost .off td:first-child { color:#8a8a8a; }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .pp-cost th, :root:where(:not([data-theme="light"])) .pp-cost td { border-color:#333; }
}
.gs-cost-scroll { overflow-x:auto; border:1px solid #d7e2f9; border-radius:14px; background:#fff; }.gs-analytics-settings .pp-cost { border-collapse:separate; border-spacing:0; font-size:13px; min-width:520px; }.gs-analytics-settings .pp-cost th { padding:12px; border-bottom:1px solid #cbdaf7; background:linear-gradient(#eef4ff,#e2ecff); color:#153366; font-weight:750; font-size:12px; white-space:nowrap; }.gs-analytics-settings .pp-cost td { padding:9px 12px; border-bottom:1px solid #e5ecfb; color:#283b60; }.gs-analytics-settings .pp-cost tbody tr:last-child td { border-bottom:0; }.gs-analytics-settings .pp-cost tbody tr:nth-child(even) { background:#f6f9ff; }.gs-analytics-settings .pp-cost .off { background:#f7f9fc; }.gs-analytics-settings .pp-cost .off td:first-child { color:#7c89a2; }.gs-analytics-settings .pp-cost input[type="number"] { height:36px; max-width:105px; border:1px solid #b6c7e5; border-radius:10px; padding:0 10px; background:linear-gradient(#fff,#fbfdff); color:#14284b; text-align:right; box-shadow:0 2px 3px #354a9e08; }.gs-analytics-settings .pp-cost input[type="checkbox"] { width:19px; height:19px; accent-color:#0751ff; cursor:pointer; }.gs-analytics-settings .pp-cost input:focus-visible { outline:2px solid #0751ff; outline-offset:2px; }

`;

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
    <Form
      method="post"
      ref={formRef}
      className="gs-page gs-post-page gs-analytics-settings"
    >
      <StateSaveBar
        id="analytics-save-bar"
        dirty={dirty}
        onSave={() => formRef.current?.requestSubmit()}
        onDiscard={() => setCosts(d.costs)}
      />
      <style>{GENERAL_STYLE + POST_STYLE + STYLE}</style>
      <SettingsWave />
      <input type="hidden" name="supportCosts" value={value} />
      <s-stack gap="base">
        <SettingsHeading icon="bars">Analytics</SettingsHeading>
        <SettingsCard
          heading="Support savings per edit type"
          description="Each self-service edit replaces an action a support agent would otherwise perform manually, saving your team time and money. Set the estimated minutes and cost per edit type. This counts agent labor only - a product addition's revenue is tracked separately under Upsell Revenue, so including it here is not a double-count. Turn off any type you don't consider a genuine support deflection."
        >
          <SettingsNotice tone="info">
            Costs are in your store currency ({d.currency}). A support ticket
            typically costs the price of a few minutes of agent time; set it to
            your fully-loaded agent cost (labor + overhead) per edit.
          </SettingsNotice>

          <div className="gs-cost-scroll">
            <table className="pp-cost">
              <thead>
                <tr>
                  <th>Edit type</th>
                  <th className="c">Counts as support</th>
                  <th className="r">Minutes</th>
                  <th className="r">Cost ({symbol})</th>
                </tr>
              </thead>
              <tbody>
                {EDIT_TYPE_KEYS.map((k) => {
                  const t = costs.types[k];
                  return (
                    <tr key={k} className={t.on ? "" : "off"}>
                      <td>{EDIT_TYPE_LABEL[k]}</td>
                      <td className="c">
                        <input
                          type="checkbox"
                          aria-label={`${EDIT_TYPE_LABEL[k]} counts as support`}
                          checked={t.on}
                          onChange={(e) => setType(k, { on: e.target.checked })}
                        />
                      </td>
                      <td className="r">
                        <input
                          type="number"
                          min={0}
                          max={600}
                          aria-label={`${EDIT_TYPE_LABEL[k]} minutes`}
                          value={t.minutes}
                          onChange={(e) =>
                            setType(k, { minutes: num(e.target.value) })
                          }
                        />
                      </td>
                      <td className="r">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          aria-label={`${EDIT_TYPE_LABEL[k]} cost`}
                          value={t.cost}
                          onChange={(e) =>
                            setType(k, { cost: num(e.target.value) })
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <s-divider />

          <s-stack gap="small-300">
            <SettingsText type="strong">
              WISMO savings (tracking page)
            </SettingsText>
            <SettingsText color="subdued">
              Estimated support tickets deflected when customers self-serve via
              the tracking page: lookups × deflection rate × cost per ticket.
            </SettingsText>
          </s-stack>
          <div className="gs-cost-scroll">
            <table className="pp-cost">
              <tbody>
                <tr>
                  <td>Deflection rate (% of lookups)</td>
                  <td className="r">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      aria-label="Deflection rate in percent"
                      value={costs.wismoRate}
                      onChange={(e) =>
                        setCosts((c) => ({
                          ...c,
                          wismoRate: Math.min(100, num(e.target.value)),
                        }))
                      }
                    />
                  </td>
                </tr>
                <tr>
                  <td>Cost per deflected ticket ({symbol})</td>
                  <td className="r">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label="Cost per deflected ticket"
                      value={costs.wismoCost}
                      onChange={(e) =>
                        setCosts((c) => ({
                          ...c,
                          wismoCost: num(e.target.value),
                        }))
                      }
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <s-stack direction="inline">
            <SettingsButton onClick={() => setCosts(d.defaults)}>
              Reset to defaults
            </SettingsButton>
          </s-stack>
        </SettingsCard>
      </s-stack>
    </Form>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
