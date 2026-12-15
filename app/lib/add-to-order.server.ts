import { unauthenticated } from "../shopify.server";
import { type ShopSettings } from "../models/settings.server";
import { parseExcludedProducts } from "./edit-rules";
import { bestSellerIds, loadUpsellProducts, type UpsellProduct } from "./thank-you-upsell.server";

/**
 * Products a customer can add to their order from the thank-you page:
 * the products the shopper recently viewed (Recently Viewed Tracker app embed)
 * and best sellers, when "Fill empty slots with best sellers" is on (App blocks →
 * Upsell Products (Grid)). The strategy's own products come first, from the
 * strategy itself. Product exclusions (Settings → Post-Purchase Editing) are never offered.
 */
export async function suggestedProducts(
  shop: string,
  settings: ShopSettings,
  recentIds: string[] = [],
  country?: string | null,
): Promise<UpsellProduct[]> {
  const excluded = new Set(parseExcludedProducts(settings.productExclusions).map((p) => p.id));
  if (!settings.tyUpsellFillBestSellers) return [];
  const best = await bestSellerIds(shop).catch(() => [] as string[]);
  const ids = [...new Set([...recentIds, ...best])].filter((id) => !excluded.has(id)).slice(0, 8);
  return loadUpsellProducts(shop, ids, country);
}

/** Search active products by title (for the "Search for products" field). */
export async function searchProducts(shop: string, settings: ShopSettings, q: string, country?: string | null): Promise<UpsellProduct[]> {
  // Keep letters, digits and spaces: the rest would change the search syntax.
  const term = q.replace(/[^\p{L}\p{N} ]/gu, " ").trim().slice(0, 60);
  if (!term) return [];
  const { admin } = await unauthenticated.admin(shop);
  const words = term.split(/\s+/).map((w) => `title:*${w}*`).join(" ");
  const res = await admin.graphql(
    `#graphql
    query AddToOrderSearch($query: String!) {
      products(first: 12, query: $query) { nodes { id } }
    }`,
    { variables: { query: `status:active ${words}` } },
  );
  const { data } = await res.json();
  const excluded = new Set(parseExcludedProducts(settings.productExclusions).map((p) => p.id));
  const ids = ((data?.products?.nodes ?? []) as { id: string }[]).map((n) => n.id).filter((id) => !excluded.has(id));
  return loadUpsellProducts(shop, ids, country);
}

/** True when the variant can be sold and its product may be offered. */
export async function canOfferVariant(shop: string, settings: ShopSettings, variantGid: string) {
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(
    `#graphql
    query AddToOrderVariant($id: ID!) {
      productVariant(id: $id) { availableForSale product { id status } }
    }`,
    { variables: { id: variantGid } },
  );
  const { data } = await res.json();
  const v = data?.productVariant;
  if (!v?.availableForSale || v.product?.status !== "ACTIVE") return false;
  const excluded = new Set(parseExcludedProducts(settings.productExclusions).map((p) => p.id));
  return !excluded.has(v.product.id);
}
