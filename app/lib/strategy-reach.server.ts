import { unauthenticated } from "../shopify.server";
import {
  conditionsMatch,
  marketMatches,
  segmentIdsOf,
  FACT_FILTERS,
  GUEST,
  type Condition,
  type CustomerFacts,
  type FilterContext,
  type OrderFacts,
} from "./strategy-config";

/**
 * "Reach" in the strategy editor: how many of the store's recent orders the
 * strategy's markets and customer filters would have matched. An estimate:
 * up to 250 paid orders from the last 30 days, the first 7 lines of each, today's
 * customer order counts, and Shopify segments counted as matching.
 */

const DAYS = 30;
// Pages of 25 orders × 7 lines (in the query) keep one query under Shopify's 1000-point cost limit.
const PAGES = 10;
const TTL = 10 * 60_000;

interface SampleOrder {
  countryCode: string | null;
  ctx: FilterContext;
  customer: CustomerFacts | null;
}
interface Sample {
  at: number;
  since: string;
  until: string;
  orders: SampleOrder[];
}

/** Recent orders per shop, so editing filters only re-checks them. */
const samples = new Map<string, Sample>();

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

async function sampleOrders(admin: Admin, shop: string): Promise<Sample> {
  const hit = samples.get(shop);
  if (hit && Date.now() - hit.at < TTL) return hit;

  const until = new Date();
  const since = new Date(until.getTime() - DAYS * 86_400_000);
  const orders: SampleOrder[] = [];
  let after: string | null = null;
  for (let page = 0; page < PAGES; page++) {
    const res: Response = await admin.graphql(
      `#graphql
      query StrategyReachOrders($after: String, $query: String) {
        orders(first: 25, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
          pageInfo { hasNextPage endCursor }
          nodes {
            createdAt
            currentTotalPriceSet { shopMoney { amount } }
            shippingAddress { countryCodeV2 }
            tags
            discountCodes
            customAttributes { key value }
            customer { tags numberOfOrders }
            lineItems(first: 7) {
              nodes { currentQuantity product { id } variant { id } sellingPlan { name } }
            }
          }
        }
      }`,
      {
        variables: {
          after,
          // Paid orders only. Timestamps must be quoted in Shopify's search syntax, else the date filter is dropped.
          query: `created_at:>='${since.toISOString()}' financial_status:paid -status:cancelled`,
        },
      },
    );
    const json: {
      data?: {
        orders?: {
          pageInfo: { hasNextPage: boolean; endCursor?: string | null };
          nodes: Array<{
            createdAt: string;
            currentTotalPriceSet: { shopMoney: { amount: string } };
            shippingAddress?: { countryCodeV2?: string | null } | null;
            tags: string[];
            discountCodes: string[];
            customAttributes: Array<{ key: string; value?: string | null }>;
            customer?: { tags: string[]; numberOfOrders: string | number } | null;
            lineItems: {
              nodes: Array<{
                currentQuantity: number;
                product?: { id: string } | null;
                variant?: { id: string } | null;
                sellingPlan?: { name: string } | null;
              }>;
            };
          }>;
        };
      };
    } = await res.json();
    const data = json.data?.orders;
    if (!data) break;
    let older = false;
    for (const o of data.nodes) {
      // Only the last 30 days count (newest first, so the rest are older too).
      if (new Date(o.createdAt) < since) {
        older = true;
        break;
      }
      const lines = o.lineItems.nodes.filter((l) => l.currentQuantity > 0);
      const quantities: Record<string, number> = {};
      for (const l of lines)
        if (l.product?.id)
          quantities[l.product.id] =
            (quantities[l.product.id] ?? 0) + l.currentQuantity;
      orders.push({
        countryCode: o.shippingAddress?.countryCodeV2 ?? null,
        ctx: {
          total: Number(o.currentTotalPriceSet.shopMoney.amount) || 0,
          productIds: Object.keys(quantities),
          variantIds: lines
            .map((l) => l.variant?.id)
            .filter((id): id is string => !!id),
          quantities,
          discountCodes: o.discountCodes ?? [],
          orderTags: o.tags ?? [],
          attributes: (o.customAttributes ?? []).map((a) => ({
            key: a.key,
            value: a.value ?? null,
          })),
          subscription: lines.some((l) => !!l.sellingPlan),
          placed: true,
        },
        customer: o.customer
          ? {
              tags: o.customer.tags ?? [],
              orders: Number(o.customer.numberOfOrders) || 0,
              segments: [],
            }
          : null,
      });
    }
    if (older || !data.pageInfo.hasNextPage) break;
    after = data.pageInfo.endCursor ?? null;
  }

  const sample = {
    at: Date.now(),
    since: since.toISOString(),
    until: until.toISOString(),
    orders,
  };
  samples.set(shop, sample);
  return sample;
}

