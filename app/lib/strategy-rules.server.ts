import { unauthenticated } from "../shopify.server";
import { bestSellerIds } from "./thank-you-upsell.server";
import { getIntegrationData } from "./integrations.server";
import {
  RULE_PLACEMENTS,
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
};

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

    case "CART":
      return productsByIds(admin, bought, r.rule);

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
      const data = (await fetchJson(url.toString())) as {
        status?: string;
        result?: (string | number)[];
      };
      return productsByIds(admin, (data.result ?? []).map(String), r.rule);
    }

    case "RELEWISE": {
      const { datasetId, apiKey, serverUrl } = await getIntegrationData(
        shop,
        "relewise",
      );
      if (!datasetId || !apiKey || !serverUrl || !bought.length) return [];
      const base = serverUrl.replace(/\/+$/, "");
      if (!/^https:\/\//.test(base)) return [];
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
      return productsByIds(
        admin,
        (data.recommendations ?? [])
          .map((x) => String(x.productId ?? ""))
          .filter((id) => /^\d+$/.test(id)),
        r.rule,
      );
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
          list.slice(0, RULE_LIMIT).map((m) => ({ ...m, rule: r.rule })),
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

/** Tags, product types and collections of the order's products (for customer filters). */
export async function orderFacts(shop: string, productIds: string[]): Promise<OrderFacts> {
  const ids = [...new Set(productIds)].slice(0, 50);
  if (!ids.length) return { tags: [], types: [], collections: [] };
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(
    `#graphql
    query StrategyOrderFacts($ids: [ID!]!) {
      nodes(ids: $ids) { ... on Product { tags productType collections(first: 100) { nodes { id } } } }
    }`,
    { variables: { ids } },
  );
  type Node = { tags?: string[]; productType?: string; collections?: { nodes: { id: string }[] } };
  const facts: OrderFacts = { tags: [], types: [], collections: [] };
  for (const n of ((await res.json()).data?.nodes ?? []) as (Node | null)[]) {
    if (!n) continue;
    facts.tags.push(...(n.tags ?? []));
    if (n.productType) facts.types.push(n.productType);
    facts.collections.push(...(n.collections?.nodes ?? []).map((c) => c.id));
  }
  return facts;
}
