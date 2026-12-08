/**
 * Amplio block for the thank-you (order confirmation) page:
 * reward code for the next order (from the app's admin settings).
 * While the order can still be edited it also shows a countdown and lets the
 * customer add products to the same order (AddToOrder.jsx).
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { APP_URL } from "./config.js";
import { ErrorBoundary, devLog, reportError } from "./debug.jsx";
import { AddToOrder } from "./AddToOrder.jsx";

export default async () => {
  try {
    devLog("mounted");
    render(
      <ErrorBoundary>
        <ThankYou />
      </ErrorBoundary>,
      document.body,
    );
  } catch (error) {
    reportError("mount", error);
  }
};

async function api(path, init = {}) {
  const token = await shopify.sessionToken.get();
  const res = await fetch(`${APP_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

function ThankYou() {
  return (
    <s-stack gap="base">
      <AddToOrder />
      <ThankYouContent />
    </s-stack>
  );
}

function ThankYouContent() {
  const orderId = shopify.orderConfirmation.value?.order?.id ?? "";
  const [config, setConfig] = useState(null);
  const [failed, setFailed] = useState("");

  useEffect(() => {
    api(`/api/thank-you?orderId=${encodeURIComponent(orderId)}`)
      .then(setConfig)
      .catch((e) => {
        reportError("load-config", e);
        setFailed(String(e?.message || e));
      });
  }, [orderId]);

  if (failed) return <EditorError message={failed} />;
  if (!config) {
    return (
      <s-section>
        <s-stack gap="base">
          <s-skeleton-paragraph />
          <s-skeleton-paragraph />
        </s-stack>
      </s-section>
    );
  }
  // Survey, product picks and the tracking link are no longer shown here;
  // products are in the order editing block above.
  const { reward } = config;
  if (!config.enabled || !reward) {
    // Only the merchant sees this, in Customize.
    return shopify.extension.editor && !config.enabled ? (
      <s-banner tone="info" heading="Amplio thank-you block">
        <s-text>This block is turned off in Amplio, so customers won&apos;t see it.</s-text>
      </s-banner>
    ) : null;
  }

  return <Reward reward={reward} />;
}

function Reward({ reward }) {
  const [copied, setCopied] = useState(false);
  return (
    <s-section heading={reward.heading}>
      <s-stack gap="base">
        <s-text>{reward.text}</s-text>
        <s-box border="base" borderRadius="base" padding="base" background="subdued">
          <s-stack direction="inline" alignItems="center" justifyContent="space-between" gap="base">
            <s-text type="strong">{reward.code}</s-text>
            <s-clipboard-item id="amplio-code" text={reward.code} onCopy={() => setCopied(true)} />
            <s-button command="--copy" commandFor="amplio-code" variant="secondary">
              {copied ? "Copied ✓" : "Copy code"}
            </s-button>
          </s-stack>
        </s-box>
      </s-stack>
    </s-section>
  );
}

/** Only visible to the merchant in the checkout editor, never to customers. */
export function EditorError({ message }) {
  if (!shopify.extension.editor) return null;
  return (
    <s-banner tone="warning" heading="Amplio can't reach the app server">
      <s-text>
        Make sure `npm run dev` is running and network access is allowed for this extension in the Partner Dashboard. Details: {message}
      </s-text>
    </s-banner>
  );
}
