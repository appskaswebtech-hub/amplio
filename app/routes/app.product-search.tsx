import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { liveRuleQuery } from "../lib/product-search";
import { skuMatchVariants, skuSimilarIds } from "../lib/strategy-rules.server";
import { skuValue, SKU_NARROW_OPS, type SkuNarrow } from "../lib/strategy-config";

/**
 * Strategy editor → source dialogs: which active products the source would
 * offer right now (the dialogs' preview).
 *   GET ?collection=<Collection GID>  or  ?query=<Shopify product search>
 *       ?skuSimilar=<variant GID>&limit=N   (SKU Similarity, tested on one variant)
 *       ?skuMatch=<JSON { keywords, narrow }>  (SKU Matches: matching variants)
 *   → { count, more, products: [{ id, title, image, price, sku? }], sku? }
 */
export type SourcePreviewProduct = {
  id: string;
  title: string;
  image: string | null;
  price: number;
  /** SKU Matches: the variant's SKU (shown instead of the price). */
  sku?: string;
};

const EMPTY = { count: 0, more: false, products: [] as SourcePreviewProduct[] };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  try {
    // SKU Similarity: what it finds for one variant's SKU.
    const similar = url.searchParams.get("skuSimilar") ?? "";
    if (similar) {
      if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(similar)) return EMPTY;
      const limit = Math.max(1, Math.min(10, Number(url.searchParams.get("limit")) || 10));
      const res = await admin.graphql(
        `#graphql
        query StrategyVariantSku($id: ID!) { productVariant(id: $id) { id sku product { id } } }`,
        { variables: { id: similar } },
      );
      const v = (await res.json()).data?.productVariant;
      if (!v?.sku) return { ...EMPTY, sku: "" };
      const ids = await skuSimilarIds(admin, [v.sku], [v.product.id], limit);
      return { ...(await productsFor(admin, ids)), sku: v.sku };
    }

    // SKU Matches: the matching variants.
    const match = url.searchParams.get("skuMatch");
    if (match) {
      const cfg = JSON.parse(match) as { keywords?: unknown; narrow?: unknown };
      const keywords = (Array.isArray(cfg.keywords) ? cfg.keywords : []).map(skuValue).filter(Boolean).slice(0, 10);
      const narrow: SkuNarrow[] = (Array.isArray(cfg.narrow) ? cfg.narrow : [])
        .map((n: { op?: unknown; value?: unknown }) => ({
          op: (SKU_NARROW_OPS as readonly string[]).includes(String(n?.op)) ? (n.op as SkuNarrow["op"]) : "CONTAINS",
          value: skuValue(n?.value),
        }))
        .filter((n) => n.value)
        .slice(0, 10);
      const found = await skuMatchVariants(admin, keywords, narrow);
      return {
        count: found.length,
        more: false,
        products: found.slice(0, 6).map((v) => ({
          id: v.id,
          title: v.title && v.title !== "Default Title" ? `${v.productTitle} · ${v.title}` : v.productTitle,
          image: null,
          price: 0,
          sku: v.sku,
        })),
      };
    }

    const collection = url.searchParams.get("collection") ?? "";
    const raw = (url.searchParams.get("query") ?? "").trim().slice(0, 500);
    const query = collection
      ? liveRuleQuery({ rule: "LIVE_COLLECTION", collectionId: collection })
      : raw
        ? `status:active (${raw})`
        : null;
    if (!query) return EMPTY;
    const res = await admin.graphql(
      `#graphql
      query StrategySourcePreview($query: String!) {
        productsCount(query: $query, limit: 1000) { count precision }
        products(first: 6, query: $query, sortKey: TITLE) {
          nodes {
            id
            title
            featuredMedia { preview { image { url(transform: { maxWidth: 80, maxHeight: 80 }) } } }
            priceRangeV2 { minVariantPrice { amount } }
          }
        }
      }`,
      { variables: { query } },
    );
    const data = (await res.json()).data;
    const products: SourcePreviewProduct[] = (data?.products?.nodes ?? []).map((p) => ({
      id: p.id,
      title: p.title,
      image: p.featuredMedia?.preview?.image?.url ?? null,
      price: Number(p.priceRangeV2?.minVariantPrice?.amount ?? 0) || 0,
    }));
    return {
      count: data?.productsCount?.count ?? products.length,
      // "1000+" when Shopify stopped counting.
      more: data?.productsCount?.precision === "AT_LEAST",
      products,
    };
  } catch (e) {
    console.error("source preview failed", e);
    return { ...EMPTY, error: true };
  }
};

/** Title, image and price of these products, in this order. */
async function productsFor(
  admin: Awaited<ReturnType<typeof authenticate.admin>>["admin"],
  ids: string[],
) {
  if (!ids.length) return EMPTY;
  const res = await admin.graphql(
    `#graphql
    query StrategyPreviewProducts($ids: [ID!]!) {
      nodes(ids: $ids) {
        ... on Product {
          id
          title
          featuredMedia { preview { image { url(transform: { maxWidth: 80, maxHeight: 80 }) } } }
          priceRangeV2 { minVariantPrice { amount } }
        }
      }
    }`,
    { variables: { ids } },
  );
  type N = {
    id?: string;
    title?: string;
    featuredMedia?: { preview?: { image?: { url: string } | null } | null } | null;
    priceRangeV2?: { minVariantPrice?: { amount: string } };
  } | null;
  const products = (((await res.json()).data?.nodes ?? []) as N[])
    .filter((p): p is NonNullable<N> & { id: string } => !!p?.id)
    .map((p) => ({
      id: p.id,
      title: p.title ?? "",
      image: p.featuredMedia?.preview?.image?.url ?? null,
      price: Number(p.priceRangeV2?.minVariantPrice?.amount ?? 0) || 0,
    }));
  return { count: products.length, more: false, products: products.slice(0, 6) };
}
