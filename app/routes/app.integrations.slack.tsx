import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { decryptToken, encryptToken } from "../lib/webshipper.server";
import { SLACK_URL_RE, postToSlack } from "../lib/notify.server";
import { FaqList, IntegrationHeading, IntegrationLayout } from "../components/integration-layout";

/**
 * Integrations → Slack (like the reference): Navigation on the left (Connection,
 * Events, FAQ). Connection: the on/off switch and the incoming webhook URL (with a test
 * message); Events: which customer actions post to the channel.
 */

/** Shown instead of the saved webhook URL, which never leaves the server. */
const MASK = "https://hooks.slack.com/services/••••••••";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return {
    hasWebhook: !!s.slackWebhookUrl,
    enabled: s.slackEnabled,
    events: {
      edit: s.notifyOnEdit,
      cancel: s.notifyOnCancel,
      upsell: s.notifyOnUpsell,
      survey: s.notifyOnSurvey,
      support: s.notifyOnSupport,
    },
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const intent = String(fd.get("intent") ?? "connection");

  if (intent === "events") {
    await updateSettings(shop, {
      notifyOnEdit: fd.get("edit") === "on",
      notifyOnCancel: fd.get("cancel") === "on",
      notifyOnUpsell: fd.get("upsell") === "on",
      notifyOnSurvey: fd.get("survey") === "on",
      notifyOnSupport: fd.get("support") === "on",
    });
    return { ok: true, message: "Events saved" };
  }

  const s = await getSettings(shop);
  const typed = String(fd.get("webhook") ?? "").trim();
  const url = typed === MASK ? decryptToken(s.slackWebhookUrl) : typed;

  if (intent === "test") {
    if (!url) return { ok: false, message: "Paste a Slack webhook URL first" };
    const r = await postToSlack(
      url,
      "Amplio is connected. Customer order edits, cancellations, upsells and survey answers will show up here.",
    );
    return r.ok ? { ok: true, message: "Test message sent to Slack" } : { ok: false, message: r.error };
  }

  if (url && !SLACK_URL_RE.test(url))
    return { ok: false, message: "Use a Slack incoming-webhook URL (https://hooks.slack.com/services/…)" };
  await updateSettings(shop, {
    slackWebhookUrl: url ? encryptToken(url) : "",
    slackEnabled: fd.get("enabled") === "on",
  });
  return { ok: true, message: url ? "Slack connection saved" : "Slack disconnected" };
};

type Tab = "connection" | "events" | "faq";

const TABS: { id: Tab; label: string }[] = [
  { id: "connection", label: "Connection" },
  { id: "events", label: "Events" },
  { id: "faq", label: "FAQ" },
];

const EVENTS: { key: "edit" | "cancel" | "upsell" | "survey" | "support"; label: string }[] = [
  { key: "edit", label: "Order edited (address, contact details, items or options changed)" },
  { key: "cancel", label: "Order cancelled by the customer" },
  { key: "upsell", label: "Upsell added (with the amount awaiting payment)" },
  { key: "survey", label: "Survey answered" },
  { key: "support", label: "Support message from a customer (contact form)" },
];

const FAQ = [
  {
    q: "How do I create an incoming webhook URL?",
    a: "In Slack, go to api.slack.com/apps → Create New App → From scratch. Open \"Incoming Webhooks\", switch it on, click \"Add New Webhook to Workspace\", and pick the channel. Copy the generated URL (it starts with hooks.slack.com/services/) and paste it here.",
  },
  {
    q: "Can I change which channel messages go to?",
    a: "The channel is fixed when the webhook is created in Slack. To switch channels, create a new webhook for the other channel and paste the new URL here.",
  },
  {
    q: "Why am I not receiving any messages?",
    a: "Check three things: the integration is enabled on the Connection tab, at least one event is ticked on the Events tab, and the webhook still exists in Slack (use \"Send test message\" to verify).",
  },
];

