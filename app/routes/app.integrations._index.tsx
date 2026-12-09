import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings } from "../models/settings.server";
import { Hero, IconTile } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return { webshipper: !!s.webshipperAccount && !!s.webshipperToken };
};

export default function Integrations() {
  const { webshipper } = useLoaderData<typeof loader>();
  const items = [
    {
      key: "webshipper",
      title: "Webshipper",
      text: "Let customers change their pickup point. The new parcel shop is written to the Webshipper order.",
      icon: "delivery" as const,
      connected: webshipper,
      href: "/app/integrations/webshipper",
    },
  ];

  return (
    <s-page heading="Integrations">
      <s-stack gap="base">
        <Hero icon="connect" title="Integrations" subtitle="Connect the app to the shipping tools you already use." />
        <s-section padding="none">
          {items.map((i, idx) => (
            <s-box
              key={i.key}
              padding="base"
              {...(idx
                ? {
                    borderStyle: "solid none none none",
                    borderWidth: "base",
                    borderColor: "base",
                  }
                : {})}
            >
              <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
                <IconTile icon={i.icon} tone={i.connected ? "accent" : "neutral"} />
                <s-stack gap="small-500">
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-text type="strong">{i.title}</s-text>
                    <s-badge tone={i.connected ? "success" : "warning"} icon={i.connected ? "status-active" : "alert-circle"}>
                      {i.connected ? "Connected" : "Not connected"}
                    </s-badge>
                  </s-stack>
                  <s-text color="subdued">{i.text}</s-text>
                </s-stack>
                <s-button href={i.href} variant={i.connected ? "secondary" : "primary"}>
                  {i.connected ? "Manage" : "Connect"}
                </s-button>
              </s-grid>
            </s-box>
          ))}
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
