import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { form, getSettings, updateSettings } from "../models/settings.server";
import { SettingsCard, SettingsHeading } from "../components/settings-ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [s, res] = await Promise.all([
    getSettings(session.shop),
    admin.graphql(`#graphql
      query SettingsTrackingShop { shop { primaryDomain { host } } }`),
  ]);
  const host = ((await res.json()).data?.shop?.primaryDomain?.host as string) || session.shop;
  return { trackingEnabled: s.trackingEnabled, trackingHeading: s.trackingHeading, url: `https://${host}/apps/track` };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  await updateSettings(session.shop, {
    trackingEnabled: form.bool(fd, "trackingEnabled"),
    trackingHeading: form.str(fd, "trackingHeading").slice(0, 80) || "Track your order",
  });
  return { ok: true, message: "Tracking settings saved" };
};

export default function TrackingSettings() {
  const d = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const shopify = useAppBridge();
  useEffect(() => {
    if (result) shopify.toast.show(result.message, { isError: !result.ok });
  }, [result, shopify]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(d.url);
      shopify.toast.show("Link copied");
    } catch {
      shopify.toast.show("Couldn't copy, select the link instead", { isError: true });
    }
  }

  return (
    <Form method="post" data-save-bar data-discard-confirmation>
      <s-stack gap="base">
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-button variant="tertiary" icon="arrow-left" href="/app/settings/tracking" accessibilityLabel="Back to Tracking" />
          <SettingsHeading>Tracking Page</SettingsHeading>
        </s-stack>
        <SettingsCard
          heading="Order status page"
          description="A page in your store where customers look up their order with the order number and email, and follow the delivery."
        >
          <s-switch name="trackingEnabled" label="Turn on the tracking page" defaultChecked={d.trackingEnabled} value="true" />
          <s-text-field name="trackingHeading" label="Page heading" defaultValue={d.trackingHeading} />
        </SettingsCard>
        <SettingsCard heading="Link" description="Add it to your store menu, footer, or shipping emails.">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-text>
              <code style={{ fontSize: "0.9em" }}>{d.url}</code>
            </s-text>
            <s-button variant="tertiary" icon="clipboard" onClick={copy} accessibilityLabel="Copy link" />
          </s-stack>
          <s-stack direction="inline" gap="small">
            <s-button href={d.url} target="_blank">
              Open page
            </s-button>
            <s-button href="/app/analytics?tab=tracking">See lookups</s-button>
          </s-stack>
        </SettingsCard>
      </s-stack>
    </Form>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