export default function SlackIntegration() {
  const d = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const testFetcher = useFetcher<typeof action>();
  const eventsFetcher = useFetcher<typeof action>();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const [tab, setTab] = useState<Tab>("connection");
  const [events, setEvents] = useState(d.events);

  useEffect(() => {
    if (actionData?.message) shopify.toast.show(actionData.message, { isError: !actionData.ok });
  }, [actionData, shopify]);
  useEffect(() => {
    if (testFetcher.data?.message) shopify.toast.show(testFetcher.data.message, { isError: !testFetcher.data.ok });
  }, [testFetcher.data, shopify]);
  useEffect(() => {
    if (eventsFetcher.data?.message)
      shopify.toast.show(eventsFetcher.data.message, { isError: !eventsFetcher.data.ok });
  }, [eventsFetcher.data, shopify]);

  function test() {
    const formEl = document.getElementById("slack-form") as HTMLFormElement | null;
    const fd = formEl ? new FormData(formEl) : new FormData();
    fd.set("intent", "test");
    testFetcher.submit(fd, { method: "post" });
  }

  function saveEvents() {
    const fd = new FormData();
    fd.set("intent", "events");
    for (const e of EVENTS) if (events[e.key]) fd.set(e.key, "on");
    eventsFetcher.submit(fd, { method: "post" });
  }

  const badge =
    d.hasWebhook && d.enabled ? (
      <s-badge tone="success">Connected</s-badge>
    ) : d.hasWebhook ? (
      <s-badge>Turned off</s-badge>
    ) : (
      <s-badge tone="warning">Not connected</s-badge>
    );

  return (
    <s-page heading="Slack Integration">
      <s-link slot="breadcrumb-actions" href="/app/integrations">
        Integrations
      </s-link>

      <IntegrationLayout title="Slack Integration" badge={badge} tabs={TABS} tab={tab} onTab={setTab}>
        {/* The Connection form stays mounted (hidden on other tabs), so unsaved changes keep the save bar. */}
        <div hidden={tab !== "connection"}>
          <s-stack gap="base">
            <IntegrationHeading
              heading="Slack Connection"
              text="Paste a Slack incoming webhook URL to get order edit, cancellation, upsell and survey notifications in your team's Slack channel. The channel is chosen when you create the webhook in Slack."
            />
            <Form method="post" id="slack-form" data-save-bar data-discard-confirmation>
              <input type="hidden" name="intent" value="connection" />
              <s-stack gap="base">
                <s-checkbox name="enabled" label="Enable Slack notifications" defaultChecked={d.enabled} />
                <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="small" alignItems="end">
                  <s-text-field
                    name="webhook"
                    label="Incoming webhook URL"
                    placeholder="https://hooks.slack.com/services/…"
                    defaultValue={d.hasWebhook ? MASK : ""}
                    autocomplete="off"
                  />
                  <s-button onClick={test} {...(testFetcher.state !== "idle" ? { loading: true } : {})}>
                    Send test message
                  </s-button>
                </s-grid>
                {navigation.state === "submitting" ? <s-spinner accessibilityLabel="Saving" /> : null}
              </s-stack>
            </Form>
          </s-stack>
        </div>

        {tab === "events" ? (
          <s-stack gap="base">
            <IntegrationHeading
              heading="Notification Events"
              text="Choose which events post a message to your Slack channel. Nothing is sent until the integration is enabled on the Connection tab and at least one event is ticked here."
            />
            <s-stack gap="small">
              {EVENTS.map((e) => (
                <s-checkbox
                  key={e.key}
                  label={e.label}
                  checked={events[e.key]}
                  onChange={(ev) => {
                    const on = ev.currentTarget.checked;
                    setEvents((p) => ({ ...p, [e.key]: on }));
                  }}
                />
              ))}
            </s-stack>
            <s-stack direction="inline">
              <s-button
                variant="primary"
                onClick={saveEvents}
                {...(eventsFetcher.state !== "idle" ? { loading: true } : {})}
              >
                Save events
              </s-button>
            </s-stack>
          </s-stack>
        ) : null}

        {tab === "faq" ? (
          <s-stack gap="small">
            <IntegrationHeading heading="Frequently Asked Questions" text="Common questions about the Slack integration." />
            <FaqList items={FAQ} />
          </s-stack>
        ) : null}
      </IntegrationLayout>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
