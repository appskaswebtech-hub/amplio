import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { decryptToken, encryptToken, normalizeAccount, testWebshipper } from "../lib/webshipper.server";
import { PageTitle } from "../components/ui";
import { IntegrationBadge, PickupPointCard } from "../components/integration-layout";

/**
 * Integrations → Webshipper (like the reference): the connection, "update and release
 * orders when the edit window closes" (webshipper-release.server.ts) and the
 * Pickup-point changes block.
 */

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
    releaseOn: s.webshipperReleaseOnClose,
    releaseError: s.webshipperReleaseError,
  };
};

/**
 * Turning the release on: from now (the first time), or from a day ago when it was
 * on before, so orders held while it was off are picked up too.
 */
function releaseFields(s: Awaited<ReturnType<typeof getSettings>>, wanted: boolean) {
  if (wanted === s.webshipperReleaseOnClose) return { webshipperReleaseOnClose: wanted };
  if (!wanted) return { webshipperReleaseOnClose: false };
  const since = s.webshipperReleaseSince ? new Date(Date.now() - 24 * 3_600_000) : new Date();
  return { webshipperReleaseOnClose: true, webshipperReleaseSince: since, webshipperReleaseError: "" };
}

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

  const release = fd.get("releaseOnClose") === "on";
  if (!token) {
    // Cleared field: remove the token. Pickup changes and the release can't work without it.
    await updateSettings(shop, {
      webshipperAccount: account,
      webshipperToken: "",
      webshipperCheckedAt: null,
      allowPickupChange: false,
      ...releaseFields(s, false),
    });
    return { ok: true, message: s.webshipperToken ? "Token removed" : "Saved" };
  }
  if (!account) return { ok: false, message: "Enter your Webshipper account name" };

  const r = await testWebshipper(account, token);
  await updateSettings(shop, {
    webshipperAccount: account,
    webshipperToken: encryptToken(token),
    webshipperCheckedAt: r.ok ? new Date() : null,
    ...releaseFields(s, release),
  });
  return r.ok ? { ok: true, message: "Webshipper saved" } : { ok: false, message: `Saved, but the test failed: ${r.error}` };
};

export default function Webshipper() {
  const { account, hasToken, blockOn, releaseOn, releaseError } = useLoaderData<typeof loader>();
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

  const code = (t: string) => <s-text type="strong">{t}</s-text>;

  return (
    <s-page heading="Webshipper">
      <s-link slot="breadcrumb-actions" href="/app/integrations">
        Integrations
      </s-link>

      <Form method="post" id="webshipper-form" data-save-bar data-discard-confirmation>
        <s-stack gap="base">
          <PageTitle title="Webshipper" badge={<IntegrationBadge connected={connected} />} />

          <s-section>
            <s-stack gap="base">
              <s-stack gap="small-300">
                <s-heading>Connection</s-heading>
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
          </s-section>

          <s-section>
            <s-stack gap="small">
              <s-stack gap="small-300">
                <s-heading>Update Webshipper when the order window closes</s-heading>
                <s-paragraph>
                  Webshipper copies new items and tags from Shopify, but not a changed delivery address. With this on,
                  Amplio writes the order&apos;s final delivery address and contact details to the Webshipper order when
                  the customer can no longer edit it, and then moves the order from On hold to Pending. Add a Webshipper
                  workflow that puts new orders On hold when they are created, so your warehouse only sees finished
                  orders. If an update fails, the order stays on hold and you get an alert. Note: any order that is On
                  hold when its window closes is released, including one your staff put on hold by hand in those minutes
                  — Webshipper does not tell us who set the hold. The address is only changed when the customer changed
                  it in Amplio, and on parcel-shop orders only the name, phone and e-mail. Switch this on BEFORE you add
                  the &quot;On hold&quot; workflow in Webshipper: orders Webshipper holds before this was first switched
                  on are not released by Amplio — release those yourself. If you switch it off and on again, only orders
                  from up to a day before you switched it back on are picked up.
                </s-paragraph>
              </s-stack>
              {releaseOn && releaseError ? (
                <s-banner tone="critical" heading="Some orders couldn't be updated in Webshipper">
                  {releaseError} They stay on hold in Webshipper until you release them there.
                </s-banner>
              ) : null}
              <s-checkbox
                name="releaseOnClose"
                label="Update and release orders in Webshipper when the edit window closes"
                defaultChecked={releaseOn}
              />
            </s-stack>
          </s-section>

          <PickupPointCard
            blockOn={blockOn}
            text="Customers can move a parcel-shop order to another parcel shop from the thank-you and order status pages. The new shop is written to the Webshipper order, so the label prints with it. Only possible while Webshipper has no shipment for the order yet. Same carrier, same price; nothing is charged or refunded."
          />
        </s-stack>
      </Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
