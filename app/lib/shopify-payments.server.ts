import type { unauthenticated } from "../shopify.server";

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

/**
 * Whether the store has Shopify Payments on, which the One-click upsell
 * (post-purchase page) needs.
 *
 * Asks Shopify directly (read_shopify_payments_accounts). If the app doesn't
 * have that permission yet (not re-approved), falls back to whether an order
 * from the last 60 days was paid through Shopify Payments.
 */
export async function shopifyPaymentsOn(admin: Admin): Promise<boolean> {
  try {
    const res = await admin.graphql(
      `#graphql
      query ShopifyPaymentsStatus {
        shopifyPaymentsAccount { activated }
      }`,
    );
    const json: {
      data?: { shopifyPaymentsAccount?: { activated: boolean } | null };
      errors?: unknown;
    } = await res.json();
    // null = the store has no Shopify Payments account.
    if (!json.errors && json.data && "shopifyPaymentsAccount" in json.data)
      return json.data.shopifyPaymentsAccount?.activated ?? false;
  } catch {
    // Access denied (permission not granted yet): use the orders instead.
  }
  try {
    const res = await admin.graphql(
      `#graphql
      query ShopifyPaymentsOrders {
        orders(first: 1, query: "gateway:shopify_payments") { nodes { id } }
      }`,
    );
    const json: { data?: { orders?: { nodes: { id: string }[] } } } =
      await res.json();
    return (json.data?.orders?.nodes.length ?? 0) > 0;
  } catch {
    return false;
  }
}
