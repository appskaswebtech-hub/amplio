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
  parseFreeShipping,
  type FreeShipping,
  type Threshold,
} from "../lib/free-shipping";
import {
  GeneralCard as SettingsCard,
  ThemeSettingsHeading as SettingsHeading,
  SettingsButton,
  SettingsNotice,
  SettingsText,
  GENERAL_STYLE,
  POST_STYLE,
} from "../components/settings-theme";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  let countries: string[] = [];
  let currencies: string[] = [];
  let shopCurrency = "USD";
  try {
    const res = await admin.graphql(`#graphql
      query SettingsCheckoutShop {
        shop { currencyCode shipsToCountries currencySettings(first: 50) { nodes { currencyCode enabled } } }
      }`);
    const shop = (await res.json()).data?.shop;
    shopCurrency = shop?.currencyCode ?? "USD";
    countries = ((shop?.shipsToCountries ?? []) as string[]).filter(
      (c) => c !== "REST_OF_WORLD",
    );
    currencies = (
      (shop?.currencySettings?.nodes ?? []) as {
        currencyCode: string;
        enabled: boolean;
      }[]
    )
      .filter((c) => c.enabled)
      .map((c) => c.currencyCode);
  } catch (e) {
    console.error("checkout settings shop query failed", e);
  }
  if (!currencies.includes(shopCurrency)) currencies.unshift(shopCurrency);
  return {
    countries,
    currencies,
    shopCurrency,
    freeShipping: parseFreeShipping(s.freeShipping),
    autoRefundShipping: s.autoRefundShipping,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const raw = parseFreeShipping(String(fd.get("freeShipping") ?? "{}"));
  const clean = (rows: Threshold[], re: RegExp) => {
    const seen = new Set<string>();
    return rows
      .map((r) => ({
        code: r.code.toUpperCase(),
        threshold: Math.max(0, Math.round(r.threshold * 100) / 100),
      }))
      .filter((r) => re.test(r.code) && !seen.has(r.code) && seen.add(r.code))
      .slice(0, 100);
  };
  const value: FreeShipping = {
    countries: clean(raw.countries, /^[A-Z]{2}$/),
    currencies: clean(raw.currencies, /^[A-Z]{3}$/),
    hidden: [
      ...new Set(
        raw.hidden
          .map((c) => c.toUpperCase())
          .filter((c) => /^[A-Z]{2}$/.test(c)),
      ),
    ].slice(0, 100),
  };
  await updateSettings(session.shop, {
    freeShipping: JSON.stringify(value),
    autoRefundShipping: fd.get("autoRefundShipping") === "on",
  });
  return { ok: true, message: "Free shipping bar saved" };
};

/** A blank row the merchant still has to fill in. */
type Row = { code: string; threshold: string };

const STYLE = `
.pp-fs-row { display:grid; grid-template-columns:1fr 110px auto; gap:8px; align-items:center; }
.pp-fs-head { display:grid; grid-template-columns:1fr 110px auto; gap:8px; font-size:12px; font-weight:550; color:#616161; }
.pp-fs-row select, .pp-fs-row input { font:inherit; font-size:13px; height:34px; border:1px solid #8a8a8a; border-radius:8px; padding:0 10px; background:#fff; color:#303030; min-width:0; }
.pp-fs-row select:focus-visible, .pp-fs-row input:focus-visible { outline:2px solid #005bd3; outline-offset:1px; }
.gs-checkout-page .pp-fs-head { grid-template-columns:minmax(0,1fr) 125px 86px; color:#425778; font-size:13px; font-weight:700; padding:0 3px; }
.gs-checkout-page .pp-fs-row { grid-template-columns:minmax(0,1fr) 125px 86px; gap:10px; padding:10px; border:1px solid #dce5f7; border-radius:13px; background:linear-gradient(110deg,#fbfdff,#f3f7ff); }
.gs-checkout-page .pp-fs-row select,.gs-checkout-page .pp-fs-row input { width:100%; min-width:0; height:39px; border:1px solid #b6c7e5; border-radius:10px; padding:0 11px; color:#152448; background:linear-gradient(#fff,#fbfdff); box-shadow:0 2px 3px #354a9e0b; font:14px/1.4 Inter,sans-serif; }.gs-checkout-page .pp-fs-row input::placeholder { color:#71809b; opacity:1; }
.gs-checkout-page .pp-fs-row select:focus-visible,.gs-checkout-page .pp-fs-row input:focus-visible { outline:2px solid #0751ff; outline-offset:2px; }.gs-checkout-page .pp-fs-row .gs-post-button { min-height:37px; padding:8px 11px; border-color:#e0cddd; color:#a62d51; background:linear-gradient(#fff,#fff6f9); box-shadow:0 2px 3px #9346600b; }
.gs-checkout-refund { display:flex; align-items:flex-start; gap:12px; padding:13px; border:1px solid #dbe5ff; border-radius:13px; background:linear-gradient(110deg,#f4f8ff,#eaf1ff); color:#18284c; font-size:14px; line-height:1.5; font-weight:600; cursor:pointer; }.gs-checkout-refund input { flex:none; width:20px; height:20px; margin:1px 0 0; accent-color:#0751ff; cursor:pointer; }.gs-checkout-refund:has(input:checked) { border-color:#c7d8ff; background:linear-gradient(110deg,#eaf3ff,#e0eaff); }.gs-checkout-refund:has(input:focus-visible) { outline:2px solid #0751ff; outline-offset:2px; }
.gs-checkout-page .gs-card-heading h2 { max-width:100%; line-height:1.35; }.gs-checkout-page .gs-heading { margin-bottom:8px; }.gs-checkout-page>.gs-wave { z-index:-1; }.gs-checkout-page .gs-post-notice { font-size:13px; }
@media(max-width:950px) { .gs-checkout-page .pp-fs-head,.gs-checkout-page .pp-fs-row { grid-template-columns:minmax(0,1fr) 100px 76px; gap:8px; }.gs-checkout-page .pp-fs-row { padding:8px; }.gs-checkout-page .pp-fs-row select,.gs-checkout-page .pp-fs-row input { font-size:13px; padding:0 8px; } }
@media(max-width:460px) { .gs-checkout-page .pp-fs-row { grid-template-columns:minmax(0,1fr) 90px; }.gs-checkout-page .pp-fs-row .gs-post-button { grid-column:1/-1; justify-self:end; min-height:32px; }.gs-checkout-page .pp-fs-head { grid-template-columns:minmax(0,1fr) 90px; }.gs-checkout-page .pp-fs-head>span:last-child { display:none; }.gs-checkout-refund { padding:10px; gap:9px; font-size:13px; } }

`;

