import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { StateSaveBar, useResyncOnLoad } from "../components/state-save-bar";
import { SettingsCard, SettingsHeading } from "../components/settings-ui";
import { decryptToken, encryptToken } from "../lib/webshipper.server";
import { ADDRESS_TAG, SUPPORTED_REGIONS } from "../lib/address-validation";
import { testGoogleKey } from "../lib/address-validation.server";

/**
 * Settings → Address Validation: check each order's shipping address with Google's
 * Address Validation API (the merchant's own key), once, while the customer can still
 * change it on the thank-you and order status pages.
 */

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  let countries: string[] = [];
  try {
    const parsed = JSON.parse(s.addressValidationCountries || "[]");
    if (Array.isArray(parsed))
      countries = parsed.map(String).filter((c) => (SUPPORTED_REGIONS as readonly string[]).includes(c));
  } catch {
    /* all countries */
  }
  return {
    form: { enabled: s.addressValidationEnabled, tag: s.addressValidationTag, countries },
    hasKey: !!s.googleAddressKey,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const s = await getSettings(shop);
  const typed = String(fd.get("key") ?? "").trim();

  if (fd.get("intent") === "test") {
    const key = typed || (s.googleAddressKey ? decryptToken(s.googleAddressKey) : "");
    if (!key) return { ok: false, message: "Paste your Google API key first" };
    const r = await testGoogleKey(key);
    return r.ok ? { ok: true, message: "The key works: Google checked a sample address" } : { ok: false, message: `Google said: ${r.error}` };
  }

  const enabled = fd.get("enabled") === "true";
  const removeKey = fd.get("removeKey") === "true";
  const storedKey = removeKey ? "" : typed ? encryptToken(typed) : s.googleAddressKey;
  if (enabled && !storedKey) return { ok: false, message: "Add your Google API key before turning address validation on" };
  let countries: string[] = [];
  try {
    const parsed = JSON.parse(String(fd.get("countries") ?? "[]"));
    if (Array.isArray(parsed))
      countries = [...new Set(parsed.map((c) => String(c).toUpperCase()))].filter((c) =>
        (SUPPORTED_REGIONS as readonly string[]).includes(c),
      );
  } catch {
    /* all countries */
  }
  await updateSettings(shop, {
    addressValidationEnabled: enabled,
    addressValidationTag: fd.get("tag") === "true",
    addressValidationCountries: JSON.stringify(countries),
    googleAddressKey: storedKey,
  });
  return { ok: true, message: "Address validation saved" };
};

