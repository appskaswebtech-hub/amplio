import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings } from "../models/settings.server";
import { deleteIntegration, getIntegrationData, saveIntegrationData } from "../lib/integrations.server";
import { testShipmondo } from "../lib/integration-checks.server";
import { PageTitle } from "../components/ui";
import { IntegrationBadge, PickupPointCard } from "../components/integration-layout";

/**
 * Integrations → Shipmondo (like the reference): the API user and key (stored encrypted,
 * the key never shown again) and the Pickup-point changes block.
 */

/** Shown instead of the saved API key, which never leaves the server. */
const MASK = "••••••••••••••••";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const [data, s] = await Promise.all([getIntegrationData(session.shop, "shipmondo"), getSettings(session.shop)]);
  return { apiUser: data.apiUser ?? "", hasKey: !!data.apiKey, blockOn: s.allowPickupChange };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const saved = await getIntegrationData(session.shop, "shipmondo");
  const apiUser = String(fd.get("apiUser") ?? "").trim().slice(0, 200);
  const typed = String(fd.get("apiKey") ?? "").trim();
  const apiKey = typed === MASK ? (saved.apiKey ?? "") : typed.slice(0, 300);

  if (fd.get("intent") === "test") return testShipmondo(apiUser, apiKey);

  if (!apiUser && !apiKey) {
    await deleteIntegration(session.shop, "shipmondo");
    return { ok: true, message: saved.apiKey ? "Shipmondo disconnected" : "Saved" };
  }
  await saveIntegrationData(session.shop, "shipmondo", { apiUser, apiKey });
  if (!apiUser || !apiKey) return { ok: false, message: "Saved. Both the API user and the API key are needed." };
  const r = await testShipmondo(apiUser, apiKey);
  return r.ok ? { ok: true, message: "Shipmondo connected" } : { ok: false, message: `Saved, but the test failed: ${r.message}` };
};

export default function ShipmondoIntegration() {
  const d = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const fetcher = useFetcher<typeof action>();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const connected = !!d.apiUser && d.hasKey;

  useEffect(() => {
    const r = fetcher.data ?? actionData;
    if (r?.message) shopify.toast.show(r.message, { isError: !r.ok });
  }, [fetcher.data, actionData, shopify]);

  function test() {
    const formEl = document.getElementById("shipmondo-form") as HTMLFormElement | null;
    const fd = formEl ? new FormData(formEl) : new FormData();
    fd.set("intent", "test");
    fetcher.submit(fd, { method: "post" });
  }

  return (
    <s-page heading="Shipmondo">
      <s-link slot="breadcrumb-actions" href="/app/integrations">
        Integrations
      </s-link>

      <s-stack gap="base">
        <PageTitle title="Shipmondo" badge={<IntegrationBadge connected={connected} />} />

        <s-section>
          <Form method="post" id="shipmondo-form" data-save-bar data-discard-confirmation>
            <s-stack gap="base">
              <s-stack gap="small-300">
                <s-heading>Connection</s-heading>
                <s-paragraph>
                  Create an API user in Shipmondo under <s-text type="strong">Settings → API</s-text> and copy the API
                  user and API key. The key is stored encrypted and never shown again; clear the field and save to
                  remove it.
                </s-paragraph>
              </s-stack>
              <s-text-field
                name="apiUser"
                label="API user"
                placeholder="The API user from Shipmondo"
                defaultValue={d.apiUser}
                autocomplete="off"
              />
              <s-text-field
                name="apiKey"
                label="API key"
                placeholder="Paste the API key from Shipmondo"
                defaultValue={d.hasKey ? MASK : ""}
                autocomplete="off"
              />
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-button onClick={test} {...(fetcher.state !== "idle" ? { loading: true } : {})}>
                  Test connection
                </s-button>
                {navigation.state === "submitting" ? <s-spinner accessibilityLabel="Saving" /> : null}
              </s-stack>
            </s-stack>
          </Form>
        </s-section>

        <PickupPointCard
          blockOn={d.blockOn}
          text="Customers can move a parcel-shop order to another parcel shop from the thank-you and order status pages. The new shop is written to the Shipmondo sales order, so the label prints with it. Only possible while the order is still open in Shipmondo (not packed or shipped). Same carrier, same price; nothing is charged or refunded."
        />
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
