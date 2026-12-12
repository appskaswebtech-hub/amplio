import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { PolarisVizProvider } from "@shopify/polaris-viz";
import polarisVizStyles from "@shopify/polaris-viz/build/esm/styles.css?url";

import { authenticate } from "../shopify.server";
import { AMPLIO_VIZ_THEME } from "../components/theme";
import { BLOCK_CSS } from "../components/ui";
import { AREA_CSS } from "../components/charts";

export const links = () => [{ rel: "stylesheet", href: polarisVizStyles }];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  // eslint-disable-next-line no-undef
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();

  return (
    <AppProvider apiKey={apiKey}>
      <style>{BLOCK_CSS + AREA_CSS}</style>
      <s-app-nav>
        {/* Not shown in the menu: tells Shopify the app home is /app, not / */}
        <s-link href="/app" {...{ rel: "home" }}>
          Home
        </s-link>
        <s-link href="/app/app-blocks">App blocks</s-link>
        <s-link href="/app/strategies">Strategies</s-link>
        <s-link href="/app/analytics">Analytics</s-link>
        <s-link href="/app/integrations">Integrations</s-link>
        <s-link href="/app/settings">Settings</s-link>
      </s-app-nav>
      <PolarisVizProvider themes={{ Amplio: AMPLIO_VIZ_THEME }} defaultTheme="Amplio">
        <Outlet />
      </PolarisVizProvider>
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