type ProductFacts = Map<
  string,
  { title: string; tags: string[]; type: string; collections: string[] }
>;

/** Title, tags and type of the sampled products, plus the chosen collections they're in. */
async function productFacts(
  admin: Admin,
  productIds: string[],
  collectionIds: string[],
): Promise<ProductFacts> {
  const facts: ProductFacts = new Map();
  for (let i = 0; i < productIds.length; i += 100) {
    const res = await admin.graphql(
      `#graphql
      query StrategyReachProducts($ids: [ID!]!) {
        nodes(ids: $ids) { ... on Product { id title tags productType } }
      }`,
      { variables: { ids: productIds.slice(i, i + 100) } },
    );
    type Node = { id?: string; title: string; tags: string[]; productType: string };
    for (const n of ((await res.json()).data?.nodes ?? []) as (Node | null)[])
      if (n?.id)
        facts.set(n.id, {
          title: n.title,
          tags: n.tags ?? [],
          type: n.productType ?? "",
          collections: [],
        });
  }
  // Collections: their products (first 250 each), 3 collections per query to stay under the cost limit.
  for (let i = 0; i < collectionIds.length; i += 3) {
    const res = await admin.graphql(
      `#graphql
      query StrategyReachCollections($ids: [ID!]!) {
        nodes(ids: $ids) { ... on Collection { id products(first: 250) { nodes { id } } } }
      }`,
      { variables: { ids: collectionIds.slice(i, i + 3) } },
    );
    type Node = { id?: string; products?: { nodes: { id: string }[] } };
    for (const c of ((await res.json()).data?.nodes ?? []) as (Node | null)[]) {
      if (!c?.id) continue;
      for (const p of c.products?.nodes ?? [])
        facts.get(p.id)?.collections.push(c.id);
    }
  }
  return facts;
}

export interface Reach {
  matched: number;
  total: number;
  /** ISO dates of the window looked at. */
  since: string;
  until: string;
}

export async function strategyReach(
  shop: string,
  markets: string[],
  conditions: Condition[],
): Promise<Reach> {
  const { admin } = await unauthenticated.admin(shop);
  const sample = await sampleOrders(admin, shop);

  const needsFacts = conditions.some((c) => FACT_FILTERS.includes(c.type));
  const products = needsFacts
    ? await productFacts(
        admin,
        [...new Set(sample.orders.flatMap((o) => o.ctx.productIds))],
        [
          ...new Set(
            conditions.flatMap((c) =>
              c.type === "COLLECTION" || c.type === "NOT_COLLECTION"
                ? c.ids
                : [],
            ),
          ),
        ],
      )
    : null;
  // Segment membership isn't looked up per order: count those filters as matching.
  const segments = segmentIdsOf(conditions);

  let matched = 0;
  for (const o of sample.orders) {
    if (!marketMatches(markets, o.countryCode)) continue;
    let facts: OrderFacts | null = null;
    if (products) {
      facts = { tags: [], types: [], collections: [], titles: [], products: [] };
      for (const id of o.ctx.productIds) {
        const p = products.get(id);
        if (!p) continue;
        facts.products!.push({ id, title: p.title, tags: p.tags, type: p.type });
        facts.titles.push(p.title);
        facts.tags.push(...p.tags);
        if (p.type) facts.types.push(p.type);
        facts.collections.push(...p.collections);
      }
    }
    const customer = { ...(o.customer ?? GUEST), segments };
    if (conditionsMatch(conditions, o.ctx, facts, customer)) matched++;
  }
  return {
    matched,
    total: sample.orders.length,
    since: sample.since,
    until: sample.until,
  };
}
