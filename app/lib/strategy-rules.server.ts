import { unauthenticated } from "../shopify.server";
import { bestSellerIds } from "./thank-you-upsell.server";
import { getIntegrationData } from "./integrations.server";
import { liveRuleQuery } from "./product-search";
import {
  GUEST,
  RULE_PLACEMENTS,
  skuMatches,
  skuTerms,
  type SkuNarrow,
  type CustomerFacts,
  type OrderFacts,
  type OfferModule,
  type OfferRule,
  type RuleKind,
} from "./strategy-config";

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

/** What a rule needs to know about the order. */
export interface RuleContext {
  productIds: string[]; // product GIDs in the order / cart
  recentIds?: string[]; // product GIDs the shopper viewed (app embed)
}

/** Products per rule. */
const RULE_LIMIT = 8;
const toGid = (id: string | number) =>
  String(id).startsWith("gid://") ? String(id) : `gid://shopify/Product/${id}`;
const numeric = (gid: string) => gid.split("/").pop() ?? "";
/** Text safe inside a quoted search value. */
const searchValue = (v: string) =>
  v
    .replace(/[\\'"]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);

export const ruleWorksOn = (rule: RuleKind, placement: string) =>
  !RULE_PLACEMENTS[rule] || RULE_PLACEMENTS[rule]!.includes(placement);

type ProductNode = {
  id: string;
  title: string;
  status: string;
  featuredMedia?: {
    preview?: { image?: { url: string } | null } | null;
  } | null;
  variants: {
    nodes: { id: string; price: string; availableForSale: boolean }[];
  };
};
const PRODUCT_FIELDS = `id title status featuredMedia { preview { image { url } } } variants(first: 5) { nodes { id price availableForSale } }`;

/** Active products with a sellable variant, as modules, in the given order. */
function toModules(
  nodes: (ProductNode | null | undefined)[],
  kind: RuleKind,
): OfferModule[] {
  const out: OfferModule[] = [];
  for (const p of nodes) {
    if (!p?.id || p.status !== "ACTIVE") continue;
    const v = p.variants.nodes.find((x) => x.availableForSale);
    if (!v) continue;
    out.push({
      productId: p.id,
      variantId: v.id,
      title: p.title,
      image: p.featuredMedia?.preview?.image?.url ?? null,
      price: Number(v.price) || 0,
      source: RULE_SOURCE[kind],
    });
  }
  return out;
}

const RULE_SOURCE: Record<RuleKind, string> = {
  BEST_PRODUCT: "best sellers",
  RECENT: "recently viewed",
  CART: "the order",
  METAFIELD: "product metafields",
  SAME: "more from the same",
  CLERK: "Clerk.io",
  RELEWISE: "Relewise",
  STORE_WIDE: "store-wide",
  RELATED: "related products",
  COMPLEMENTARY: "complementary products",
  LIVE_COLLECTION: "collection",
  LIVE_SEARCH: "keyword search",
  SKU_SIMILAR: "similar SKUs",
  SKU_MATCH: "SKU matches",
};

/**
 * Shopify Search & Discovery recommendations (Storefront API) for the bought
 * products: RELATED = similar items, COMPLEMENTARY = the pairs the merchant set.
 * Products not published to the online store give none. Untagged query: the
 * codegen only knows the Admin schema.
 */
async function recommendedIds(
  shop: string,
  productIds: string[],
  intent: "RELATED" | "COMPLEMENTARY",
) {
  const { storefront } = await unauthenticated.storefront(shop);
  const lists = await Promise.all(
    productIds.slice(0, 5).map(async (productId) => {
      const res = await storefront.graphql(
        `query StrategyRuleRecommendations($productId: ID!, $intent: ProductRecommendationIntent!) {
          productRecommendations(productId: $productId, intent: $intent) { id }
        }`,
        { variables: { productId, intent } },
      );
      const json = (await res.json()) as {
        data?: { productRecommendations?: { id: string }[] | null };
      };
      return (json.data?.productRecommendations ?? []).map((p) => p.id);
    }),
  );
  // Interleave, so every bought product gets its first recommendation in early.
  const out: string[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++)
    for (const l of lists) if (l[i] && !out.includes(l[i])) out.push(l[i]);
  return out;
}

async function productsByIds(admin: Admin, ids: string[], kind: RuleKind) {
  const list = [...new Set(ids.map(toGid))].slice(0, 30);
  if (!list.length) return [];
  const res = await admin.graphql(
    `
    query StrategyRuleProducts($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { ${PRODUCT_FIELDS} } } }`,
    { variables: { ids: list } },
  );
  return toModules(
    ((await res.json()).data?.nodes ?? []) as ProductNode[],
    kind,
  );
}

/** SKUs of these products' variants (SKU Similarity). */
export async function boughtSkus(admin: Admin, productIds: string[]) {
  const ids = [...new Set(productIds.map(toGid))].slice(0, 10);
  if (!ids.length) return [];
  const res = await admin.graphql(
    `#graphql
    query StrategyBoughtSkus($ids: [ID!]!) {
      nodes(ids: $ids) { ... on Product { id variants(first: 20) { nodes { sku } } } }
    }`,
    { variables: { ids } },
  );
  const nodes = ((await res.json()).data?.nodes ?? []) as ({
    variants?: { nodes: { sku?: string | null }[] };
  } | null)[];
  return [
    ...new Set(
      nodes.flatMap((n) => n?.variants?.nodes.map((v) => v.sku ?? "") ?? []).filter(Boolean),
    ),
  ];
}

export type SkuVariant = {
  id: string;
  sku: string;
  title: string;
  productId: string;
  productTitle: string;
};

/** Active products' variants found by a search (with their SKUs). */
async function findVariants(admin: Admin, query: string, first = 100): Promise<SkuVariant[]> {
  const res = await admin.graphql(
    `#graphql
    query StrategySkuVariants($query: String!, $first: Int!) {
      productVariants(first: $first, query: $query) { nodes { id sku title product { id title status } } }
    }`,
    { variables: { query, first } },
  );
  type V = { id: string; sku?: string | null; title: string; product: { id: string; title: string; status: string } };
  return (((await res.json()).data?.productVariants?.nodes ?? []) as V[])
    .filter((v) => v.product.status === "ACTIVE" && v.sku)
    .map((v) => ({
      id: v.id,
      sku: v.sku!,
      title: v.title,
      productId: v.product.id,
      productTitle: v.product.title,
    }));
}

/** SKU Similarity: products whose SKUs share the most terms with these SKUs (not `exclude`). */
export async function skuSimilarIds(admin: Admin, skus: string[], exclude: string[], limit: number) {
  const terms = [...new Set(skus.flatMap(skuTerms))].slice(0, 8);
  if (!terms.length) return [];
  const found = await findVariants(admin, terms.map((t) => `sku:${t}*`).join(" OR "));
  const skip = new Set(exclude.map(toGid));
  const score = new Map<string, number>();
  for (const v of found) {
    if (skip.has(v.productId)) continue;
    const shared = skuTerms(v.sku).filter((t) => terms.includes(t)).length;
    if (shared) score.set(v.productId, Math.max(score.get(v.productId) ?? 0, shared));
  }
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}

/** SKU Matches: variants whose SKU contains a keyword and passes the narrow rules. */
export async function skuMatchVariants(admin: Admin, keywords: string[], narrow: SkuNarrow[]) {
  const kw = keywords.map((k) => k.trim()).filter(Boolean);
  if (!kw.length) return [];
  const found = await findVariants(
    admin,
    kw.map((k) => `(sku:${k}* OR '${k}')`).join(" OR "),
    250,
  );
  return found.filter((v) => skuMatches(v.sku, kw, narrow));
}

async function productsByQuery(
  admin: Admin,
  query: string,
  kind: RuleKind,
  first = 20,
) {
  const res = await admin.graphql(
    `
    query StrategyRuleSearch($query: String!, $first: Int!) { products(first: $first, query: $query) { nodes { ${PRODUCT_FIELDS} } } }`,
    { variables: { query, first } },
  );
  return toModules(
    ((await res.json()).data?.products?.nodes ?? []) as ProductNode[],
    kind,
  );
}

/** Recommended product ids from Clerk.io / Relewise, kept 10 minutes per shop, module and order products. */
const RECOMMENDATION_TTL = 10 * 60_000;
const recommendationCache = new Map<string, { at: number; ids: string[] }>();
async function cachedIds(key: string, load: () => Promise<string[]>) {
  const hit = recommendationCache.get(key);
  if (hit && Date.now() - hit.at < RECOMMENDATION_TTL) return hit.ids;
  const ids = await load();
  if (recommendationCache.size > 2000) recommendationCache.clear();
  recommendationCache.set(key, { at: Date.now(), ids });
  return ids;
}

/** fetch with a time limit: a slow recommendation service must not hold up the page. */
async function fetchJson(url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json() as Promise<unknown>;
}

async function resolveOne(
  shop: string,
  admin: Admin,
  r: OfferRule,
  ctx: RuleContext,
): Promise<OfferModule[]> {
  const bought = ctx.productIds.slice(0, 10);
  switch (r.rule) {
    case "BEST_PRODUCT":
      return productsByIds(admin, await bestSellerIds(shop, 12), r.rule);

    case "RECENT":
      return productsByIds(admin, ctx.recentIds ?? [], r.rule);

    case "CART": {
      // Which bought product to offer more of (no choice = all of them).
      const pick = r.cartPick;
      if (pick === "FIRST") return productsByIds(admin, bought.slice(0, 1), r.rule);
      if (pick === "LAST") return productsByIds(admin, bought.slice(-1), r.rule);
      if (pick === "PICKED") {
        const wanted = new Set((r.cartProducts ?? []).map((p) => p.id));
        return productsByIds(admin, bought.filter((id) => wanted.has(toGid(id))), r.rule);
      }
      const all = await productsByIds(admin, bought, r.rule);
      if (pick === "MOST_EXPENSIVE" || pick === "LEAST_EXPENSIVE") {
        const sorted = [...all].sort((a, b) => a.price - b.price);
        return (pick === "MOST_EXPENSIVE" ? sorted.reverse() : sorted).slice(0, 1);
      }
      return all;
    }

    case "RELATED":
    case "COMPLEMENTARY":
      if (!bought.length) return [];
      return productsByIds(
        admin,
        await recommendedIds(shop, bought, r.rule),
        r.rule,
      );

    case "SKU_SIMILAR": {
      if (!bought.length) return [];
      const ids = await skuSimilarIds(admin, await boughtSkus(admin, bought), bought, r.limit ?? 10);
      return productsByIds(admin, ids, r.rule);
    }

    case "SKU_MATCH": {
      const skip = new Set(bought.map(toGid));
      const ids = [
        ...new Set(
          (await skuMatchVariants(admin, r.skuKeywords ?? [], r.skuNarrow ?? []))
            .map((v) => v.productId)
            .filter((id) => !skip.has(id)),
        ),
      ].slice(0, r.limit ?? 10);
      return productsByIds(admin, ids, r.rule);
    }

    case "LIVE_COLLECTION":
    case "LIVE_SEARCH": {
      // Looked up now, so products added to the collection / matching later show too.
      const query = liveRuleQuery(r);
      return query ? productsByQuery(admin, query, r.rule, 20) : [];
    }

    case "STORE_WIDE": {
      // Best sellers first, then any active product.
      const best = await productsByIds(
        admin,
        await bestSellerIds(shop, 12),
        r.rule,
      );
      const any = await productsByQuery(admin, "status:active", r.rule, 20);
      return [
        ...best,
        ...any.filter((p) => !best.some((b) => b.productId === p.productId)),
      ];
    }

    case "METAFIELD": {
      // Product references (single or list) in the bought products' metafield.
      if (!bought.length || !r.metafield) return [];
      const [namespace, key] = r.metafield.split(".");
      const res = await admin.graphql(
        `#graphql
        query StrategyRuleMetafield($ids: [ID!]!, $namespace: String!, $key: String!) {
          nodes(ids: $ids) {
            ... on Product {
              metafield(namespace: $namespace, key: $key) {
                reference { ... on Product { id } }
                references(first: 10) { nodes { ... on Product { id } } }
              }
            }
          }
        }`,
        { variables: { ids: bought, namespace, key } },
      );
      type Mf = {
        metafield?: {
          reference?: { id?: string } | null;
          references?: { nodes: { id?: string }[] } | null;
        } | null;
      };
      const ids: string[] = [];
      for (const n of ((await res.json()).data?.nodes ?? []) as (Mf | null)[]) {
        const mf = n?.metafield;
        if (mf?.reference?.id) ids.push(mf.reference.id);
        for (const x of mf?.references?.nodes ?? []) if (x.id) ids.push(x.id);
      }
      return productsByIds(admin, ids, r.rule);
    }

    case "SAME": {
      // Other products with the same vendor, product type or metafield value.
      if (!bought.length) return [];
      const [namespace, key] = (r.metafield ?? ".").split(".");
      const res = await admin.graphql(
        `#graphql
        query StrategyRuleSame($ids: [ID!]!, $namespace: String!, $key: String!, $withMf: Boolean!) {
          nodes(ids: $ids) {
            ... on Product {
              vendor
              productType
              metafield(namespace: $namespace, key: $key) @include(if: $withMf) { value }
            }
          }
        }`,
        {
          variables: {
            ids: bought,
            namespace: namespace || "x",
            key: key || "x",
            withMf: r.match === "METAFIELD",
          },
        },
      );
      type Node = {
        vendor?: string;
        productType?: string;
        metafield?: { value?: string } | null;
      };
      const values = new Set<string>();
      for (const n of ((await res.json()).data?.nodes ??
        []) as (Node | null)[]) {
        const v =
          r.match === "TYPE"
            ? n?.productType
            : r.match === "METAFIELD"
              ? n?.metafield?.value
              : n?.vendor;
        const clean = searchValue(String(v ?? ""));
        if (clean) values.add(clean);
      }
      if (!values.size) return [];
      const field =
        r.match === "TYPE"
          ? "product_type"
          : r.match === "METAFIELD"
            ? `metafields.${r.metafield}`
            : "vendor";
      const terms = [...values].slice(0, 5).map((v) => `${field}:'${v}'`);
      return productsByQuery(
        admin,
        `status:active (${terms.join(" OR ")})`,
        r.rule,
      );
    }

    case "CLERK": {
      const { publicKey } = await getIntegrationData(shop, "clerk");
      if (!publicKey || !bought.length) return [];
      const url = new URL(
        "https://api.clerk.io/v2/recommendations/complementary",
      );
      url.searchParams.set("key", publicKey);
      url.searchParams.set("products", JSON.stringify(bought.map(numeric)));
      url.searchParams.set("limit", String(RULE_LIMIT));
      const ids = await cachedIds(`${shop}:clerk:${publicKey}:${bought.join(",")}`, async () => {
        const data = (await fetchJson(url.toString())) as {
          status?: string;
          result?: (string | number)[];
        };
        return (data.result ?? []).map(String);
      });
      return productsByIds(admin, ids, r.rule);
    }

    case "RELEWISE": {
      const { datasetId, apiKey, serverUrl, language, currency } =
        await getIntegrationData(shop, "relewise");
      if (!datasetId || !apiKey || !serverUrl || !bought.length) return [];
      const base = serverUrl.replace(/\/+$/, "");
      if (!/^https:\/\//.test(base)) return [];
      const ids = await cachedIds(
        `${shop}:relewise:${datasetId}:${bought.join(",")}`,
        async () => {
          const data = (await fetchJson(
            `${base}/${encodeURIComponent(datasetId)}/v1/PurchasedWithMultipleProductsRequest`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `APIKey ${apiKey}`,
              },
              body: JSON.stringify({
                $type:
                  "Relewise.Client.Requests.Recommendations.PurchasedWithMultipleProductsRequest, Relewise.Client",
                ...(language ? { language: { value: language } } : {}),
                ...(currency ? { currency: { value: currency } } : {}),
                productAndVariantIds: bought.map((id) => ({
                  productId: numeric(id),
                })),
                settings: {
                  numberOfRecommendations: RULE_LIMIT,
                  allowFillIfCategoryOrBrandFilterReturnsZero: true,
                },
                displayedAtLocationType: "Amplio upsell",
                user: { $type: "Relewise.Client.DataTypes.User, Relewise.Client" },
              }),
            },
          )) as { recommendations?: { productId?: string }[] };
          return (data.recommendations ?? [])
            .map((x) => String(x.productId ?? ""))
            .filter((id) => /^\d+$/.test(id));
        },
      );
      return productsByIds(admin, ids, r.rule);
    }
  }
}

/**
 * Products of a strategy's rule modules for one order, in rule order. A rule
 * that fails (service down, not connected) just gives nothing.
 */
export async function resolveRules(
  shop: string,
  rules: OfferRule[],
  ctx: RuleContext,
  placement: string,
): Promise<(OfferModule & { rule: RuleKind })[]> {
  const usable = rules.filter((r) => ruleWorksOn(r.rule, placement));
  if (!usable.length) return [];
  const { admin } = await unauthenticated.admin(shop);
  const lists = await Promise.all(
    usable.map((r) =>
      resolveOne(shop, admin, r, ctx)
        .then((list) =>
          list.slice(0, r.limit ?? RULE_LIMIT).map((m) => ({ ...m, rule: r.rule })),
        )
        .catch((e) => {
          console.error(`strategy rule ${r.rule} failed`, e);
          return [] as (OfferModule & { rule: RuleKind })[];
        }),
    ),
  );
  const seen = new Set<string>();
  return lists
    .flat()
    .filter((m) => !seen.has(m.productId) && seen.add(m.productId));
}

/** Tags, product types, collections and titles of the order's products (for customer filters). */
export async function orderFacts(shop: string, productIds: string[]): Promise<OrderFacts> {
  const ids = [...new Set(productIds)].slice(0, 50);
  if (!ids.length) return { tags: [], types: [], collections: [], titles: [], products: [] };
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(
    `#graphql
    query StrategyOrderFacts($ids: [ID!]!) {
      nodes(ids: $ids) { ... on Product { id title tags productType collections(first: 100) { nodes { id } } } }
    }`,
    { variables: { ids } },
  );
  type Node = {
    id?: string;
    title?: string;
    tags?: string[];
    productType?: string;
    collections?: { nodes: { id: string }[] };
  };
  const facts: OrderFacts = { tags: [], types: [], collections: [], titles: [], products: [] };
  for (const n of ((await res.json()).data?.nodes ?? []) as (Node | null)[]) {
    if (!n) continue;
    if (n.id)
      facts.products!.push({ id: n.id, title: n.title ?? "", tags: n.tags ?? [], type: n.productType ?? "" });
    if (n.title) facts.titles.push(n.title);
    facts.tags.push(...(n.tags ?? []));
    if (n.productType) facts.types.push(n.productType);
    facts.collections.push(...(n.collections?.nodes ?? []).map((c) => c.id));
  }
  return facts;
}

/**
 * The shopper, for customer filters: tags, order count and which of
 * `segmentIds` they're in. No customer (guest checkout) = GUEST.
 */
export async function customerFacts(
  shop: string,
  customerRef: string | null | undefined,
  segmentIds: string[],
): Promise<CustomerFacts> {
  const ref = String(customerRef ?? "").split("/").pop() ?? "";
  if (!/^\d+$/.test(ref)) return GUEST;
  const id = `gid://shopify/Customer/${ref}`;
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(
    `#graphql
    query StrategyCustomerFacts($id: ID!, $segmentIds: [ID!]!, $withSegments: Boolean!) {
      customer(id: $id) { tags numberOfOrders }
      customerSegmentMembership(customerId: $id, segmentIds: $segmentIds) @include(if: $withSegments) {
        memberships { segmentId isMember }
      }
    }`,
    {
      variables: {
        id,
        segmentIds: segmentIds.slice(0, 50),
        withSegments: segmentIds.length > 0,
      },
    },
  );
  const { data } = await res.json();
  if (!data?.customer) return GUEST;
  return {
    tags: data.customer.tags ?? [],
    orders: Number(data.customer.numberOfOrders ?? 0),
    segments: (data.customerSegmentMembership?.memberships ?? [])
      .filter((m: { isMember: boolean }) => m.isMember)
      .map((m: { segmentId: string }) => m.segmentId),
  };
}
