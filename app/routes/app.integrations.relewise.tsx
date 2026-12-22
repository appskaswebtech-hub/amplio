import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { deleteIntegration, getIntegrationData, saveIntegrationData } from "../lib/integrations.server";
import { cleanServerUrl, testRelewise } from "../lib/integration-checks.server";
import {
  HowItWorksCard,
  INTEGRATION_CSS,
  IntegrationBadge,
  SectionCard,
} from "../components/integration-layout";

/**
 * Integrations → Relewise (like the reference): the dataset's Server URL, id, API key,
 * language and currency, used by the Relewise Recommendations module
 * (strategy-rules.server.ts, RELEWISE).
 */

/** Shown instead of the saved API key, which never leaves the server. */
const MASK = "••••••••••••••••";
const DEFAULT_SERVER = "https://api.relewise.com";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const r = await getIntegrationData(session.shop, "relewise");
  return {
    serverUrl: r.serverUrl || DEFAULT_SERVER,
    datasetId: r.datasetId ?? "",
    hasKey: !!r.apiKey,
    language: r.language ?? "",
    currency: r.currency ?? "",
    connected: !!(r.serverUrl && r.datasetId && r.apiKey),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const saved = await getIntegrationData(session.shop, "relewise");
  const typedKey = String(fd.get("apiKey") ?? "").trim();
  const settings = {
    serverUrl: cleanServerUrl(String(fd.get("serverUrl") ?? "")),
    datasetId: String(fd.get("datasetId") ?? "").trim().slice(0, 100),
    apiKey: typedKey === MASK ? (saved.apiKey ?? "") : typedKey.slice(0, 300),
    language: String(fd.get("language") ?? "").trim().toLowerCase().slice(0, 2),
    currency: String(fd.get("currency") ?? "").trim().toUpperCase().slice(0, 3),
  };

  if (fd.get("intent") === "test") return testRelewise(settings);

  if (!settings.datasetId && !settings.apiKey) {
    await deleteIntegration(session.shop, "relewise");
    return { ok: true, message: "Relewise disconnected" };
  }
  if (!settings.serverUrl) return { ok: false, message: "Enter the Server URL (it starts with https://)." };
  if (settings.language && !/^[a-z]{2}$/.test(settings.language))
    return { ok: false, message: "Use a two-letter language code, e.g. da." };
  if (settings.currency && !/^[A-Z]{3}$/.test(settings.currency))
    return { ok: false, message: "Use a three-letter currency code, e.g. DKK." };
  await saveIntegrationData(session.shop, "relewise", settings);
  return settings.datasetId && settings.apiKey
    ? { ok: true, message: "Relewise connected" }
    : { ok: false, message: "Saved. Still missing: the dataset id and API key are both needed." };
};

const HOW_IT_WORKS = [
  "We send Relewise only the product IDs from the order, as an anonymous user — no customer name, email or address.",
  "Relewise answers with recommended products. We check every one before showing it: in stock, published to your online store, not hidden by your rules, and not already in the order.",
  "Your strategy's discount applies as usual.",
  "If Relewise is slow or down, the module simply shows nothing — the rest of the page is unaffected.",
  "Answers are cached for 10 minutes per order.",
  "The module can only show products whose Relewise product id is the Shopify product id. Test connection shows sample ids so you can check.",
];

export default function RelewiseIntegration() {
  const d = useLoaderData<typeof loader>();
  const save = useFetcher<typeof action>();
  const test = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const initial = {
    serverUrl: d.serverUrl,
    datasetId: d.datasetId,
    apiKey: d.hasKey ? MASK : "",
    language: d.language,
    currency: d.currency,
  };
  const [v, setV] = useState(initial);
  const changed = JSON.stringify(v) !== JSON.stringify(initial);
  const ready = !!(v.serverUrl.trim() && v.datasetId.trim() && v.apiKey.trim());
  const set = (k: keyof typeof v) => (e: Event) =>
    setV((p) => ({ ...p, [k]: (e.currentTarget as HTMLInputElement).value }));

  useEffect(() => {
    if (save.data?.message) shopify.toast.show(save.data.message, { isError: !save.data.ok });
  }, [save.data, shopify]);
  useEffect(() => {
    if (test.data?.message) shopify.toast.show(test.data.message, { isError: !test.data.ok });
  }, [test.data, shopify]);

  return (
    <s-page heading="Relewise">
      <s-link slot="breadcrumb-actions" href="/app/integrations">
        Integrations
      </s-link>
      <style>{INTEGRATION_CSS}</style>
      <s-stack gap="base">
        <SectionCard
          heading="Connection"
          badge={<IntegrationBadge connected={d.connected} />}
          text="Connect your Relewise dataset so the Relewise Recommendations module can pick what to offer after checkout."
        >
          <s-stack gap="base">
            <s-text-field
              label="Server URL"
              placeholder={DEFAULT_SERVER}
              autocomplete="off"
              value={v.serverUrl}
              details="The Server URL shown on the API Credentials page for your dataset — host only, no path."
              onInput={set("serverUrl")}
            />
            <s-text-field
              label="Dataset id"
              placeholder="00000000-0000-0000-0000-000000000000"
              autocomplete="off"
              value={v.datasetId}
              details="My Relewise → Administration → API Credentials."
              onInput={set("datasetId")}
            />
            <s-password-field
              label="API key"
              placeholder="Paste your Relewise API key"
              autocomplete="off"
              value={v.apiKey}
              details="Needs permission to read product recommendations only. Leave the field as it is to keep the saved key."
              onInput={set("apiKey")}
            />
            <s-grid gridTemplateColumns="minmax(0, 1fr) minmax(0, 1fr)" gap="base">
              <s-text-field
                label="Language"
                placeholder="da"
                autocomplete="off"
                value={v.language}
                details="Two-letter code your Relewise dataset is set up with, e.g. da."
                onInput={set("language")}
              />
              <s-text-field
                label="Currency"
                placeholder="DKK"
                autocomplete="off"
                value={v.currency}
                details="Three-letter code your Relewise dataset is set up with, e.g. DKK."
                onInput={set("currency")}
              />
            </s-grid>
            <s-stack direction="inline" gap="small">
              <s-button
                variant="primary"
                disabled={!changed || save.state !== "idle"}
                {...(save.state !== "idle" ? { loading: true } : {})}
                onClick={() => save.submit({ intent: "save", ...v }, { method: "post" })}
              >
                Save
              </s-button>
              <s-button
                disabled={!ready || test.state !== "idle"}
                {...(test.state !== "idle" ? { loading: true } : {})}
                onClick={() => test.submit({ intent: "test", ...v }, { method: "post" })}
              >
                Test connection
              </s-button>
            </s-stack>
          </s-stack>
        </SectionCard>
        <HowItWorksCard text="What is sent to Relewise, and what we still check ourselves." bullets={HOW_IT_WORKS} />
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
