import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useActionData, useFetcher, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { SECRET_MASK, integrationByKey } from "../lib/integrations";
import { deleteIntegration, getIntegrationData, saveIntegrationData } from "../lib/integrations.server";
import { canTest, newWebhookSecret, splitPair, testCarrier } from "../lib/carrier-checks.server";
import { FaqList, IntegrationHeading, IntegrationLayout } from "../components/integration-layout";

/**
 * Integrations → a provider without its own page (the carriers: PostNord, GLS, Bring,
 * DAO, Budbee, Homerunner; and Heyloyalty, coming soon), like the reference:
 * Navigation (Connection, Webhook for Homerunner, FAQ). The content comes from the
 * catalog (lib/integrations.ts); credentials are saved encrypted, secrets never shown again.
 */

function providerOr404(key: string | undefined) {
  const def = integrationByKey(key ?? "");
  if (!def) throw new Response("Not found", { status: 404 });
  return def;
}

/** Fields entered as "username:password" (or "Kundeid:Kode"). */
const PAIR_FIELDS: Record<string, string> = {
  gls: "username:password",
  budbee: "username:password",
  dao: "Kundeid:Kode",
};

const webhookUrl = (provider: string, secret: string) =>
  `${(process.env.SHOPIFY_APP_URL ?? "").replace(/\/+$/, "")}/webhooks/${provider}/${secret}`;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const def = providerOr404(params.provider);
  if (def.href) throw redirect(def.href); // Klaviyo, Slack, Clerk.io… have their own pages
  const data = await getIntegrationData(session.shop, def.key);
  const hasCreds = def.fields.length > 0 && def.fields.every((f) => !!data[f.key]);
  // Rows saved before the Enable switch existed count as on.
  const enabled = data.enabled == null ? hasCreds : data.enabled === "1";
  return {
    key: def.key,
    // Secrets never go to the browser: the mask stands in for a saved one.
    values: Object.fromEntries(
      def.fields.map((f) => [f.key, data[f.key] ? (f.secret ? SECRET_MASK : data[f.key]) : ""]),
    ),
    extras: Object.fromEntries((def.extras ?? []).map((e) => [e.key, data[e.key] === "1"])),
    hasCreds,
    enabled,
    testable: canTest(def.key),
    webhookUrl: def.webhook && enabled && hasCreds && data.webhookSecret ? webhookUrl(def.key, data.webhookSecret) : null,
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const def = providerOr404(params.provider);
  if (def.status === "soon" || def.href)
    return { ok: false, message: `${def.name} can't be connected here yet` };
  const fd = await request.formData();
  const saved = await getIntegrationData(session.shop, def.key);
  const values: Record<string, string> = {};
  for (const f of def.fields) {
    const typed = String(fd.get(f.key) ?? "").trim().slice(0, 500);
    values[f.key] = f.secret && typed === SECRET_MASK ? (saved[f.key] ?? "") : typed;
  }

  if (fd.get("intent") === "test") return testCarrier(def.key, values, session.shop);

  if (def.fields.every((f) => !values[f.key])) {
    await deleteIntegration(session.shop, def.key);
    return { ok: true, message: saved[def.fields[0]?.key ?? ""] ? `${def.name} disconnected` : "Saved" };
  }
  const pair = PAIR_FIELDS[def.key];
  if (pair && values.apiKey && !splitPair(values.apiKey))
    return { ok: false, message: `Enter the ${def.name} credentials as ${pair}.` };

  const enabled = fd.get("enabled") === "on";
  const next: Record<string, string> = { ...values, enabled: enabled ? "1" : "" };
  for (const e of def.extras ?? []) next[e.key] = fd.get(e.key) === "on" ? "1" : "";
  if (def.webhook) next.webhookSecret = saved.webhookSecret || (enabled ? newWebhookSecret() : "");
  await saveIntegrationData(session.shop, def.key, next);

  const missing = def.fields.filter((f) => !values[f.key]).map((f) => f.label);
  if (missing.length) return { ok: false, message: `Saved. Still missing: ${missing.join(", ")}` };
  return { ok: true, message: enabled ? `${def.name} connected` : `${def.name} saved (turned off)` };
};

type Tab = "connection" | "webhook" | "faq";

