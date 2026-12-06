/**
 * Amplio block for the thank-you (order confirmation) page:
 * post-purchase survey, reward code for the next order, product picks and a
 * link to the tracking page. Content comes from the app's admin settings.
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
  const { survey, reward, recommendations, trackingUrl } = config;
  if (!config.enabled || (!survey && !reward && !recommendations && !trackingUrl)) {
    // Only the merchant sees this, in Customize.
    return shopify.extension.editor ? (
      <s-banner tone="info" heading="Amplio thank-you block">
        <s-text>
          {config.enabled
            ? "Nothing to show yet. Turn on the survey, reward code, product picks or the tracking page in Amplio."
            : "This block is turned off in Amplio, so customers won't see it."}
        </s-text>
      </s-banner>
    ) : null;
  }

  return (
    <s-stack gap="base">
      {survey ? <Survey survey={survey} orderId={orderId} /> : null}
      {reward ? <Reward reward={reward} /> : null}
      {recommendations ? <Recommendations data={recommendations} /> : null}
      {trackingUrl ? (
        <s-section>
          <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
            <s-stack gap="none">
              <s-text type="strong">Track your order anytime</s-text>
              <s-text color="subdued">We&apos;ll also email you when it ships.</s-text>
            </s-stack>
            <s-button href={trackingUrl} target="_blank" variant="secondary">
              Track order
            </s-button>
          </s-stack>
        </s-section>
      ) : null}
    </s-stack>
  );
}

function Survey({ survey, orderId }) {
  const [selected, setSelected] = useState("");
  const [status, setStatus] = useState(survey.answered ? "done" : "idle");

  if (status === "done") {
    return (
      <s-banner tone="success" heading="Thanks for your answer!">
        <s-text>It helps us a lot.</s-text>
      </s-banner>
    );
  }

  async function submit() {
    if (!selected) return;
    if (!orderId) {
      // Customize preview: no order to save the answer to.
      setStatus("done");
      return;
    }
    setStatus("saving");
    try {
      await api("/api/thank-you", {
        method: "POST",
        body: JSON.stringify({ orderId, answer: selected }),
      });
      setStatus("done");
    } catch {
      setStatus("error");
    }
  }

  return (
    <s-section heading="Quick question">
      <s-stack gap="base">
        <s-choice-list
          label={survey.question}
          name="amplio-survey"
          onChange={(event) => setSelected(/** @type {any} */ (event.currentTarget).values?.[0] ?? "")}
        >
          {survey.options.map((option) => (
            <s-choice key={option} value={option}>
              {option}
            </s-choice>
          ))}
        </s-choice-list>
        {status === "error" ? (
          <s-text tone="critical">Couldn&apos;t send your answer. Please try again.</s-text>
        ) : null}
        <s-button
          variant="primary"
          inlineSize="fill"
          disabled={!selected}
          loading={status === "saving"}
          onClick={submit}
        >
          Submit
        </s-button>
      </s-stack>
    </s-section>
  );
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

function Recommendations({ data }) {
  return (
    <s-section heading={data.heading}>
      <s-grid gridTemplateColumns="@container (inline-size > 420px) 1fr 1fr, 1fr" gap="base">
        {data.products.map((p) => (
          <s-clickable key={p.id} href={p.url} target="_blank" accessibilityLabel={p.title}>
            <s-stack direction="inline" gap="base" alignItems="center">
              {p.image ? (
                <s-box inlineSize="64px">
                  <s-image src={p.image} alt={p.title} aspectRatio="1" objectFit="cover" borderRadius="base" />
                </s-box>
              ) : null}
              <s-stack gap="none">
                <s-text type="strong">{p.title}</s-text>
                <s-text color="subdued">{formatMoney(p.price, p.currency)}</s-text>
                <s-text tone="info">Shop now →</s-text>
              </s-stack>
            </s-stack>
          </s-clickable>
        ))}
      </s-grid>
    </s-section>
  );
}

function formatMoney(amount, currency) {
  try {
    return shopify.i18n.formatCurrency(Number(amount), { currency });
  } catch {
    return `${amount} ${currency}`;
  }
}

/** Only visible to the merchant in the checkout editor, never to customers. */
export function EditorError({ message }) {
  if (!shopify.extension.editor) return null;
  return (
    <s-banner tone="warning" heading="Amplio can't reach the app server">
      <s-text>
        Make sure `npm run dev` is running and network access is allowed for this extension in
        the Partner Dashboard. Details: {message}
      </s-text>
    </s-banner>
  );
}
