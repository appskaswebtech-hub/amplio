import { useEffect } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { Form, Link, useActionData, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { form, getSettings, updateSettings } from "../models/settings.server";
import {
  GeneralCard as SettingsCard,
  ThemeSettingsHeading as SettingsHeading,
  GeneralIcon,
  SettingsField,
  SettingsButton,
  SettingsText,
  SettingsWave,
  GENERAL_STYLE,
  POST_STYLE,
} from "../components/settings-theme";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [s, res] = await Promise.all([
    getSettings(session.shop),
    admin.graphql(`#graphql
      query SettingsTrackingShop { shop { primaryDomain { host } } }`),
  ]);
  const host =
    ((await res.json()).data?.shop?.primaryDomain?.host as string) ||
    session.shop;
  return {
    trackingEnabled: s.trackingEnabled,
    trackingHeading: s.trackingHeading,
    url: `https://${host}/apps/track`,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  await updateSettings(session.shop, {
    trackingEnabled: form.bool(fd, "trackingEnabled"),
    trackingHeading:
      form.str(fd, "trackingHeading").slice(0, 80) || "Track your order",
  });
  return { ok: true, message: "Tracking settings saved" };
};

const TRACKING_STYLE = `
.gs-tracking-back { text-decoration:none; padding:8px; width:36px; height:36px; }.gs-tracking-back .gs-icon { width:22px; height:22px; }.gs-tracking-toggle { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:12px; border:1px solid #d6e2f8; border-radius:12px; background:linear-gradient(110deg,#f5f9ff,#edf3ff); font-size:14px; font-weight:650; color:#15284a; cursor:pointer; }.gs-tracking-toggle input { appearance:none; position:relative; width:44px; height:24px; flex:none; margin:0; border:0; border-radius:20px; background:#aab9d0; box-shadow:inset 0 1px 2px #60728d33; cursor:pointer; }.gs-tracking-toggle input::before { content:""; position:absolute; left:3px; top:3px; width:18px; height:18px; border-radius:50%; background:#fff; box-shadow:0 2px 3px #3b527b44; transition:transform .15s; }.gs-tracking-toggle input:checked { background:linear-gradient(100deg,#008cff,#0751ff); }.gs-tracking-toggle input:checked::before { transform:translateX(20px); }.gs-tracking-editor .gs-post-button { text-decoration:none; }.gs-tracking-editor code { overflow-wrap:anywhere; color:#234f9b; background:#edf4ff; border-radius:8px; padding:6px 9px; }.gs-tracking-editor .gs-heading { margin:0; }
@media(prefers-reduced-motion:reduce) { .gs-tracking-toggle input::before { transition:none; } }
`;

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
      shopify.toast.show("Couldn't copy, select the link instead", {
        isError: true,
      });
    }
  }

  return (
    <Form
      method="post"
      data-save-bar
      data-discard-confirmation
      className="gs-page gs-post-page gs-tracking-editor"
    >
      <style>{GENERAL_STYLE + POST_STYLE + TRACKING_STYLE}</style>
      <SettingsWave />
      <s-stack gap="base">
        <s-stack direction="inline" gap="small" alignItems="center">
          <Link
            className="gs-post-button gs-tracking-back"
            to="/app/settings/tracking"
            aria-label="Back to Tracking"
          >
            <GeneralIcon name="back" />
          </Link>
          <SettingsHeading icon="location">Tracking Page</SettingsHeading>
        </s-stack>
        <SettingsCard
          heading="Order status page"
          description="A page in your store where customers look up their order with the order number and email, and follow the delivery."
        >
          <label className="gs-tracking-toggle">
            <span>Turn on the tracking page</span>
            <input
              type="checkbox"
              name="trackingEnabled"
              defaultChecked={d.trackingEnabled}
              value="true"
            />
          </label>
          <SettingsField
            name="trackingHeading"
            label="Page heading"
            defaultValue={d.trackingHeading}
          />
        </SettingsCard>
        <SettingsCard
          heading="Link"
          description="Add it to your store menu, footer, or shipping emails."
        >
          <s-stack direction="inline" gap="small" alignItems="center">
            <SettingsText>
              <code style={{ fontSize: "0.9em" }}>{d.url}</code>
            </SettingsText>
            <SettingsButton
              variant="tertiary"
              icon="clipboard"
              onClick={copy}
              accessibilityLabel="Copy link"
            />
          </s-stack>
          <s-stack direction="inline" gap="small">
            <a
              className="gs-post-button gs-post-button-primary"
              href={d.url}
              target="_blank"
              rel="noreferrer"
            >
              Open page
            </a>
            <Link className="gs-post-button" to="/app/analytics?tab=tracking">
              See lookups
            </Link>
          </s-stack>
        </SettingsCard>
      </s-stack>
    </Form>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
