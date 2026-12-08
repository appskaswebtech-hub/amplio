import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings } from "../models/settings.server";
import { SettingsHeading, SettingsRow } from "../components/settings-ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return { trackingEnabled: s.trackingEnabled };
};

export default function TrackingSettings() {
  const { trackingEnabled } = useLoaderData<typeof loader>();
  return (
    <s-stack gap="base">
      <SettingsHeading>Tracking</SettingsHeading>
      <s-section>
        <s-stack gap="small">
          <SettingsRow
            icon="delivery"
            title="Tracking Page"
            text="Customize the branded tracking page and its notifications."
            href="/app/settings/tracking/page"
            right={trackingEnabled ? <s-badge tone="success">On</s-badge> : <s-text color="subdued">Off</s-text>}
          />
          <SettingsRow
            icon="chart-line"
            title="Tracking Dashboard"
            text="Shipments, carriers and delivery performance."
            href="/app/analytics?tab=tracking"
            right={<s-badge tone="success">Manage</s-badge>}
          />
        </s-stack>
      </s-section>
    </s-stack>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
