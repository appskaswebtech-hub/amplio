import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { decryptToken, encryptToken } from "../lib/webshipper.server";
import { SLACK_URL_RE, postToSlack } from "../lib/notify.server";
import { SettingsCard, SettingsHeading } from "../components/settings-ui";

/** Shown instead of the saved webhook URL, which never leaves the server. */
const MASK = "https://hooks.slack.com/services/••••••••";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return { hasWebhook: !!s.slackWebhookUrl, notifyOnEdit: s.notifyOnEdit, notifyOnCancel: s.notifyOnCancel };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const s = await getSettings(shop);
  const typed = String(fd.get("webhook") ?? "").trim();
  const url = typed === MASK ? decryptToken(s.slackWebhookUrl) : typed;

  if (fd.get("intent") === "test") {
    if (!url) return { ok: false, message: "Paste a Slack webhook URL first" };
    const r = await postToSlack(url, "Amplio is connected. Customer order edits will show up here.");
    return r.ok ? { ok: true, message: "Test message sent to Slack" } : { ok: false, message: r.error };
  }

  if (url && !SLACK_URL_RE.test(url)) return { ok: false, message: "Use a Slack incoming-webhook URL (https://hooks.slack.com/services/…)" };
  await updateSettings(shop, {
    slackWebhookUrl: url ? encryptToken(url) : "",
    notifyOnEdit: fd.get("notifyOnEdit") === "on",
    notifyOnCancel: fd.get("notifyOnCancel") === "on",
  });
  return { ok: true, message: url ? "Notifications saved" : "Slack disconnected" };
};

export default function Notifications() {
  const d = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const fetcher = useFetcher<typeof action>();
  const navigation = useNavigation();
  const shopify = useAppBridge();

  useEffect(() => {
    const r = fetcher.data ?? actionData;
    if (r?.message) shopify.toast.show(r.message, { isError: !r.ok });
  }, [fetcher.data, actionData, shopify]);

  function test() {
    const formEl = document.getElementById("notify-form") as HTMLFormElement | null;
    const fd = formEl ? new FormData(formEl) : new FormData();
    fd.set("intent", "test");
    fetcher.submit(fd, { method: "post" });
  }

  return (
    <s-stack gap="base">
      <s-stack direction="inline" gap="small" alignItems="center">
        <s-button variant="tertiary" icon="arrow-left" href="/app/settings" accessibilityLabel="Back to General" />
        <SettingsHeading>Notifications</SettingsHeading>
      </s-stack>

      <Form method="post" id="notify-form" data-save-bar data-discard-confirmation>
        <s-stack gap="base">
          <SettingsCard
            heading="Slack"
            description="Post a message to a Slack channel when a customer edits or cancels an order."
          >
            <s-stack direction="inline" gap="small" alignItems="center">
              <s-badge tone={d.hasWebhook ? "success" : "info"}>{d.hasWebhook ? "Connected" : "Not connected"}</s-badge>
            </s-stack>
            <s-text-field
              name="webhook"
              label="Incoming webhook URL"
              placeholder="https://hooks.slack.com/services/…"
              defaultValue={d.hasWebhook ? MASK : ""}
              details="In Slack: Apps → Incoming Webhooks → Add to Slack, pick a channel, copy the URL. Clear the field and save to disconnect."
              autocomplete="off"
            />
            <s-checkbox name="notifyOnEdit" label="Address and item changes" defaultChecked={d.notifyOnEdit} />
            <s-checkbox name="notifyOnCancel" label="Cancellations (with the customer's reason)" defaultChecked={d.notifyOnCancel} />
            <s-stack direction="inline" gap="small" alignItems="center">
              <s-button onClick={test} {...(fetcher.state !== "idle" ? { loading: true } : {})}>
                Send test message
              </s-button>
              {navigation.state === "submitting" ? <s-spinner accessibilityLabel="Saving" /> : null}
            </s-stack>
          </SettingsCard>
        </s-stack>
      </Form>

      <SettingsCard heading="Klaviyo" description="Send order edit events to Klaviyo flows.">
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-badge tone="info">Coming soon</s-badge>
        </s-stack>
      </SettingsCard>
    </s-stack>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
