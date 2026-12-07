import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { decryptToken, encryptToken, normalizeAccount, testWebshipper } from "../lib/webshipper.server";
import { PageTitle } from "../components/ui";

/**
 * Shown in the token field when a token is saved. The real token never leaves
 * the server: unchanged mask = keep it, empty field = remove it, anything else = new token.
 */
const MASK = "••••••••••••••••";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return {
    account: s.webshipperAccount,
    hasToken: !!s.webshipperToken,
    blockOn: s.allowPickupChange,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const s = await getSettings(shop);

  const account = normalizeAccount(String(fd.get("account") ?? ""));
  const typed = String(fd.get("token") ?? "").trim();
  const token = typed === MASK ? decryptToken(s.webshipperToken) : typed;

  if (fd.get("intent") === "test") {
    const r = await testWebshipper(account, token);
    if (r.ok) await updateSettings(shop, { webshipperCheckedAt: new Date() });
    return r.ok ? { ok: true, message: "Connection works" } : { ok: false, message: r.error };
  }

  if (!token) {
    // Cleared field: remove the token. Pickup changes can't work without it.
    await updateSettings(shop, { webshipperAccount: account, webshipperToken: "", webshipperCheckedAt: null, allowPickupChange: false });
    return { ok: true, message: s.webshipperToken ? "Token removed" : "Saved" };
  }
  if (!account) return { ok: false, message: "Enter your Webshipper account name" };

  const r = await testWebshipper(account, token);
  await updateSettings(shop, {
    webshipperAccount: account,
    webshipperToken: encryptToken(token),
    webshipperCheckedAt: r.ok ? new Date() : null,
  });
  return r.ok ? { ok: true, message: "Webshipper connected" } : { ok: false, message: `Saved, but the test failed: ${r.error}` };
};

export default function Webshipper() {
  const { account, hasToken, blockOn } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const fetcher = useFetcher<typeof action>();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const connected = !!account && hasToken;
  const testing = fetcher.state !== "idle";

  useEffect(() => {
    const d = fetcher.data ?? actionData;
    if (d?.message) shopify.toast.show(d.message, { isError: !d.ok });
  }, [fetcher.data, actionData, shopify]);

  function test() {
    const formEl = document.getElementById("webshipper-form") as HTMLFormElement | null;
    const fd = formEl ? new FormData(formEl) : new FormData();
    fd.set("intent", "test");
    fetcher.submit(fd, { method: "post" });
  }

  const code = (t: string) => <code style={{ fontSize: "0.85em" }}>{t}</code>;

  return (
    <s-page heading="Webshipper">
      <s-link slot="breadcrumb-actions" href="/app/integrations">
        Integrations
      </s-link>

      <s-stack gap="base">
        <PageTitle
          title="Webshipper"
          badge={<s-badge tone={connected ? "success" : "warning"}>{connected ? "Connected" : "Not connected"}</s-badge>}
        />

        <s-section>
          <Form method="post" id="webshipper-form" data-save-bar data-discard-confirmation>
            <s-stack gap="base">
              <s-stack gap="small-300">
                <h2 className="app-section-heading">Connection</h2>
                <s-paragraph>
                  Create an API token in Webshipper under <s-text type="strong">Settings → Access and tokens</s-text> with
                  these scopes: {code("read_orders")}, {code("write_orders")}, {code("read_shipments")},{" "}
                  {code("write_shipments")}, {code("read_rates")}, {code("read_carriers")}. Set it to never expire. The
                  token is stored encrypted and never shown again; clear the field and save to remove it.
                </s-paragraph>
              </s-stack>
              <s-text-field
                name="account"
                label="Account name"
                placeholder="your-account (from your-account.webshipper.io)"
                defaultValue={account}
                autocomplete="off"
              />
              <s-text-field
                name="token"
                label="Access token"
                placeholder="Paste the token from Webshipper"
                defaultValue={hasToken ? MASK : ""}
                autocomplete="off"
              />
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-button onClick={test} {...(testing ? { loading: true } : {})}>
                  Test connection
                </s-button>
                {navigation.state === "submitting" ? <s-spinner accessibilityLabel="Saving" /> : null}
              </s-stack>
            </s-stack>
          </Form>
        </s-section>

        <s-section>
          <s-stack gap="small">
            <s-stack gap="small-300">
              <h2 className="app-section-heading">Pickup-point changes</h2>
              <s-paragraph>
                Customers can move a parcel-shop order to another parcel shop from the thank-you and order status pages.
                The new shop is written to the Webshipper order, so the label prints with it. Only possible while
                Webshipper has no shipment for the order yet. Same carrier, same price; nothing is charged or refunded.
              </s-paragraph>
            </s-stack>
            <s-stack direction="inline" gap="small" alignItems="center">
              <s-badge tone={blockOn ? "success" : "info"}>{blockOn ? "Block on" : "Block off"}</s-badge>
              <s-text>
                Switched on and off under <s-link href="/app/app-blocks/pickup">App blocks → Pickup Point Change</s-link>.
                Off by default for every store.
              </s-text>
            </s-stack>
          </s-stack>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
