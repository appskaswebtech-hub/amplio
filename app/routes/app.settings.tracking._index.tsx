import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings } from "../models/settings.server";
import {
  ThemeSettingsHeading as SettingsHeading,
  GeneralRow as SettingsRow,
  SettingsWave,
  GENERAL_STYLE,
  POST_STYLE,
} from "../components/settings-theme";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return { trackingEnabled: s.trackingEnabled };
};

export default function TrackingSettings() {
  const { trackingEnabled } = useLoaderData<typeof loader>();
  return (
    <div className="gs-page gs-post-page gs-tracking-page">
      <style>{GENERAL_STYLE + POST_STYLE}</style>
      <SettingsWave />
      <SettingsHeading icon="location">Tracking</SettingsHeading>
      <section className="gs-card gs-post-rows">
        <s-stack gap="small">
          <SettingsRow
            icon="delivery"
            title="Tracking Page"
            text="Customize the branded tracking page and its notifications."
            href="/app/settings/tracking/page"
            right={
              trackingEnabled ? (
                <s-badge tone="success">On</s-badge>
              ) : (
                <span>Off</span>
              )
            }
          />
          <SettingsRow
            icon="chart-line"
            title="Tracking Dashboard"
            text="Shipments, carriers and delivery performance."
            href="/app/analytics?tab=tracking"
            right={<s-badge tone="success">Manage</s-badge>}
          />
        </s-stack>
      </section>
    </div>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
