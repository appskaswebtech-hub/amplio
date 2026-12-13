import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  Form,
  redirect,
  useActionData,
  useLoaderData,
  useNavigation,
  useSubmit,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { SECRET_MASK, integrationByKey } from "../lib/integrations";
import {
  deleteIntegration,
  getIntegrationData,
  saveIntegrationData,
} from "../lib/integrations.server";
import { IntegrationLogo } from "../components/integration-logo";

function providerOr404(key: string | undefined) {
  const def = integrationByKey(key ?? "");
  if (!def) throw new Response("Not found", { status: 404 });
  return def;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const def = providerOr404(params.provider);
  if (def.href) throw redirect(def.href); // Slack / Webshipper have their own pages
  const data = await getIntegrationData(session.shop, def.key);
  // Secrets never go to the browser: send the mask instead.
  const values = Object.fromEntries(
    def.fields.map((f) => [
      f.key,
      data[f.key] ? (f.secret ? SECRET_MASK : data[f.key]) : "",
    ]),
  );
  const connected = def.fields.every((f) => !!data[f.key]);
  return { key: def.key, values, connected };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const def = providerOr404(params.provider);
  if (def.status === "soon" || def.href)
    return { ok: false, message: `${def.name} can't be connected here yet` };
  const fd = await request.formData();

  if (fd.get("intent") === "disconnect") {
    await deleteIntegration(session.shop, def.key);
    return { ok: true, message: `${def.name} disconnected` };
  }

  const saved = await getIntegrationData(session.shop, def.key);
  const next: Record<string, string> = {};
  for (const f of def.fields) {
    const typed = String(fd.get(f.key) ?? "").trim();
    next[f.key] =
      f.secret && typed === SECRET_MASK ? (saved[f.key] ?? "") : typed;
  }
  const missing = def.fields.filter((f) => !next[f.key]).map((f) => f.label);
  if (missing.length === def.fields.length) {
    await deleteIntegration(session.shop, def.key);
    return { ok: true, message: "Saved" };
  }
  await saveIntegrationData(session.shop, def.key, next);
  return missing.length
    ? { ok: false, message: `Saved. Still missing: ${missing.join(", ")}` }
    : { ok: true, message: `${def.name} connected` };
};

type Tab = "connection" | "events" | "faq";

export default function IntegrationPage() {
  const { key, values, connected } = useLoaderData<typeof loader>();
  const def = integrationByKey(key)!;
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const submit = useSubmit();
  const shopify = useAppBridge();
  const [tab, setTab] = useState<Tab>("connection");
  const soon = def.status === "soon";
  const busy = navigation.state !== "idle";

  useEffect(() => {
    if (actionData?.message)
      shopify.toast.show(actionData.message, { isError: !actionData.ok });
  }, [actionData, shopify]);

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: "connection", label: "Connection", icon: "connect" },
    { id: "events", label: "Events", icon: "data-table" },
    { id: "faq", label: "FAQ", icon: "question-circle" },
  ];

  function disconnect() {
    const fd = new FormData();
    fd.set("intent", "disconnect");
    submit(fd, { method: "post" });
  }

  return (
    <s-page heading={def.name}>
      <s-link slot="breadcrumb-actions" href="/app/integrations">
        Integrations
      </s-link>

      <s-stack gap="base">
        <s-section padding="base">
          <s-grid
            gridTemplateColumns="auto minmax(0, 1fr) auto"
            gap="base"
            alignItems="center"
          >
            <IntegrationLogo item={def} size={48} />
            <s-stack gap="small-500">
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-heading>{def.name} integration</s-heading>
                {soon ? (
                  <s-badge icon="clock">Coming soon</s-badge>
                ) : connected ? (
                  <s-badge tone="success" icon="status-active">
                    Connected
                  </s-badge>
                ) : (
                  <s-badge>Not connected</s-badge>
                )}
              </s-stack>
              <s-text color="subdued">{def.summary}</s-text>
            </s-stack>
            {connected && !soon ? (
              <s-button
                tone="critical"
                onClick={disconnect}
                {...(busy ? { disabled: true } : {})}
              >
                Disconnect
              </s-button>
            ) : null}
          </s-grid>
        </s-section>

        <s-query-container>
          <s-grid
            gridTemplateColumns="@container (inline-size > 760px) 200px 1fr, 1fr"
            gap="base"
            alignItems="start"
          >
            <s-section padding="base">
              <s-stack gap="small-300">
                <s-text type="strong">Navigation</s-text>
                {tabs.map((t) => (
                  <s-clickable
                    key={t.id}
                    onClick={() => setTab(t.id)}
                    padding="small-200"
                    borderRadius="base"
                    background={tab === t.id ? "strong" : "transparent"}
                  >
                    <s-stack direction="inline" gap="small" alignItems="center">
                      <s-icon type={t.icon as "connect"} />
                      <s-text type={tab === t.id ? "strong" : "generic"}>
                        {t.label}
                      </s-text>
                    </s-stack>
                  </s-clickable>
                ))}
              </s-stack>
            </s-section>

            {tab === "connection" ? (
              <s-section>
                <Form method="post" data-save-bar data-discard-confirmation>
                  <s-stack gap="base">
                    <s-stack gap="small-300">
                      <s-heading>Connection</s-heading>
                      <s-paragraph>{def.howTo}</s-paragraph>
                      <s-text color="subdued">
                        Credentials are stored encrypted. Secret fields are
                        never shown again; clear a field and save to remove it.
                      </s-text>
                    </s-stack>
                    {soon ? (
                      <s-banner tone="info">
                        {def.name} is coming soon. You will be able to connect
                        it here.
                      </s-banner>
                    ) : !def.live ? (
                      <s-banner tone="info">
                        Your credentials are saved now. The {def.name} sync
                        switches on automatically once it is released — no need
                        to connect again.
                      </s-banner>
                    ) : null}
                    {def.fields.map((f) => (
                      <s-text-field
                        key={f.key}
                        name={f.key}
                        label={f.label}
                        placeholder={f.placeholder}
                        details={f.help}
                        defaultValue={values[f.key] ?? ""}
                        autocomplete="off"
                        {...(soon ? { disabled: true } : {})}
                      />
                    ))}
                    {busy ? <s-spinner accessibilityLabel="Saving" /> : null}
                  </s-stack>
                </Form>
              </s-section>
            ) : tab === "events" ? (
              <s-section>
                <s-stack gap="base">
                  <s-heading>Events</s-heading>
                  <s-text color="subdued">
                    What Amplio shares with {def.name} once connected.
                  </s-text>
                  {def.events.map((e) => (
                    <s-stack key={e.name} gap="small-500">
                      <s-text type="strong">{e.name}</s-text>
                      <s-text color="subdued">{e.text}</s-text>
                    </s-stack>
                  ))}
                </s-stack>
              </s-section>
            ) : (
              <s-section>
                <s-stack gap="base">
                  <s-heading>FAQ</s-heading>
                  {def.faq.length ? (
                    def.faq.map((f) => (
                      <s-stack key={f.q} gap="small-500">
                        <s-text type="strong">{f.q}</s-text>
                        <s-text color="subdued">{f.a}</s-text>
                      </s-stack>
                    ))
                  ) : (
                    <s-text color="subdued">No questions yet.</s-text>
                  )}
                </s-stack>
              </s-section>
            )}
          </s-grid>
        </s-query-container>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
