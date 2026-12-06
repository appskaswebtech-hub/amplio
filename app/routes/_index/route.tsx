import { useEffect } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { redirect, Form, useLoaderData, useNavigate } from "react-router";

import db from "../../db.server";
import { login } from "../../shopify.server";
import { debugLog } from "../../lib/debug-log.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  debugLog("index", {
    search: url.search.replace(/(id_token|hmac|session)=[^&]+/g, "$1=…"),
    dest: request.headers.get("sec-fetch-dest"),
    referer: request.headers.get("referer"),
  });

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  // Opened inside Shopify admin without ?shop (iframe reload, dev preview
  // restart…): don't show the login form, reopen the app the proper way.
  const embedded =
    request.headers.get("sec-fetch-dest") === "iframe" ||
    url.searchParams.has("host") ||
    url.searchParams.get("embedded") === "1";

  // With a single installed store (dev), we know which admin to go back to.
  const shops = embedded
    ? await db.session.findMany({ where: { isOnline: false }, select: { shop: true }, distinct: ["shop"], take: 2 })
    : [];

  // Rebuild the parameters the admin normally sends; /app then gets a fresh
  // session token through App Bridge.
  if (shops.length === 1) {
    const shop = shops[0].shop;
    const host = Buffer.from(`admin.shopify.com/store/${shop.replace(/.myshopify.com$/, "")}`).toString("base64");
    throw redirect(`/app?embedded=1&shop=${encodeURIComponent(shop)}&host=${encodeURIComponent(host)}`);
  }

  return {
    showForm: Boolean(login),
    embedded,
    apiKey: process.env.SHOPIFY_API_KEY || "",
    knownShop: shops.length === 1 ? shops[0].shop : null,
  };
};

export default function App() {
  const { showForm, embedded, apiKey, knownShop } = useLoaderData<typeof loader>();

  const navigate = useNavigate();
  // The server can't always tell it's inside the admin; the browser can.
  useEffect(() => {
    if (embedded || window.top === window.self) return;
    // Already running in the admin (App Bridge loaded): just go to the app.
    if ((window as unknown as { shopify?: unknown }).shopify) navigate("/app", { replace: true });
    else window.location.replace("/?embedded=1");
  }, [embedded, navigate]);

  if (embedded) return <Reopen apiKey={apiKey} knownShop={knownShop} />;

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Amplio</h1>
        <p className={styles.text}>
          Post-purchase upsells and self-serve order editing for your Shopify store.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>One-click upsells</strong>. Offer a product right after checkout. Customers add it
            without entering payment details again.
          </li>
          <li>
            <strong>Order editing</strong>. Customers change their address, items or cancel on their own,
            so you get fewer support tickets.
          </li>
          <li>
            <strong>Order tracking</strong>. A branded tracking page that answers &quot;where is my
            order?&quot; for you.
          </li>
        </ul>
      </div>
    </div>
  );
}

/**
 * Inside the admin without ?shop. App Bridge usually knows the shop: then go
 * straight to /app. Otherwise reload the admin page of the app, which opens it
 * again with the right parameters.
 */
function Reopen({ apiKey, knownShop }: { apiKey: string; knownShop: string | null }) {
  const adminUrl = knownShop ? `https://${knownShop}/admin/apps/${apiKey}` : null;

  useEffect(() => {
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      const shop = (window as unknown as { shopify?: { config?: { shop?: string } } }).shopify?.config?.shop;
      if (shop) {
        window.clearInterval(timer);
        window.location.replace(`/app?shop=${encodeURIComponent(shop)}&embedded=1`);
        return;
      }
      if (tries >= 30) {
        // ~3 s without App Bridge: reload the app's admin page.
        window.clearInterval(timer);
        if (adminUrl) {
          try {
            window.top!.location.href = adminUrl;
          } catch {
            /* needs a click: the button below */
          }
        }
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [adminUrl]);

  return (
    <div className={styles.index}>
      <script src="https://cdn.shopify.com/shopifycloud/app-bridge.js" data-api-key={apiKey} />
      <div className={styles.content}>
        <p className={styles.text}>Loading Amplio…</p>
        {adminUrl ? (
          <p>
            Taking too long?{" "}
            <a href={adminUrl} target="_top">
              Open Amplio again
            </a>
          </p>
        ) : null}
      </div>
    </div>
  );
}
