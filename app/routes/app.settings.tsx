import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, Outlet, useLoaderData, useLocation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { SETTINGS_STYLE } from "../components/settings-ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  // eslint-disable-next-line no-undef
  const supportEmail = process.env.SUPPORT_EMAIL || "";
  return {
    handle: session.shop.replace(/\.myshopify\.com$/, ""),
    supportEmail,
  };
};

const NAV = [
  { href: "/app/settings", label: "General", icon: "settings" },
  {
    href: "/app/settings/post-purchase",
    label: "Post-Purchase Editing",
    icon: "edit",
  },
  { href: "/app/settings/checkout", label: "Checkout", icon: "credit-card" },
  {
    href: "/app/settings/customize",
    label: "Customize",
    icon: "paint-brush-flat",
  },
  { href: "/app/settings/tracking", label: "Tracking", icon: "info" },
  { href: "/app/settings/analytics", label: "Analytics", icon: "check-circle" },
  { href: "/app/settings/plan", label: "Plan", icon: "chevron-right" },
] as const;

const STYLE = `
.pp-set { container-type:inline-size; }
.pp-set-grid { display:grid; gap:20px; grid-template-columns:1fr; max-width:840px; margin:0 auto; align-items:start; }
@container (inline-size > 760px) { .pp-set-grid { grid-template-columns:236px 1fr; } }
.pp-set-nav { background:#fff; border:1px solid #e3e3e3; border-radius:12px; padding:16px; display:flex; flex-direction:column; gap:4px; }
@container (inline-size > 760px) { .pp-set-nav { position:sticky; top:16px; } }
.pp-set-nav-head { padding-bottom:12px; margin-bottom:6px; border-bottom:1px solid #e3e3e3; }
.pp-set-nav-head b { display:block; font-size:13px; }
.pp-set-nav-head span { color:#616161; font-size:12px; }
.pp-set-nav .pp-nav-link { display:flex; align-items:center; gap:10px; padding:9px 10px; border-radius:8px; color:inherit; text-decoration:none; font-size:13px; border-bottom:1px solid #f1f1f1; }
.pp-set-nav .pp-nav-link:nth-last-child(2) { border-bottom:none; }
.pp-set-nav .pp-nav-link:hover { background:#f7f7f7; }
.pp-set-nav .pp-nav-link:focus-visible { outline:2px solid #005bd3; outline-offset:-2px; }
.pp-set-nav .pp-nav-link[aria-current="page"] { background:#f1f1f1; font-weight:500; }
.pp-set-nav .pp-nav-link .grow { flex:1; }
.pp-set-nav .pp-set-support { all:unset; box-sizing:border-box; margin-top:10px; width:100%; text-align:center; background:#303030; color:#fff; border-radius:8px;
  padding:6px 10px; font-size:13px; font-weight:600; cursor:pointer; }
.pp-set-nav .pp-set-support:hover { background:#1a1a1a; }
.pp-set-nav .pp-set-support:focus-visible { outline:2px solid #005bd3; outline-offset:2px; }
.pp-set-nav .pp-set-support[aria-disabled="true"] { opacity:.5; cursor:not-allowed; }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .pp-set-nav { background:transparent; border-color:#333; }
  :root:where(:not([data-theme="light"])) .pp-set-nav .pp-nav-link:hover, :root:where(:not([data-theme="light"])) .pp-set-nav .pp-nav-link[aria-current="page"] { background:#2a2a2a; }
}
`;

export default function SettingsLayout() {
  const { handle, supportEmail } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  const current = (href: string) =>
    href === "/app/settings"
      ? pathname === "/app/settings" ||
        pathname === "/app/settings/" ||
        pathname.startsWith("/app/settings/notifications")
      : pathname.startsWith(href);

  const general = pathname === "/app/settings" || pathname === "/app/settings/";
  const themed =
    general ||
    ["post-purchase", "checkout", "customize", "tracking", "analytics"].some(
      (section) =>
        pathname === `/app/settings/${section}` ||
        pathname.startsWith(`/app/settings/${section}/`),
    );
  const content = (
    <>
      <style>{STYLE + SETTINGS_STYLE}</style>
      {themed ? (
        <Link className="gs-home" to="/app">
          Home
        </Link>
      ) : (
        <s-link slot="breadcrumb-actions" href="/app">
          Home
        </s-link>
      )}
      <div className="pp-set">
        <div className="pp-set-grid">
          <nav className="pp-set-nav" aria-label="Settings">
            <div className="pp-set-nav-head">
              <b>Settings</b>
              <span>{handle}</span>
            </div>
            {NAV.map((n) => (
              <Link
                key={n.href}
                to={n.href}
                className="pp-nav-link"
                aria-current={current(n.href) ? "page" : undefined}
              >
                <s-icon type={n.icon} />
                <span className="grow">{n.label}</span>
                <s-icon type="chevron-right" />
              </Link>
            ))}
            {supportEmail ? (
              <a
                className="pp-set-support"
                href={`mailto:${supportEmail}`}
                style={{ display: "block" }}
              >
                Contact support
              </a>
            ) : (
              <span
                className="pp-set-support"
                aria-disabled="true"
                title="Set SUPPORT_EMAIL in the app's environment"
              >
                Contact support
              </span>
            )}
          </nav>
          <div>
            <Outlet />
          </div>
        </div>
      </div>
    </>
  );
  return themed ? (
    <main className="pp-set-shell">{content}</main>
  ) : (
    <s-page inlineSize="large">{content}</s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
