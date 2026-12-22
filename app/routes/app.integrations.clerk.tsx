import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { deleteIntegration, getIntegrationData, saveIntegrationData } from "../lib/integrations.server";
import { testClerk } from "../lib/integration-checks.server";
import {
  HowItWorksCard,
  INTEGRATION_CSS,
  IntegrationBadge,
  SectionCard,
} from "../components/integration-layout";

/**
 * Integrations → Clerk.io (like the reference): the store's Clerk.io public key, used by
 * the Clerk.io Recommendations module (strategy-rules.server.ts, CLERK).
 */

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const { publicKey = "" } = await getIntegrationData(session.shop, "clerk");
  // The public key is meant for browsers, so it can be shown.
  return { publicKey };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const key = String(fd.get("publicKey") ?? "").trim().slice(0, 200);
  if (fd.get("intent") === "test") return testClerk(key);
  if (!key) {
    await deleteIntegration(session.shop, "clerk");
    return { ok: true, message: "Clerk.io disconnected" };
  }
  await saveIntegrationData(session.shop, "clerk", { publicKey: key });
  return { ok: true, message: "Clerk.io connected" };
};

const HOW_IT_WORKS = [
  "We send Clerk.io only the product IDs from the order — no customer name, email or address.",
  "Clerk.io answers with recommended products. We check every one before showing it: in stock, published to your online store, not hidden by your rules, and not already in the order.",
  "Your strategy's discount applies as usual.",
  "If Clerk.io is slow or down, the module simply shows nothing — the rest of the page is unaffected.",
  "Each request counts toward your Clerk.io plan usage. We cache answers for 10 minutes to keep that low.",
];

export default function ClerkIntegration() {
  const d = useLoaderData<typeof loader>();
  const save = useFetcher<typeof action>();
  const test = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [key, setKey] = useState(d.publicKey);
  const changed = key.trim() !== d.publicKey;

  useEffect(() => {
    if (save.data?.message) shopify.toast.show(save.data.message, { isError: !save.data.ok });
  }, [save.data, shopify]);
  useEffect(() => {
    if (test.data?.message) shopify.toast.show(test.data.message, { isError: !test.data.ok });
  }, [test.data, shopify]);

  return (
    <s-page heading="Clerk.io">
      <s-link slot="breadcrumb-actions" href="/app/integrations">
        Integrations
      </s-link>
      <style>{INTEGRATION_CSS}</style>
      <s-stack gap="base">
        <SectionCard
          heading="Connection"
          badge={<IntegrationBadge connected={!!d.publicKey} />}
          text="Connect your Clerk.io store so the Clerk.io Recommendations module can pick what to offer after checkout."
        >
          <div>
            <s-grid gridTemplateColumns="minmax(0, 1fr) auto auto" gap="small" alignItems="end">
              <s-text-field
                label="Public API key"
                placeholder="Paste your Clerk public key"
                autocomplete="off"
                value={key}
                onInput={(e) => setKey(e.currentTarget.value)}
              />
              <s-button
                variant="primary"
                disabled={!changed || save.state !== "idle"}
                {...(save.state !== "idle" ? { loading: true } : {})}
                onClick={() => save.submit({ intent: "save", publicKey: key }, { method: "post" })}
              >
                Save
              </s-button>
              <s-button
                disabled={!key.trim() || test.state !== "idle"}
                {...(test.state !== "idle" ? { loading: true } : {})}
                onClick={() => test.submit({ intent: "test", publicKey: key }, { method: "post" })}
              >
                Test connection
              </s-button>
            </s-grid>
            <p className="ig-help">
              Find it in my.clerk.io → Developers → API Keys. Use the public key — never the private key. If you run one
              Clerk store per market, use the one that belongs to this Shopify store.
            </p>
          </div>
        </SectionCard>
        <HowItWorksCard text="What is sent to Clerk.io, and what we still check ourselves." bullets={HOW_IT_WORKS} />
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
