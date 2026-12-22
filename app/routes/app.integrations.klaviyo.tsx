import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { FaqList, IntegrationHeading, IntegrationLayout } from "../components/integration-layout";
import { DIALOG_CSS } from "../components/app-dialog";
import { KLAVIYO_EVENTS, KLAVIYO_EVENT_KEYS, type KlaviyoEventKey } from "../lib/klaviyo";
import {
  connectKlaviyoKey,
  disconnectKlaviyo,
  klaviyoStatus,
  saveKlaviyoEvents,
} from "../lib/klaviyo.server";

/**
 * Integrations → Klaviyo (like the reference): Navigation on the left (Connection,
 * Events, FAQ), the chosen part on the right. Connect asks for the store's Klaviyo
 * Private API key (checked with Klaviyo, saved encrypted); Events picks what Amplio sends.
 */

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  // The key itself never goes to the browser.
  return klaviyoStatus(session.shop);
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const intent = String(fd.get("intent") ?? "");
  if (intent === "connect") {
    return { intent, ...(await connectKlaviyoKey(session.shop, String(fd.get("key") ?? ""))) };
  }
  if (intent === "disconnect") {
    await disconnectKlaviyo(session.shop);
    return { intent, ok: true, message: "Klaviyo disconnected" };
  }
  if (intent === "events") {
    const wanted = new Set(String(fd.get("events") ?? "").split(","));
    await saveKlaviyoEvents(
      session.shop,
      KLAVIYO_EVENT_KEYS.filter((k) => wanted.has(k)),
    );
    return { intent, ok: true, message: "Events saved" };
  }
  return { intent, ok: false, message: "Unknown action" };
};

type Tab = "connection" | "events" | "faq";

const TABS: { id: Tab; label: string }[] = [
  { id: "connection", label: "Connection" },
  { id: "events", label: "Events" },
  { id: "faq", label: "FAQ" },
];

const FAQ = [
  {
    q: "How does the Klaviyo integration work?",
    a: "Amplio sends an event to Klaviyo whenever something happens on the thank-you or order status page: a customer accepts an upsell, edits or cancels the order, or answers a survey. Each event is added to the customer's Klaviyo profile (by email), so you can use it to start flows with your own branded templates.",
  },
  {
    q: "What events does Amplio send to Klaviyo?",
    a: "Up to 4 events: Upsell accepted, Order edited, Order cancelled and Survey answered. They show up in Klaviyo as metrics named \"Amplio: …\" once the first one arrives. You can turn each one on or off on the Events tab.",
  },
  {
    q: "How do I set up a flow in Klaviyo?",
    a: "In Klaviyo, go to Flows, create a new flow and pick the metric \"Amplio: Upsell accepted\" (or another Amplio event) as its trigger. The event's details, such as the order name, the product and the amount, are available as event properties in your emails.",
  },
  {
    q: "Can I test the integration before going live?",
    a: "Yes. After connecting Klaviyo, place a test order and accept an upsell or edit the order from the thank-you page. The event appears in Klaviyo within a minute, under the customer's profile activity and in Analytics → Metrics.",
  },
];

const DIALOG_ID = "klaviyo-connect";