/** "DK" → "Denmark" in the merchant's language. */
const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames(undefined, { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};

export default function AddressValidationSettings() {
  const d = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const test = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState(d.form);
  const [key, setKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  useResyncOnLoad(d.form, setForm);

  useEffect(() => {
    if (result) shopify.toast.show(result.message, { isError: !result.ok });
  }, [result, shopify]);
  useEffect(() => {
    if (test.data) shopify.toast.show(test.data.message, { isError: !test.data.ok });
  }, [test.data, shopify]);

  const dirty = JSON.stringify(form) !== JSON.stringify(d.form) || !!key || removeKey;
  const all = form.countries.length === 0;
  const toggleCountry = (code: string, on: boolean) =>
    setForm((f) => {
      const base = f.countries.length ? f.countries : [];
      const next = on ? [...base, code] : base.filter((c) => c !== code);
      return { ...f, countries: next };
    });
  const regions = [...SUPPORTED_REGIONS].sort((a, b) => countryName(a).localeCompare(countryName(b)));

  return (
    <Form method="post" ref={formRef}>
      <StateSaveBar
        id="address-validation-save-bar"
        dirty={dirty}
        onSave={() => {
          // The form is read when it's submitted, so the typed key can be cleared right after.
          formRef.current?.requestSubmit();
          setKey("");
          setRemoveKey(false);
        }}
        onDiscard={() => {
          setForm(d.form);
          setKey("");
          setRemoveKey(false);
        }}
      />
      <input type="hidden" name="enabled" value={String(form.enabled)} />
      <input type="hidden" name="tag" value={String(form.tag)} />
      <input type="hidden" name="countries" value={JSON.stringify(form.countries)} />
      <input type="hidden" name="key" value={key} />
      <input type="hidden" name="removeKey" value={String(removeKey)} />
      <s-stack gap="base">
        <SettingsHeading>Address Validation</SettingsHeading>

        <SettingsCard
          heading="Check shipping addresses"
          description="Each order's shipping address is checked once with Google, right after checkout while the customer can still change it. When Google can't fully confirm it, the customer sees a corrected suggestion or is asked to check it on the thank-you and order status pages."
        >
          <s-switch
            label="Check shipping addresses with Google"
            checked={form.enabled}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              setForm((f) => ({ ...f, enabled: on }));
            }}
          />
          <s-checkbox
            label="Tag orders with an unconfirmed address"
            details={`Adds the tag "${ADDRESS_TAG}" until the customer fixes or confirms the address, so you can hold those orders before fulfilment.`}
            checked={form.tag}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              setForm((f) => ({ ...f, tag: on }));
            }}
          />
        </SettingsCard>

        <SettingsCard
          heading="Google API key"
          description="Google bills each address it checks to your Google Cloud account. Amplio checks every order only once, and only for the countries below."
        >
          <s-ordered-list>
            <s-list-item>In the Google Cloud console, open (or create) a project with billing turned on.</s-list-item>
            <s-list-item>Enable the &quot;Address Validation API&quot; (APIs &amp; Services → Library).</s-list-item>
            <s-list-item>
              Create an API key (APIs &amp; Services → Credentials) and restrict it to the Address Validation API.
            </s-list-item>
            <s-list-item>Paste the key here, test it and save.</s-list-item>
          </s-ordered-list>
          <s-password-field
            label="API key"
            placeholder={d.hasKey && !removeKey ? "Saved: paste a new key to replace it" : "AIza…"}
            value={key}
            onInput={(e) => setKey(e.currentTarget.value)}
          />
          <s-stack direction="inline" gap="small">
            <s-button
              loading={test.state !== "idle"}
              disabled={!key && (!d.hasKey || removeKey)}
              onClick={() => test.submit({ intent: "test", key }, { method: "post" })}
            >
              Test key
            </s-button>
            {d.hasKey && !removeKey ? (
              <s-button
                tone="critical"
                variant="tertiary"
                onClick={() => {
                  setRemoveKey(true);
                  setKey("");
                  setForm((f) => ({ ...f, enabled: false }));
                }}
              >
                Remove saved key
              </s-button>
            ) : null}
          </s-stack>
        </SettingsCard>

        <SettingsCard
          heading="Countries"
          description="Only orders shipping to these countries are checked. Google's Address Validation API covers the 40 countries listed here."
        >
          <s-choice-list
            label="Countries to check"
            labelAccessibilityVisibility="exclusive"
            values={[all ? "all" : "some"]}
            onChange={(e) => {
              const v = e.currentTarget.values?.[0];
              setForm((f) => ({ ...f, countries: v === "all" ? [] : f.countries.length ? f.countries : ["DK"] }));
            }}
          >
            <s-choice value="all">All supported countries</s-choice>
            <s-choice value="some">Only the countries I pick</s-choice>
          </s-choice-list>
          {!all ? (
            <s-query-container>
              <s-grid gridTemplateColumns="@container (inline-size > 560px) 1fr 1fr 1fr, 1fr 1fr" gap="small-200">
                {regions.map((code) => (
                  <s-checkbox
                    key={code}
                    label={countryName(code)}
                    checked={form.countries.includes(code)}
                    onChange={(e) => toggleCountry(code, e.currentTarget.checked)}
                  />
                ))}
              </s-grid>
            </s-query-container>
          ) : null}
        </SettingsCard>
      </s-stack>
    </Form>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
