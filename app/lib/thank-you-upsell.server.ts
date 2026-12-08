import { unauthenticated } from "../shopify.server";
import { parseExcludedProducts } from "./edit-rules";
import { getSettings, parseJsonArray, updateSettings } from "../models/settings.server";
import type { ShopSettings } from "../models/settings.server";

import type { CountryCode, DiscountBuyerSelection } from "../types/admin.types";

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

export interface UpsellVariant {
  id: string; // numeric variant id, as used in cart permalinks
  title: string;
  /** Price the customer sees: in their market's currency when a country was given. */
  price: number;
  /** Price in the shop currency (for revenue and free-shipping maths). */
  shopPrice: number;
}

export interface UpsellProduct {
  id: string;
  title: string;
  image: string | null;
  currency: string;
  variants: UpsellVariant[];
  /** true when the upsell discount code applies to this product */
  discounted?: boolean;
}

const errorsOf = (list?: Array<{ message: string }> | null) =>
  list && list.length ? list.map((e) => e.message).join(", ") : null;

/**
 * Keeps one discount code in sync with the thank-you upsell settings:
 * "<percent>% off the selected products". Re-created whenever the products or
 * the percentage change, deleted when the upsell is turned off.
 */
export async function syncUpsellDiscount(admin: Admin, settings: ShopSettings) {
  const productIds = parseJsonArray(settings.tyUpsellProductIds);
  const percent = Math.min(Math.max(settings.tyUpsellDiscount, 0), 90);
  const wanted =
    settings.tyUpsellEnabled && productIds.length && percent > 0
      ? `${percent}|${[...productIds].sort().join(",")}`
      : "";

  if (wanted === settings.tyUpsellSyncedKey && (!wanted || settings.tyUpsellDiscountId)) {
    return { ok: true as const };
  }

  // Remove the old code first; it no longer matches the settings.
  if (settings.tyUpsellDiscountId) {
    const res = await admin.graphql(
      `#graphql
      mutation ThankYouUpsellDiscountDelete($id: ID!) {
        discountCodeDelete(id: $id) {
          deletedCodeDiscountId
          userErrors { field message }
        }
      }`,
      { variables: { id: settings.tyUpsellDiscountId } },
    );
    await res.json(); // already deleted in admin is fine
  }

  if (!wanted) {
    await updateSettings(settings.shop, {
      tyUpsellDiscountId: "",
      tyUpsellDiscountCode: "",
      tyUpsellSyncedKey: "",
    });
    return { ok: true as const };
  }

  const code = `THANKS${percent}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const res = await admin.graphql(
    `#graphql
    mutation ThankYouUpsellDiscountCreate($discount: DiscountCodeBasicInput!) {
      discountCodeBasicCreate(basicCodeDiscount: $discount) {
        codeDiscountNode { id }
        userErrors { field message }
      }
    }`,
    {
      variables: {
        discount: {
          title: `Amplio thank-you upsell (${percent}% off)`,
          code,
          startsAt: new Date().toISOString(),
          context: { all: "ALL" as DiscountBuyerSelection },
          customerGets: {
            value: { percentage: percent / 100 },
            items: { products: { productsToAdd: productIds } },
          },
          combinesWith: { orderDiscounts: false, productDiscounts: false, shippingDiscounts: true },
        },
      },
    },
  );
  const { data } = await res.json();
  const error = errorsOf(data?.discountCodeBasicCreate?.userErrors);
  const id = data?.discountCodeBasicCreate?.codeDiscountNode?.id;
  if (error || !id) {
    await updateSettings(settings.shop, {
      tyUpsellDiscountId: "",
      tyUpsellDiscountCode: "",
      tyUpsellSyncedKey: "",
    });
    return { ok: false as const, error: error || "Could not create the discount code." };
  }

  await updateSettings(settings.shop, {
    tyUpsellDiscountId: id,
    tyUpsellDiscountCode: code,
    tyUpsellSyncedKey: wanted,
  });
  return { ok: true as const };
}

/** Products for the thank-you upsell, with their available variants. */
/**
 * Active products with their available variants. With `country`, prices and
 * currency are the ones of that country's Shopify Market (contextual pricing:
 * market currency, price lists and rounding).
 */
export async function loadUpsellProducts(shop: string, ids: string[], country?: string | null): Promise<UpsellProduct[]> {
  if (!ids.length) return [];
  const local = !!country && /^[A-Z]{2}$/.test(country.toUpperCase());
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(
    `#graphql
    query ThankYouUpsellProducts($ids: [ID!]!, $country: CountryCode!, $local: Boolean!) {
      shop { currencyCode }
      nodes(ids: $ids) {
        ... on Product {
          id
          title
          status
          featuredMedia { preview { image { url(transform: { maxWidth: 200, maxHeight: 200 }) } } }
          variants(first: 20) {
            nodes {
              id
              title
              price
              availableForSale
              contextualPricing(context: { country: $country }) @include(if: $local) { price { amount currencyCode } }
            }
          }
        }
      }
    }`,
    { variables: { ids: ids.slice(0, 12), country: (local ? country!.toUpperCase() : "US") as CountryCode, local } },
  );
  const { data } = await res.json();
  const currency = (data?.shop?.currencyCode as string) || "USD";
  type Node = {
    id?: string;
    title: string;
    status: string;
    featuredMedia?: { preview?: { image?: { url: string } | null } | null } | null;
    variants: {
      nodes: Array<{
        id: string;
        title: string;
        price: string;
        availableForSale: boolean;
        contextualPricing?: { price: { amount: string; currencyCode: string } } | null;
      }>;
    };
  };
  return ((data?.nodes ?? []) as Array<Node | null>)
    .filter((n): n is Node => !!n?.id && n.status === "ACTIVE")
    .map((n) => ({
      id: n.id!,
      title: n.title,
      image: n.featuredMedia?.preview?.image?.url ?? null,
      currency: n.variants.nodes.find((v) => v.contextualPricing)?.contextualPricing?.price.currencyCode ?? currency,
      variants: n.variants.nodes
        .filter((v) => v.availableForSale)
        .map((v) => ({
          id: v.id.split("/").pop()!,
          title: v.title === "Default Title" ? "" : v.title,
          price: Number(v.contextualPricing?.price.amount ?? v.price),
          shopPrice: Number(v.price),
        })),
    }))
    .filter((p) => p.variants.length > 0);
}

const BEST_SELLER_TTL = 3_600_000;
const bestSellerCache = new Map<string, { at: number; ids: string[] }>();

/**
 * Product IDs ordered by units sold in the last 30 days (from up to 250
 * orders). Cached per shop for an hour so thank-you pages stay fast.
 */
export async function bestSellerIds(shop: string, limit = 12): Promise<string[]> {
  const hit = bestSellerCache.get(shop);
  if (hit && Date.now() - hit.at < BEST_SELLER_TTL) return hit.ids.slice(0, limit);

  const { admin } = await unauthenticated.admin(shop);
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const units = new Map<string, number>();
  let after: string | null = null;
  for (let page = 0; page < 5; page++) {
    const res: Response = await admin.graphql(
      `#graphql
      query UpsellBestSellers($after: String, $query: String) {
        orders(first: 50, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
          pageInfo { hasNextPage endCursor }
          nodes { lineItems(first: 10) { nodes { quantity product { id } } } }
        }
      }`,
      { variables: { after, query: `created_at:>=${since} -status:cancelled` } },
    );
    const json: {
      data?: {
        orders?: {
          pageInfo: { hasNextPage: boolean; endCursor?: string | null };
          nodes: { lineItems: { nodes: { quantity: number; product?: { id: string } | null }[] } }[];
        };
      };
    } = await res.json();
    const orders = json.data?.orders;
    if (!orders) break;
    for (const o of orders.nodes)
      for (const li of o.lineItems.nodes)
        if (li.product?.id) units.set(li.product.id, (units.get(li.product.id) ?? 0) + li.quantity);
    if (!orders.pageInfo.hasNextPage) break;
    after = orders.pageInfo.endCursor ?? null;
  }
  const ids = [...units].sort((a, b) => b[1] - a[1]).map(([id]) => id).slice(0, 24);
  bestSellerCache.set(shop, { at: Date.now(), ids });
  return ids.slice(0, limit);
}

/** How many cards the grid aims to show (two pages of four). */
const GRID_TARGET = 8;

/** Public payload for the extension, or null when there's nothing to show. */
export async function thankYouUpsellConfig(shop: string) {
  const settings = await getSettings(shop);
  if (!settings.tyUpsellEnabled) return null;
  const pickedIds = parseJsonArray(settings.tyUpsellProductIds);
  const hasCode = !!settings.tyUpsellDiscountCode;

  let ids = pickedIds;
  if (settings.tyUpsellFillBestSellers && pickedIds.length < GRID_TARGET) {
    const best = await bestSellerIds(shop).catch(() => [] as string[]);
    // Product exclusions (Settings → Post-Purchase Editing) never fill the grid.
    const excluded = new Set(parseExcludedProducts(settings.productExclusions).map((p) => p.id));
    ids = [...pickedIds, ...best.filter((id) => !pickedIds.includes(id) && !excluded.has(id))].slice(
      0,
      Math.max(GRID_TARGET, pickedIds.length),
    );
  }
  const picked = new Set(pickedIds);
  const products = (await loadUpsellProducts(shop, ids)).map((p) => ({
    ...p,
    discounted: hasCode && picked.has(p.id),
  }));
  if (!products.length) return null;
  return {
    heading: settings.tyUpsellHeading,
    subheading: settings.tyUpsellSubheading,
    buttonText: settings.tyUpsellButtonText,
    discountPercent: hasCode ? settings.tyUpsellDiscount : 0,
    code: settings.tyUpsellDiscountCode,
    compact: settings.tyUpsellCompact,
    shopDomain: shop,
    products,
  };
}