export default function KlaviyoIntegration() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const connectFetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [tab, setTab] = useState<Tab>("connection");
  const [ticks, setTicks] = useState<KlaviyoEventKey[]>(d.events);
  const [key, setKey] = useState("");
  const busy = fetcher.state !== "idle";
  const connecting = connectFetcher.state !== "idle";
  // The last Connect answer whose error was dismissed (by typing or reopening).
  const [dismissed, setDismissed] = useState<object | null>(null);

  useEffect(() => {
    if (fetcher.data?.message)
      shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  // Connect: success closes the popup with a toast; an error shows under the field.
  useEffect(() => {
    const r = connectFetcher.data;
    if (!r) return;
    if (r.ok) {
      closeDialog();
      shopify.toast.show(r.message);
    }
  }, [connectFetcher.data, shopify]);
  // A wrong key: Klaviyo's answer under the field, until the key is typed again.
  const answer = connectFetcher.data;
  const error =
    answer && !answer.ok && !connecting && dismissed !== answer ? answer.message : "";

  const openDialog = () => {
    setKey("");
    setDismissed(answer ?? null);
    const el = document.getElementById(DIALOG_ID);
    if (el instanceof HTMLDialogElement && !el.open) el.showModal();
  };
  function closeDialog() {
    const el = document.getElementById(DIALOG_ID);
    if (el instanceof HTMLDialogElement) el.close();
  }
  const connect = () => {
    if (!key.trim() || connecting) return;
    connectFetcher.submit({ intent: "connect", key }, { method: "post" });
  };

  const toggle = (event: KlaviyoEventKey, on: boolean) => {
    const next = KLAVIYO_EVENT_KEYS.filter((k) => (k === event ? on : ticks.includes(k)));
    setTicks(next);
    fetcher.submit({ intent: "events", events: next.join(",") }, { method: "post" });
  };

  return (
    <s-page heading="Klaviyo Integration">
      <s-link slot="breadcrumb-actions" href="/app/integrations">
        Integrations
      </s-link>
      <style>{DIALOG_CSS + KV_CSS}</style>

      <IntegrationLayout
        title="Klaviyo Integration"
        badge={
          <s-badge tone={d.connected ? "success" : "warning"}>
            {d.connected ? "Connected" : "Not connected"}
          </s-badge>
        }
        tabs={TABS}
        tab={tab}
        onTab={setTab}
      >
        {tab === "connection" ? (
          <s-stack gap="base">
            <IntegrationHeading
              heading="Klaviyo Account Connection"
              text="Use Klaviyo to send Amplio events (upsells accepted, order edits, cancellations and survey answers) to your customers' profiles and start flows from them."
            />
            {d.connected ? (
              <s-text>
                Connected to <s-text type="strong">{d.account || "your Klaviyo account"}</s-text>.
              </s-text>
            ) : null}
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-button variant={d.connected ? "secondary" : "primary"} onClick={openDialog}>
                {d.connected ? "Change key" : "Connect to Klaviyo"}
              </s-button>
              <s-button
                variant="tertiary"
                disabled={!d.connected || busy}
                onClick={() => fetcher.submit({ intent: "disconnect" }, { method: "post" })}
              >
                Disconnect Klaviyo
              </s-button>
            </s-stack>
          </s-stack>
        ) : tab === "events" ? (
          <s-stack gap="base">
            <IntegrationHeading
              heading="Notification Events"
              text="Choose which Amplio events are sent to your customers' Klaviyo profiles."
            />
            <s-stack gap="small">
              {KLAVIYO_EVENTS.map((e) => (
                <s-checkbox
                  key={e.key}
                  label={e.label}
                  details={e.text}
                  checked={ticks.includes(e.key)}
                  onChange={(ev) => toggle(e.key, ev.currentTarget.checked)}
                />
              ))}
            </s-stack>
          </s-stack>
        ) : (
          <s-stack gap="small">
            <IntegrationHeading
              heading="Frequently Asked Questions"
              text="Learn how the Klaviyo integration works with Amplio."
            />
            <FaqList items={FAQ} />
          </s-stack>
        )}
      </IntegrationLayout>

      {/* Connect: the store's Private API key. A click on the backdrop or Esc closes it. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog
        id={DIALOG_ID}
        className="ap-dialog kv-dialog"
        aria-labelledby="kv-dialog-heading"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="ap-head">
          <h2 id="kv-dialog-heading" className="ap-heading">
            Connect to Klaviyo
          </h2>
          <button type="button" className="ap-close" aria-label="Close" onClick={closeDialog}>
            <s-icon type="x" />
          </button>
        </div>
        <div className="ap-body">
          <form
            className="kv-dialog-body"
            onSubmit={(e) => {
              e.preventDefault();
              connect();
            }}
          >
            <s-stack gap="base">
              <s-text color="subdued">
                In Klaviyo, open <s-text type="strong">Settings → API keys</s-text> and click{" "}
                <s-text type="strong">Create Private API Key</s-text>. Choose <s-text type="strong">Full Access</s-text>,
                or a Custom key with Accounts: Read, Events: Full and Profiles: Full. Copy the key (it starts with pk_)
                and paste it here.
              </s-text>
              <s-password-field
                label="Private API key"
                placeholder="pk_…"
                autocomplete="off"
                value={key}
                error={error || undefined}
                details="Stored encrypted. It's never shown again; paste a new key to replace it."
                onInput={(e) => {
                  setKey(e.currentTarget.value);
                  setDismissed(answer ?? null);
                }}
              />
            </s-stack>
          </form>
        </div>
        <div className="ap-foot kv-dialog-foot">
          <button type="button" className="ap-btn" onClick={closeDialog}>
            Cancel
          </button>
          <button
            type="button"
            className="ap-btn primary"
            disabled={!key.trim() || connecting}
            onClick={connect}
          >
            {connecting ? "Checking…" : "Connect"}
          </button>
        </div>
      </dialog>
    </s-page>
  );
}

/** The Connect popup (box from DIALOG_CSS). */
const KV_CSS = `
.ap-dialog.kv-dialog{width:min(520px,calc(100vw - 32px))}
.kv-dialog-body{padding:4px 16px 16px}
.ap-foot.kv-dialog-foot{margin:0 16px;padding:12px 0 16px;border-top:1px solid #e3e3e3}
`;

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
