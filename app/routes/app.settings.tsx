import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useLocation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { IconTile } from "../components/ui";

// s-button supports inlineSize="fill" at runtime; the React typings omit it.
const FILL = { inlineSize: "fill" } as Record<string, string>;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  // eslint-disable-next-line no-undef
  const supportEmail = process.env.SUPPORT_EMAIL || "";
  return { handle: session.shop.replace(/\.myshopify\.com$/, ""), supportEmail };
};

const NAV = [
  { href: "/app/settings", label: "General", icon: "settings" },
  { href: "/app/settings/post-purchase", label: "Post-Purchase Editing", icon: "edit" },
  { href: "/app/settings/checkout", label: "Checkout", icon: "credit-card" },
  { href: "/app/settings/customize", label: "Customize", icon: "paint-brush-flat" },
  { href: "/app/settings/analytics", label: "Analytics", icon: "check-circle" },
  { href: "/app/settings/plan", label: "Plan", icon: "chevron-right" },
] as const;

const COLUMNS = "@container (inline-size > 760px) 236px 1fr, 1fr";

export default function SettingsLayout() {
  const { handle, supportEmail } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  const current = (href: string) =>
    href === "/app/settings"
      ? pathname === "/app/settings" || pathname === "/app/settings/" || pathname.startsWith("/app/settings/notifications")
      : pathname.startsWith(href);

  return (
    <s-page inlineSize="base">
      <s-link slot="breadcrumb-actions" href="/app">
        Home
      </s-link>
      <s-query-container>
        <s-grid gridTemplateColumns={COLUMNS} gap="large" alignItems="start">
          <s-section accessibilityLabel="Settings menu" padding="base">
            <s-stack gap="small">
              <s-stack gap="none">
                <s-heading>Settings</s-heading>
                <s-text color="subdued">{handle}</s-text>
              </s-stack>
              <s-divider />
              <s-stack gap="small-500">
                {NAV.map((n) => (
                  <s-clickable
                    key={n.href}
                    href={n.href}
                    padding="small"
                    borderRadius="base"
                    background={current(n.href) ? "subdued" : undefined}
                    accessibilityLabel={n.label}
                  >
                    <s-grid gridTemplateColumns="auto minmax(0, 1fr) auto" gap="small" alignItems="center">
                      <IconTile icon={n.icon} tone={current(n.href) ? "accent" : "neutral"} />
                      <s-text type={current(n.href) ? "strong" : undefined}>{n.label}</s-text>
                      <s-icon type="chevron-right" tone="neutral" />
                    </s-grid>
                  </s-clickable>
                ))}
              </s-stack>
              {supportEmail ? (
                <s-button variant="primary" {...FILL} href={`mailto:${supportEmail}`} target="_blank">
                  Contact support
                </s-button>
              ) : (
                <s-button variant="primary" {...FILL} disabled interestFor="support-tip">
                  Contact support
                </s-button>
              )}
              <s-tooltip id="support-tip">
                <s-text tone="critical">Coming soon</s-text>
              </s-tooltip>
            </s-stack>
          </s-section>
          <Outlet />
        </s-grid>
      </s-query-container>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