function ThresholdRows({
  label,
  options,
  optionLabel,
  rows,
  setRows,
  placeholder,
  addLabel,
  withThreshold = true,
}: {
  label: string;
  options: string[];
  optionLabel: (code: string) => string;
  rows: Row[];
  setRows: (r: Row[]) => void;
  placeholder: string;
  addLabel: string;
  withThreshold?: boolean;
}) {
  const used = new Set(rows.map((r) => r.code));
  return (
    <s-stack gap="small">
      {rows.length ? (
        <div
          className="pp-fs-head"
          style={
            withThreshold ? undefined : { gridTemplateColumns: "1fr auto" }
          }
        >
          <span>{label}</span>
          {withThreshold ? <span>Threshold</span> : null}
          <span />
        </div>
      ) : (
        <span className="pp-fs-head">
          <span>{label}</span>
        </span>
      )}
      {rows.map((r, i) => (
        <div
          className="pp-fs-row"
          key={i}
          style={
            withThreshold ? undefined : { gridTemplateColumns: "1fr auto" }
          }
        >
          <select
            aria-label={label}
            value={r.code}
            onChange={(e) =>
              setRows(
                rows.map((x, j) =>
                  j === i ? { ...x, code: e.target.value } : x,
                ),
              )
            }
          >
            <option value="">{placeholder}</option>
            {options
              .filter((o) => o === r.code || !used.has(o))
              .map((o) => (
                <option key={o} value={o}>
                  {optionLabel(o)}
                </option>
              ))}
          </select>
          {withThreshold ? (
            <input
              aria-label={`Threshold for ${r.code || "this row"}`}
              inputMode="decimal"
              placeholder="599"
              value={r.threshold}
              onChange={(e) =>
                setRows(
                  rows.map((x, j) =>
                    j === i
                      ? {
                          ...x,
                          threshold: e.target.value.replace(/[^\d.,]/g, ""),
                        }
                      : x,
                  ),
                )
              }
            />
          ) : null}
          <SettingsButton
            onClick={() => setRows(rows.filter((_, j) => j !== i))}
          >
            Remove
          </SettingsButton>
        </div>
      ))}
      <s-stack direction="inline">
        <SettingsButton
          onClick={() => setRows([...rows, { code: "", threshold: "" }])}
        >
          + {addLabel}
        </SettingsButton>
      </s-stack>
    </s-stack>
  );
}

const toRows = (t: Threshold[]): Row[] =>
  t.map((x) => ({ code: x.code, threshold: String(x.threshold) }));
const fromRows = (rows: Row[]): Threshold[] =>
  rows
    .filter((r) => r.code)
    .map((r) => ({
      code: r.code,
      threshold: Number(r.threshold.replace(",", ".")) || 0,
    }));