export default function IntegrationPage() {
  const d = useLoaderData<typeof loader>();
  const def = integrationByKey(d.key)!;
  const actionData = useActionData<typeof action>();
  const testFetcher = useFetcher<typeof action>();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const [tab, setTab] = useState<Tab>("connection");
  const soon = def.status === "soon";
  const single = def.fields.length === 1;

  useEffect(() => {
    if (actionData?.message) shopify.toast.show(actionData.message, { isError: !actionData.ok });
  }, [actionData, shopify]);
  useEffect(() => {
    if (testFetcher.data?.message)
      shopify.toast.show(testFetcher.data.message, { isError: !testFetcher.data.ok });
  }, [testFetcher.data, shopify]);

  const tabs: { id: Tab; label: string }[] = [
    { id: "connection", label: "Connection" },
    ...(def.webhook ? [{ id: "webhook" as const, label: "Webhook" }] : []),
    { id: "faq", label: "FAQ" },
  ];

  function test() {
    const formEl = document.getElementById("integration-form") as HTMLFormElement | null;
    const fd = formEl ? new FormData(formEl) : new FormData();
    fd.set("intent", "test");
    testFetcher.submit(fd, { method: "post" });
  }

  const badge = soon ? (
    <s-badge icon="clock">Coming soon</s-badge>
  ) : d.hasCreds && d.enabled ? (
    <s-badge tone="success">Connected</s-badge>
  ) : d.hasCreds ? (
    <s-badge>Turned off</s-badge>
  ) : (
    <s-badge tone="warning">Not connected</s-badge>
  );

  const field = (f: (typeof def.fields)[number]) => (
    <s-text-field
      key={f.key}
      name={f.key}
      label={f.label}
      placeholder={f.placeholder}
      details={f.help}
      defaultValue={d.values[f.key] ?? ""}
      autocomplete="off"
      {...(soon ? { disabled: true } : {})}
    />
  );
  const testButton = d.testable ? (
    <s-button
      onClick={test}
      {...(soon ? { disabled: true } : {})}
      {...(testFetcher.state !== "idle" ? { loading: true } : {})}
    >
      Test Connection
    </s-button>
  ) : null;

  return (
    <s-page heading={`${def.name} Integration`}>
      <s-link slot="breadcrumb-actions" href="/app/integrations">
        Integrations
      </s-link>
      <style>{PROVIDER_CSS}</style>

      <IntegrationLayout title={`${def.name} Integration`} badge={badge} tabs={tabs} tab={tab} onTab={setTab}>
        {/* The Connection form stays mounted (hidden on other tabs), so unsaved changes keep the save bar. */}
        <div hidden={tab !== "connection"}>
          <s-stack gap="base">
            <IntegrationHeading heading={`${def.name} Connection`} text={def.howTo} />
            {soon ? (
              <s-banner tone="info">{def.name} is coming soon. You will be able to connect it here.</s-banner>
            ) : null}
            <Form method="post" id="integration-form" data-save-bar data-discard-confirmation>
              <s-stack gap="base">
                <s-checkbox
                  name="enabled"
                  label={`Enable ${def.name} integration`}
                  defaultChecked={d.enabled}
                  {...(soon ? { disabled: true } : {})}
                />
                {(def.extras ?? []).map((e) => (
                  <s-checkbox
                    key={e.key}
                    name={e.key}
                    label={e.label}
                    details={e.help}
                    defaultChecked={d.extras[e.key]}
                    {...(soon ? { disabled: true } : {})}
                  />
                ))}
                {single ? (
                  <div className="pv-row">
                    <s-grid gridTemplateColumns={testButton ? "minmax(0, 1fr) auto" : "minmax(0, 1fr)"} gap="small" alignItems="end">
                      {field(def.fields[0])}
                      {testButton}
                    </s-grid>
                  </div>
                ) : (
                  <div className="pv-fields">
                    <s-stack gap="base">
                      {def.fields.map(field)}
                      {testButton ? <s-stack direction="inline">{testButton}</s-stack> : null}
                    </s-stack>
                  </div>
                )}
                {navigation.state === "submitting" ? <s-spinner accessibilityLabel="Saving" /> : null}
              </s-stack>
            </Form>
          </s-stack>
        </div>

        {tab === "webhook" ? (
          <s-stack gap="base">
            <IntegrationHeading
              heading={`Real-time tracking via ${def.name} webhook`}
              text={`${def.name} can push tracking events to us in real time instead of waiting for our regular polling cycle. Email ${def.name} support with the URL below and ask them to register the tracking webhook on your account. Until that's done, tracking falls back to checking every 30-60 minutes once live tracking is switched on.`}
            />
            {d.webhookUrl ? (
              <s-stack gap="small">
                <div className="pv-row">
                  <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="small" alignItems="end">
                    <s-text-field label="Webhook URL" value={d.webhookUrl} readOnly />
                    <s-button
                      icon="clipboard"
                      onClick={() => {
                        void navigator.clipboard?.writeText(d.webhookUrl!);
                        shopify.toast.show("Webhook URL copied");
                      }}
                    >
                      Copy
                    </s-button>
                  </s-grid>
                </div>
                <s-text color="subdued">Keep this URL private. Events sent to it are used once live tracking is switched on.</s-text>
              </s-stack>
            ) : (
              <s-banner tone="info">Enable the integration on the Connection tab and save to generate your webhook URL.</s-banner>
            )}
          </s-stack>
        ) : null}

        {tab === "faq" ? (
          <s-stack gap="small">
            <IntegrationHeading
              heading="Frequently Asked Questions"
              text={`Common questions about the ${def.name} integration.`}
            />
            {def.faq.length ? <FaqList items={def.faq} /> : <s-text color="subdued">No questions yet.</s-text>}
          </s-stack>
        ) : null}
      </IntegrationLayout>
    </s-page>
  );
}

/** One field with Test Connection beside it, or several stacked fields, at a comfortable width. */
const PROVIDER_CSS = `
.pv-row{max-width:560px}
.pv-fields{max-width:480px}
`;

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
