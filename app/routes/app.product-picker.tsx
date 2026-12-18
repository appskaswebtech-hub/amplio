import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

/** One product row in the app's own "Select products" picker. */
export interface PickerProduct {
  id: string;
  title: string;
  image: string | null;
  /** How many variants it has. */
  variants: number;
  /** Units in stock; null when inventory isn't tracked. */
  stock: number | null;
  minPrice: number;
  maxPrice: number;
  /** First variant (what a Group of Products offers). */
  variantId: string;
  price: number;
  /** Option names, e.g. Color (Group of Products → Separate offers). */
  options: string[];
}

/** One variant row under an expanded product (Who sees it → product filters). */
export interface PickerVariant {
  id: string;
  title: string;
  price: number;
  /** Units in stock; null when inventory isn't tracked. */
  stock: number | null;
}

const STATUSES = ["ACTIVE", "DRAFT", "ARCHIVED"];
const PRODUCT_GID = /^gid:\/\/shopify\/Product\/\d+$/;
const VARIANT_GID = /^gid:\/\/shopify\/ProductVariant\/\d+$/;

/**
 * Strategy editor → Products → "Select products" (the app's own picker).
 * GET ?q=<search>&status=ACTIVE|DRAFT|ARCHIVED (empty = any status)
 *   → { products: PickerProduct[], more: boolean }
 * GET ?product=<Product GID> → { variants: PickerVariant[] } (a row expanded)
 * GET ?variantIds=<gid,…> → { parents: { [variantId]: productId } } (restoring picks)
 * A GET, so searching doesn't reload the editor's data.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const url = new URL(request.url);

  // One product's variants, for its expanded row.
  const productId = url.searchParams.get("product");
  if (productId) {
    if (!PRODUCT_GID.test(productId))
      return Response.json({ variants: [], error: true });
    try {
      const res = await admin.graphql(
        `#graphql
        query StrategyPickerVariants($id: ID!) {
          product(id: $id) {
            tracksInventory
            variants(first: 100) { nodes { id title price inventoryQuantity } }
          }
        }`,
        { variables: { id: productId } },
      );
      const product = (await res.json()).data?.product as
        | {
            tracksInventory?: boolean | null;
            variants: {
              nodes: {
                id: string;
                title: string;
                price: string;
                inventoryQuantity?: number | null;
              }[];
            };
          }
        | null
        | undefined;
      const variants: PickerVariant[] = (product?.variants.nodes ?? []).map(
        (v) => ({
          id: v.id,
          title: v.title === "Default Title" ? "" : v.title,
          price: Number(v.price) || 0,
          stock: product?.tracksInventory ? (v.inventoryQuantity ?? 0) : null,
        }),
      );
      return Response.json({ variants });
    } catch (e) {
      console.error("product picker variants", e);
      return Response.json({ variants: [], error: true });
    }
  }

  // Which product each picked variant belongs to (editing a filter with chosen variants).
  const variantParam = url.searchParams.get("variantIds");
  if (variantParam !== null) {
    const ids = variantParam
      .split(",")
      .filter((id) => VARIANT_GID.test(id))
      .slice(0, 100);
    if (!ids.length) return Response.json({ parents: {} });
    try {
      const res = await admin.graphql(
        `#graphql
        query StrategyPickerVariantParents($ids: [ID!]!) {
          nodes(ids: $ids) { ... on ProductVariant { id product { id } } }
        }`,
        { variables: { ids } },
      );
      const nodes = ((await res.json()).data?.nodes ?? []) as ({
        id?: string;
        product?: { id: string } | null;
      } | null)[];
      const parents: Record<string, string> = {};
      for (const n of nodes)
        if (n?.id && n.product) parents[n.id] = n.product.id;
      return Response.json({ parents });
    } catch (e) {
      console.error("product picker variant parents", e);
      return Response.json({ parents: {}, error: true });
    }
  }

  // Only letters, digits, spaces, - and _ so a value can't change the search syntax.
  const term = (url.searchParams.get("q") ?? "")
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .trim()
    .slice(0, 60);
  const status = (url.searchParams.get("status") ?? "").toUpperCase();
  const query = [
    term,
    STATUSES.includes(status) ? `status:${status.toLowerCase()}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  try {
    const res = await admin.graphql(
      `#graphql
      query StrategyPickerProducts($query: String) {
        products(first: 100, sortKey: TITLE, query: $query) {
          nodes {
            id
            title
            totalInventory
            tracksInventory
            featuredMedia { preview { image { url(transform: { maxWidth: 80, maxHeight: 80 }) } } }
            variantsCount { count }
            priceRangeV2 { minVariantPrice { amount } maxVariantPrice { amount } }
            options { name }
            variants(first: 1) { nodes { id price } }
          }
          pageInfo { hasNextPage }
        }
      }`,
      { variables: { query: query || null } },
    );
    const data = (await res.json()).data?.products as
      | {
          nodes: Array<{
            id: string;
            title: string;
            totalInventory?: number | null;
            tracksInventory?: boolean | null;
            featuredMedia?: {
              preview?: { image?: { url: string } | null } | null;
            } | null;
            variantsCount?: { count: number } | null;
            priceRangeV2: {
              minVariantPrice: { amount: string };
              maxVariantPrice: { amount: string };
            };
            options: { name: string }[];
            variants: { nodes: { id: string; price: string }[] };
          }>;
          pageInfo: { hasNextPage: boolean };
        }
      | undefined;
    const products: PickerProduct[] = (data?.nodes ?? [])
      .filter((p) => p.variants.nodes.length)
      .map((p) => ({
        id: p.id,
        title: p.title,
        image: p.featuredMedia?.preview?.image?.url ?? null,
        variants: p.variantsCount?.count ?? 1,
        stock: p.tracksInventory ? (p.totalInventory ?? 0) : null,
        minPrice: Number(p.priceRangeV2.minVariantPrice.amount) || 0,
        maxPrice: Number(p.priceRangeV2.maxVariantPrice.amount) || 0,
        variantId: p.variants.nodes[0].id,
        price: Number(p.variants.nodes[0].price) || 0,
        // "Title" is Shopify's option for products without variants.
        options: p.options.map((o) => o.name).filter((n) => n !== "Title"),
      }));
    return Response.json({ products, more: !!data?.pageInfo.hasNextPage });
  } catch (e) {
    console.error("product picker search", e);
    return Response.json({ products: [], more: false, error: true });
  }
};