export default function CheckoutSettings() {
  const d = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const shopify = useAppBridge();
  const [countries, setCountries] = useState<Row[]>(
    toRows(d.freeShipping.countries),
  );
  const [currencies, setCurrencies] = useState<Row[]>(
    toRows(d.freeShipping.currencies),
  );
  const [hidden, setHidden] = useState<Row[]>(
    d.freeShipping.hidden.map((code) => ({ code, threshold: "" })),
  );
  const formRef = useRef<HTMLFormElement>(null);
  const [autoRefund, setAutoRefund] = useState(d.autoRefundShipping);

  useEffect(() => {
    if (result) shopify.toast.show(result.message, { isError: !result.ok });
  }, [result, shopify]);

  const value = JSON.stringify({
    countries: fromRows(countries),
    currencies: fromRows(currencies),
    hidden: hidden.map((h) => h.code).filter(Boolean),
  });
  // What's saved, in the same shape as `value`.
  const saved = JSON.stringify({
    countries: fromRows(toRows(d.freeShipping.countries)),
    currencies: fromRows(toRows(d.freeShipping.currencies)),
    hidden: d.freeShipping.hidden,
  });
  const dirty = value !== saved || autoRefund !== d.autoRefundShipping;

  const region = (code: string) => {
    try {
      return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
    } catch {
      return code;
    }
  };

  function reset() {
    setCountries(toRows(d.freeShipping.countries));
    setCurrencies(toRows(d.freeShipping.currencies));
    setHidden(d.freeShipping.hidden.map((code) => ({ code, threshold: "" })));
    setAutoRefund(d.autoRefundShipping);
  }
  useResyncOnLoad(d, reset);

  return (
    <Form
      method="post"
      ref={formRef}
      className="gs-page gs-post-page gs-checkout-page"
    >
      <StateSaveBar
        id="checkout-save-bar"
        dirty={dirty}
        onSave={() => formRef.current?.requestSubmit()}
        onDiscard={reset}
      />
      <style>{GENERAL_STYLE + POST_STYLE + STYLE}</style>
      <svg
        className="gs-wave"
        viewBox="0 0 900 140"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M-20 140C246 132 285 59 410 86S575 67 671 10 795-13 920-20V140Z"
          fill="#bac6ff"
          opacity=".5"
        />
      </svg>
      <input type="hidden" name="freeShipping" value={value} />
      <s-stack gap="base">
        <SettingsHeading icon="billing">
          Checkout - Free Shipping Bar
        </SettingsHeading>

        <SettingsNotice tone="info">
          Used <SettingsText type="strong">only</SettingsText> when Shopify has
          no native free-shipping rate for the customer&apos;s zone (e.g.
          carrier-calculated rates). Amounts are in the customer&apos;s checkout
          currency, major units (e.g. 599 = 599 {d.shopCurrency}).{" "}
          <SettingsText type="strong">Country</SettingsText> values override{" "}
          <SettingsText type="strong">currency</SettingsText> values.
        </SettingsNotice>

        <SettingsCard
          heading="Refund shipping when a post-purchase add crosses the threshold"
          description="If a customer who paid for shipping adds a product after checkout that pushes their order over the free-shipping threshold, refund the shipping they paid. Reserved when the add is confirmed and issued once at the end of the edit window."
        >
          <label className="gs-checkout-refund">
            <input
              type="checkbox"
              name="autoRefundShipping"
              checked={autoRefund}
              onChange={(event) => setAutoRefund(event.currentTarget.checked)}
            />
            <span>
              Auto-refund shipping when an add crosses the free-shipping
              threshold
            </span>
          </label>
          <SettingsText color="subdued">
            Store credit automatically falls back to the original payment method
            when store credit is not enabled on the shop.
          </SettingsText>
        </SettingsCard>

        <SettingsCard
          heading="By country (overrides)"
          description="The order total a customer must reach to earn free shipping, per country. Set 0 if a country never pays for shipping - that hides the bar and the upsell there."
        >
          <ThresholdRows
            label="Country"
            options={d.countries}
            optionLabel={(c) => `${region(c)} (${c})`}
            rows={countries}
            setRows={setCountries}
            placeholder="Select country…"
            addLabel="Add country"
          />
        </SettingsCard>

        <SettingsCard
          heading="By currency (defaults)"
          description="Fallback thresholds per checkout currency, used when no country override matches. Set 0 for no fallback."
        >
          <ThresholdRows
            label="Currency"
            options={d.currencies}
            optionLabel={(c) => c}
            rows={currencies}
            setRows={setCurrencies}
            placeholder="Select currency…"
            addLabel="Add currency"
          />
        </SettingsCard>

        <SettingsCard
          heading="Hidden markets"
          description="Countries with no free shipping. The bar and free-shipping upsell are hidden entirely for these markets - they do not fall back to the currency default, so customers are never promised free shipping they can't get."
        >
          <ThresholdRows
            label="Country"
            options={d.countries}
            optionLabel={(c) => `${region(c)} (${c})`}
            rows={hidden}
            setRows={setHidden}
            placeholder="Select country…"
            addLabel="Add hidden market"
            withThreshold={false}
          />
        </SettingsCard>
      </s-stack>
    </Form>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
