/** Strategy editor data: modules, customer filters, markets, schedule. Client-safe. */

/**
 * How a product got into "Products and content" (the label shown on its row).
 * MIX_MATCH: customers tick several of the product's variants and add them together.
 */
export const MODULE_KINDS = [
  "SINGLE",
  "GROUP",
  "COLLECTION",
  "TAGS",
  "SEARCH",
  "ON_SALE",
  "MIX_MATCH",
] as const;
export type ModuleKind = (typeof MODULE_KINDS)[number];

export interface OfferModule {
  productId: string;
  variantId: string;
  title: string;
  image: string | null;
  price: number;
  kind?: ModuleKind;
  /** Collection title, tag or search, for products found that way. */
  source?: string;
}

/**
 * Modules without fixed products: the products are picked for each order
 * (app/lib/strategy-rules.server.ts). Stored in the same `modules` JSON as
 * the product modules, as `{ rule, ... }` entries.
 */
export const RULE_KINDS = [
  "BEST_PRODUCT",
  "RECENT",
  "CART",
  "METAFIELD",
  "SAME",
  "CLERK",
  "RELEWISE",
  "STORE_WIDE",
  // Shopify Search & Discovery recommendations for the products in the order.
  "RELATED",
  "COMPLEMENTARY",
  // Live sources: the products of a collection / matching a product search, looked up for each offer.
  "LIVE_COLLECTION",
  "LIVE_SEARCH",
  // SKU sources: products sharing SKU terms with the order / whose SKU matches keywords.
  "SKU_SIMILAR",
  "SKU_MATCH",
] as const;
export type RuleKind = (typeof RULE_KINDS)[number];
export const SAME_MATCHES = ["VENDOR", "TYPE", "METAFIELD"] as const;
export type SameMatch = (typeof SAME_MATCHES)[number];

/**
 * Keyword Search rules (see app/lib/product-search.ts). Tag / type: is any of
 * / is none of; name: contains any / none of; keyword: matches any / none of;
 * price: is greater than (min) / is less than (max) / is between (min-max).
 */
export const SEARCH_FIELDS = ["TAG", "TITLE", "KEYWORD", "TYPE", "PRICE"] as const;
export type SearchField = (typeof SEARCH_FIELDS)[number];
export const SEARCH_OPS = ["ANY", "NONE", "GT", "LT", "BETWEEN"] as const;
export type SearchOp = (typeof SEARCH_OPS)[number];
export interface SearchRule {
  field: SearchField;
  op: SearchOp;
  values: string[];
  min?: number;
  max?: number;
}
export interface ProductSearch {
  /** RULES: built from `rules`; QUERY: `query` as written (Shopify search syntax). */
  mode: "RULES" | "QUERY";
  /** Products must match ALL rules or ANY rule. */
  match: "ALL" | "ANY";
  rules: SearchRule[];
  query: string;
}

/** SKU Matches → Narrow by SKU. */
export const SKU_NARROW_OPS = ["CONTAINS", "NOT_CONTAINS", "STARTS", "ENDS"] as const;
export type SkuNarrowOp = (typeof SKU_NARROW_OPS)[number];
export interface SkuNarrow {
  op: SkuNarrowOp;
  value: string;
}

/** A SKU's terms: runs of letters / digits, 2+ characters, upper-cased ("SNOW-BLU-M" → SNOW, BLU). */
export const skuTerms = (sku: string) => [
  ...new Set(
    sku
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter((t) => t.length >= 2),
  ),
];

/** SKU Matches: the SKU contains one of the keywords and passes every narrow rule (not case-sensitive). */
export function skuMatches(sku: string, keywords: string[], narrow: SkuNarrow[]) {
  const s = sku.toLowerCase();
  if (!s) return false;
  const kw = keywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (!kw.some((k) => s.includes(k))) return false;
  return narrow.every((n) => {
    const v = n.value.trim().toLowerCase();
    if (!v) return true;
    if (n.op === "CONTAINS") return s.includes(v);
    if (n.op === "NOT_CONTAINS") return !s.includes(v);
    if (n.op === "STARTS") return s.startsWith(v);
    return s.endsWith(v);
  });
}

/** Characters a SKU keyword may use (so it can't change the search syntax). */
export const skuValue = (v: unknown) =>
  String(v ?? "")
    .replace(/[^\p{L}\p{N}._/-]/gu, "")
    .slice(0, 60);

/** Upsell Products from Cart: which bought product to offer more of. */
export const CART_PICKS = ["FIRST", "LAST", "MOST_EXPENSIVE", "LEAST_EXPENSIVE", "PICKED"] as const;
export type CartPick = (typeof CART_PICKS)[number];

export interface OfferRule {
  rule: RuleKind;
  /** "namespace.key" (Metafields Upsell; More From the Same by metafield). */
  metafield?: string;
  /** More From the Same: what the products must share. */
  match?: SameMatch;
  /** Collection (live): the collection's GID and title. */
  collectionId?: string;
  collectionTitle?: string;
  /** Keyword Search (live). */
  search?: ProductSearch;
  /** Upsell Products from Cart: which bought product (none = all of them, as before). */
  cartPick?: CartPick;
  /** cartPick PICKED: offered only when one of these is in the order. */
  cartProducts?: { id: string; title: string }[];
  /** SKU Similarity / SKU Matches: most products to show (1-10, default 10). */
  limit?: number;
  /** SKU Matches: the SKU contains any of these. */
  skuKeywords?: string[];
  /** SKU Matches: every narrow rule must hold. */
  skuNarrow?: SkuNarrow[];
}

/** Quotes, backslashes and brackets out, so a value can't change the search syntax. */
export const searchValue = (v: unknown) =>
  String(v ?? "")
    .replace(/['"\\()]/g, "")
    .trim()
    .slice(0, 100);

function parseSearch(v: unknown): ProductSearch {
  const s = isObj(v) ? v : {};
  const num = (x: unknown) =>
    x === "" || x == null || !Number.isFinite(Number(x))
      ? undefined
      : Math.max(0, Math.round(Number(x) * 100) / 100);
  const rules: SearchRule[] = (Array.isArray(s.rules) ? s.rules : [])
    .filter(isObj)
    .slice(0, 10)
    .flatMap((r) => {
      const field = String(r.field);
      if (!(SEARCH_FIELDS as readonly string[]).includes(field)) return [];
      const price = field === "PRICE";
      const ops: readonly string[] = price ? ["GT", "LT", "BETWEEN"] : ["ANY", "NONE"];
      const op = ops.includes(String(r.op)) ? (r.op as SearchOp) : (ops[0] as SearchOp);
      const values = price
        ? []
        : [...new Set((Array.isArray(r.values) ? r.values : []).map(searchValue).filter(Boolean))].slice(0, 20);
      const min = price ? num(r.min) : undefined;
      const max = price ? num(r.max) : undefined;
      return [
        {
          field: field as SearchField,
          op,
          values,
          ...(min !== undefined ? { min } : {}),
          ...(max !== undefined ? { max } : {}),
        },
      ];
    });
  return {
    mode: s.mode === "QUERY" ? "QUERY" : "RULES",
    match: s.match === "ANY" ? "ANY" : "ALL",
    rules,
    query: String(s.query ?? "").trim().slice(0, 500),
  };
}

/** Rules that only work on some placements (others work everywhere). */
export const RULE_PLACEMENTS: Partial<Record<RuleKind, readonly string[]>> = {
  // Needs the shopper's viewed products, saved on the order by the app embed.
  RECENT: ["THANK_YOU", "ORDER_STATUS"],
  // Buying more of what was just bought: only right after the purchase.
  CART: ["POST_PURCHASE"],
};

export const isMetafieldKey = (v: string) =>
  /^[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]{1,64}$/.test(v);

export function parseRules(json: string | null | undefined): OfferRule[] {
  const out: OfferRule[] = [];
  for (const r of parseArray(json).filter(isObj)) {
    const rule = String(r.rule ?? "");
    if (!(RULE_KINDS as readonly string[]).includes(rule)) continue;
    if (out.some((x) => x.rule === rule)) continue; // one of each
    const metafield = String(r.metafield ?? "").trim();
    const match = (SAME_MATCHES as readonly string[]).includes(String(r.match))
      ? (r.match as SameMatch)
      : "VENDOR";
    const needsKey =
      rule === "METAFIELD" || (rule === "SAME" && match === "METAFIELD");
    if (needsKey && !isMetafieldKey(metafield)) continue;
    const collectionId = String(r.collectionId ?? "");
    if (rule === "LIVE_COLLECTION" && !/^gid:\/\/shopify\/Collection\/\d+$/.test(collectionId)) continue;
    out.push({
      rule: rule as RuleKind,
      ...(needsKey ? { metafield } : {}),
      ...(rule === "SAME" ? { match } : {}),
      ...(rule === "LIVE_COLLECTION"
        ? { collectionId, collectionTitle: String(r.collectionTitle ?? "").slice(0, 200) }
        : {}),
      ...(rule === "LIVE_SEARCH" ? { search: parseSearch(r.search) } : {}),
      ...(rule === "SKU_SIMILAR" || rule === "SKU_MATCH"
        ? { limit: Math.max(1, Math.min(10, Math.round(Number(r.limit) || 10))) }
        : {}),
      ...(rule === "SKU_MATCH"
        ? {
            skuKeywords: [
              ...new Set((Array.isArray(r.skuKeywords) ? r.skuKeywords : []).map(skuValue).filter(Boolean)),
            ].slice(0, 10),
            skuNarrow: (Array.isArray(r.skuNarrow) ? r.skuNarrow : [])
              .filter(isObj)
              .map((n) => ({
                op: (SKU_NARROW_OPS as readonly string[]).includes(String(n.op))
                  ? (n.op as SkuNarrowOp)
                  : ("CONTAINS" as const),
                value: skuValue(n.value),
              }))
              .filter((n) => n.value)
              .slice(0, 10),
          }
        : {}),
      ...(rule === "CART" && (CART_PICKS as readonly string[]).includes(String(r.cartPick))
        ? {
            cartPick: r.cartPick as CartPick,
            ...(r.cartPick === "PICKED"
              ? {
                  cartProducts: (Array.isArray(r.cartProducts) ? r.cartProducts : [])
                    .filter(isObj)
                    .filter((p) => /^gid:\/\/shopify\/Product\/\d+$/.test(String(p.id)))
                    .slice(0, 20)
                    .map((p) => ({ id: String(p.id), title: String(p.title ?? "").slice(0, 200) })),
                }
              : {}),
          }
        : {}),
    });
  }
  return out;
}

/** A text / image block shown above the products ("Products and content" → Content block). */
export interface ContentBlock {
  heading: string;
  text: string;
  /** https image URL, or "" for none. */
  image: string;
}
export const MAX_CONTENT_BLOCKS = 3;

export function parseContent(json: string | null | undefined): ContentBlock[] {
  return parseArray(json)
    .filter(isObj)
    .map((b) => {
      const image = String(b.image ?? "").trim().slice(0, 500);
      return {
        heading: String(b.heading ?? "").trim().slice(0, 120),
        text: String(b.text ?? "").trim().slice(0, 500),
        image: /^https:\/\/\S+$/.test(image) ? image : "",
      };
    })
    .filter((b) => b.heading || b.text || b.image)
    .slice(0, MAX_CONTENT_BLOCKS);
}

/** "How products show" switches. All off = the plain product rows. */
export interface Display {
  /** Show the product's compare-at price struck through when it's above the price. */
  compareAt: boolean;
  /** One short line of the product description under the title. */
  description: boolean;
  /** Customers pick a quantity (1-10) before adding. */
  quantity: boolean;
}
export const DISPLAY_KEYS = ["compareAt", "description", "quantity"] as const;

export function parseDisplay(json: string | null | undefined): Display {
  let v: unknown = null;
  try {
    v = JSON.parse(json || "{}");
  } catch {
    v = null;
  }
  const o = isObj(v) ? v : {};
  return {
    compareAt: o.compareAt === true,
    description: o.description === true,
    quantity: o.quantity === true,
  };
}

/** Customer filters ("Who sees it"). */
export type CompareOp = "GTE" | "LTE" | "EQ";
/** Order total / Item count: is equal to, is not equal to, is greater than (or equal to), is less than (or equal to). */
export const NUM_OPS = ["EQ", "NE", "GT", "GTE", "LT", "LTE"] as const;
export type NumOp = (typeof NUM_OPS)[number];
/** Cart attribute: how the attribute's value is checked (not case-sensitive). */
export const ATTR_OPS = [
  "EQ",
  "NE",
  "CONTAINS",
  "NOT_CONTAINS",
  "STARTS",
  "ENDS",
  "EXISTS",
  "MISSING",
  "EMPTY",
  "NOT_EMPTY",
] as const;
export type AttrOp = (typeof ATTR_OPS)[number];
/** Cart attribute ops that don't use a value. */
export const ATTR_NO_VALUE: readonly AttrOp[] = ["EXISTS", "MISSING", "EMPTY", "NOT_EMPTY"];
/**
 * Discount code not used: no discount code at all (ANY), no code containing
 * one of the texts (CONTAINS), or none of these codes (SPECIFIC, the default).
 */
export const NOT_USED_CODES = ["ANY", "CONTAINS", "SPECIFIC"] as const;
export type NotUsedCodes = (typeof NOT_USED_CODES)[number];
/**
 * Filters that hold a list of words. ORDER_TAGS = tags on the order's
 * *products* (stored name kept); ORDER_OWN_TAGS = tags on the order itself.
 */
export const VALUE_FILTERS = [
  "DISCOUNT_CODE",
  "NO_DISCOUNT_CODE",
  "ORDER_TAGS",
  "NO_TAGS",
  "TYPE",
  "NOT_TYPE",
  "TITLE_CONTAINS",
  "ORDER_OWN_TAGS",
  "CUSTOMER_TAGS",
] as const;
export const PICK_FILTERS = ["PRODUCTS", "NOT_PRODUCTS", "COLLECTION", "NOT_COLLECTION"] as const;
/**
 * Product tags / Product title contains: how many of the cart's products must
 * match. ANY = at least one (the default), ALL = every product, EQ / GTE / LTE
 * = exactly / at least / no more than `qty`, BETWEEN = `qty` to `qtyMax`.
 */
export const PRODUCT_COUNTS = ["ANY", "ALL", "EQ", "GTE", "LTE", "BETWEEN"] as const;
export type ProductCount = (typeof PRODUCT_COUNTS)[number];
/** Filters that take a ProductCount. */
export const COUNTED_FILTERS = ["ORDER_TAGS", "TITLE_CONTAINS", "TYPE"] as const;
/**
 * Customer tags: the customer has ANY of the tags (default), ALL of them,
 * NONE of them, or is missing at least one (NOT_ALL).
 */
export const TAG_MATCHES = ["ANY", "ALL", "NONE", "NOT_ALL"] as const;
export type TagMatch = (typeof TAG_MATCHES)[number];
export type ValueFilter = (typeof VALUE_FILTERS)[number];
export type PickFilter = (typeof PICK_FILTERS)[number];

export type Condition =
  | { type: "ORDER_TOTAL"; op: NumOp; amount: number; group: number }
  /** unit: QTY = every unit in the cart (default), PRODUCTS = different products. */
  | { type: "ORDER_QTY"; op: NumOp; qty: number; unit?: "QTY" | "PRODUCTS"; group: number }
  | {
      type: ValueFilter;
      values: string[];
      /** Customer tags: see TAG_MATCHES. Discount code used: ANY or ALL of the codes. Missing = ANY. */
      match?: TagMatch;
      /** Discount code used: a used code containing the text counts too. */
      partial?: boolean;
      /** Discount code not used: see NOT_USED_CODES (missing = SPECIFIC). */
      codes?: NotUsedCodes;
      /** Product tags / title only: how many products must match (missing = ANY). */
      count?: ProductCount;
      qty?: number;
      qtyMax?: number;
      group: number;
    }
  /** first: true = the customer's first order; false = a returning customer. */
  | { type: "FIRST_ORDER"; first: boolean; group: number }
  /** Shopify customer segments (Segment GIDs); the customer must be in any of them. */
  | { type: "SEGMENTS"; ids: string[]; titles: string[]; group: number }
  /** has: true = a product with a selling plan (subscription) is in the order. */
  | { type: "SUBSCRIPTION"; has: boolean; group: number }
  /** A cart/order attribute with this key, checked with `op` (missing: value ? EQ : EXISTS). */
  | { type: "CART_ATTRIBUTE"; key: string; value: string; op?: AttrOp; group: number }
  | {
      type: PickFilter;
      /** Product or collection GIDs. */
      ids: string[];
      titles: string[];
      /** Products filters: only these variants (sizes, colours) count. Empty = any variant. */
      variantIds?: string[];
      group: number;
    }
  | {
      type: "PRODUCT_QTY";
      ids: string[]; // one product
      titles: string[];
      op: CompareOp;
      qty: number;
      group: number;
    };
export type ConditionType = Condition["type"];

/** What the filters can check about an order; a missing field = not known there (the filter is skipped). */
export interface FilterContext {
  total: number;
  productIds: string[];
  variantIds?: string[];
  /** Units per product GID. */
  quantities?: Record<string, number>;
  discountCodes?: string[];
  /** Tags on the order itself. */
  orderTags?: string[];
  /** Cart / order attributes (note attributes). */
  attributes?: Array<{ key: string; value: string | null }>;
  /** A line has a selling plan (subscription). */
  subscription?: boolean;
  /** The order is already placed, so the customer's order count includes it. */
  placed?: boolean;
}

/** Tags, product types, collections and titles of the order's products (looked up on the server). */
export interface OrderFacts {
  tags: string[];
  types: string[];
  collections: string[];
  titles: string[];
  /** Each distinct product, for filters that count matching products. */
  products?: Array<{ id: string; title: string; tags: string[]; type: string }>;
}

/** The shopper (looked up on the server). Guests: no tags, no orders, no segments. */
export interface CustomerFacts {
  tags: string[];
  /** Orders the customer has placed (Customer.numberOfOrders). */
  orders: number;
  /** Segment GIDs the customer is a member of (of the ones asked about). */
  segments: string[];
}
export const GUEST: CustomerFacts = { tags: [], orders: 0, segments: [] };

/** Filters that need OrderFacts. */
export const FACT_FILTERS: readonly ConditionType[] = [
  "ORDER_TAGS",
  "NO_TAGS",
  "TYPE",
  "NOT_TYPE",
  "COLLECTION",
  "NOT_COLLECTION",
  "TITLE_CONTAINS",
];

/** Filters that need CustomerFacts. */
export const CUSTOMER_FILTERS: readonly ConditionType[] = [
  "FIRST_ORDER",
  "CUSTOMER_TAGS",
  "SEGMENTS",
];

// Order tags, attributes, selling plans and discount codes are only read from a placed order.
const PLACED_ORDER_ONLY = ["CHECKOUT", "CHECKBOX", "FREE_SHIPPING", "POST_PURCHASE", "TRACKING"];

/** Placements where a filter has nothing to check (so it doesn't apply there). */
export const FILTER_UNAVAILABLE: Partial<Record<ConditionType, readonly string[]>> = {
  // The checkout blocks don't send line quantities.
  ORDER_QTY: ["CHECKOUT", "CHECKBOX", "FREE_SHIPPING"],
  PRODUCT_QTY: ["CHECKOUT", "CHECKBOX", "FREE_SHIPPING"],
  DISCOUNT_CODE: PLACED_ORDER_ONLY,
  NO_DISCOUNT_CODE: PLACED_ORDER_ONLY,
  ORDER_OWN_TAGS: PLACED_ORDER_ONLY,
  CART_ATTRIBUTE: PLACED_ORDER_ONLY,
  SUBSCRIPTION: PLACED_ORDER_ONLY,
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

function parseArray(json: string | null | undefined): unknown[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function parseModules(json: string | null | undefined): OfferModule[] {
  return parseArray(json)
    .filter(isObj)
    .filter(
      (m) =>
        typeof m.productId === "string" &&
        String(m.productId).startsWith("gid://shopify/Product/"),
    )
    .map((m) => ({
      productId: String(m.productId),
      variantId: String(m.variantId ?? ""),
      title: String(m.title ?? ""),
      image: m.image ? String(m.image) : null,
      price: Number(m.price) || 0,
      kind: (MODULE_KINDS as readonly string[]).includes(String(m.kind))
        ? (m.kind as ModuleKind)
        : "SINGLE",
      ...(m.source ? { source: String(m.source).slice(0, 120) } : {}),
    }))
    .slice(0, 20);
}

const gidList = (v: unknown, prefix: string, max = 50) =>
  Array.isArray(v)
    ? v
        .map(String)
        .filter((id) => id.startsWith(prefix))
        .slice(0, max)
    : [];
const op3 = (v: unknown): CompareOp => (v === "LTE" ? "LTE" : v === "EQ" ? "EQ" : "GTE");
const numOp = (v: unknown): NumOp =>
  (NUM_OPS as readonly string[]).includes(String(v)) ? (v as NumOp) : "GTE";

export function parseConditions(json: string | null | undefined): Condition[] {
  const out: Condition[] = [];
  for (const c of parseArray(json).filter(isObj).slice(0, 20)) {
    // "Match any filter" puts each filter in its own group, so up to one group per filter.
    const group = Math.max(1, Math.min(20, Math.round(Number(c.group) || 1)));
    const type = String(c.type);
    const titles = Array.isArray(c.titles) ? c.titles.map(String).slice(0, 50) : [];
    if (type === "ORDER_TOTAL") {
      out.push({
        type: "ORDER_TOTAL",
        op: numOp(c.op),
        amount: Math.max(0, Math.round((Number(c.amount) || 0) * 100) / 100),
        group,
      });
    } else if (type === "ORDER_QTY") {
      out.push({
        type,
        op: numOp(c.op),
        qty: Math.max(0, Math.round(Number(c.qty) || 0)),
        ...(c.unit === "PRODUCTS" ? { unit: "PRODUCTS" as const } : {}),
        group,
      });
    } else if ((VALUE_FILTERS as readonly string[]).includes(type)) {
      const values = Array.isArray(c.values)
        ? [...new Set(c.values.map((v) => String(v).trim().slice(0, 100)).filter(Boolean))].slice(0, 30)
        : [];
      out.push({
        type: type as ValueFilter,
        values,
        ...(type === "CUSTOMER_TAGS"
          ? { match: (TAG_MATCHES as readonly string[]).includes(String(c.match)) ? (c.match as TagMatch) : "ANY" }
          : {}),
        ...((COUNTED_FILTERS as readonly string[]).includes(type) ? parseCount(c) : {}),
        ...(type === "DISCOUNT_CODE"
          ? { match: c.match === "ALL" ? ("ALL" as const) : ("ANY" as const), ...(c.partial === true ? { partial: true } : {}) }
          : {}),
        ...(type === "NO_DISCOUNT_CODE"
          ? {
              codes: (NOT_USED_CODES as readonly string[]).includes(String(c.codes))
                ? (c.codes as NotUsedCodes)
                : ("SPECIFIC" as const),
            }
          : {}),
        group,
      });
    } else if (type === "FIRST_ORDER") {
      out.push({ type, first: c.first !== false, group });
    } else if (type === "SUBSCRIPTION") {
      out.push({ type, has: c.has !== false, group });
    } else if (type === "CART_ATTRIBUTE") {
      const value = String(c.value ?? "").trim().slice(0, 200);
      out.push({
        type,
        key: String(c.key ?? "").trim().slice(0, 100),
        value,
        // Saved before ops: a value had to match exactly, no value = any value.
        op: (ATTR_OPS as readonly string[]).includes(String(c.op))
          ? (c.op as AttrOp)
          : value
            ? "EQ"
            : "EXISTS",
        group,
      });
    } else if (type === "SEGMENTS") {
      const ids = gidList(c.ids, "gid://shopify/Segment/");
      out.push({ type, ids, titles: titles.slice(0, ids.length), group });
    } else if ((PICK_FILTERS as readonly string[]).includes(type)) {
      const collection = type === "COLLECTION" || type === "NOT_COLLECTION";
      const variantIds = collection ? [] : gidList(c.variantIds, "gid://shopify/ProductVariant/", 100);
      out.push({
        type: type as PickFilter,
        ids: gidList(c.ids, collection ? "gid://shopify/Collection/" : "gid://shopify/Product/"),
        titles,
        ...(variantIds.length ? { variantIds } : {}),
        group,
      });
    } else if (type === "PRODUCT_QTY") {
      out.push({
        type,
        ids: gidList(c.ids, "gid://shopify/Product/", 1),
        titles: titles.slice(0, 1),
        op: op3(c.op),
        qty: Math.max(0, Math.round(Number(c.qty) || 0)),
        group,
      });
    }
  }
  return out;
}

/** A counted filter's count settings; nothing for ANY (the default). */
function parseCount(c: Record<string, unknown>) {
  const count = (PRODUCT_COUNTS as readonly string[]).includes(String(c.count))
    ? (c.count as ProductCount)
    : "ANY";
  const whole = (v: unknown) => Math.max(0, Math.min(1000, Math.round(Number(v) || 0)));
  if (count === "ANY" || count === "ALL") return count === "ALL" ? { count } : {};
  const qty = whole(c.qty);
  return count === "BETWEEN"
    ? { count, qty, qtyMax: Math.max(qty, whole(c.qtyMax)) }
    : { count, qty };
}

/** `matched` of the cart's `total` products against a counted filter's setting. */
function countMatches(
  c: { count?: ProductCount; qty?: number; qtyMax?: number },
  matched: number,
  total: number,
) {
  const qty = c.qty ?? 0;
  switch (c.count ?? "ANY") {
    case "ALL":
      return total > 0 && matched === total;
    case "EQ":
      return matched === qty;
    case "GTE":
      return matched >= qty;
    case "LTE":
      return matched <= qty;
    case "BETWEEN":
      return matched >= qty && matched <= (c.qtyMax ?? qty);
    default:
      return matched > 0;
  }
}

/** `n` against `target`; equal = within half a cent (money). */
function compare(n: number, op: NumOp, target: number) {
  const same = Math.abs(n - target) < 0.005;
  switch (op) {
    case "EQ":
      return same;
    case "NE":
      return !same;
    case "GT":
      return n > target && !same;
    case "GTE":
      return n > target || same;
    case "LT":
      return n < target && !same;
    case "LTE":
      return n < target || same;
  }
}
const lower = (list: string[]) => list.map((v) => v.trim().toLowerCase());

/** One filter against the order. Filters with nothing to check there pass. */
function conditionMatches(
  c: Condition,
  ctx: FilterContext,
  facts?: OrderFacts | null,
  customer?: CustomerFacts | null,
): boolean {
  switch (c.type) {
    case "ORDER_OWN_TAGS": {
      if (!ctx.orderTags) return true;
      const tags = lower(ctx.orderTags);
      return lower(c.values).some((v) => tags.includes(v));
    }
    case "CART_ATTRIBUTE": {
      if (!ctx.attributes || !c.key) return true;
      const key = c.key.toLowerCase();
      const want = c.value.trim().toLowerCase();
      const found = ctx.attributes.filter((a) => a.key.trim().toLowerCase() === key);
      const values = found.map((a) => (a.value ?? "").trim().toLowerCase());
      const any = (test: (v: string) => boolean) => values.some(test);
      switch (c.op ?? (want ? "EQ" : "EXISTS")) {
        case "EQ":
          return any((v) => v === want);
        case "NE":
          return !any((v) => v === want);
        case "CONTAINS":
          return any((v) => v.includes(want));
        case "NOT_CONTAINS":
          return !any((v) => v.includes(want));
        case "STARTS":
          return any((v) => v.startsWith(want));
        case "ENDS":
          return any((v) => v.endsWith(want));
        case "EXISTS":
          return found.length > 0;
        case "MISSING":
          return found.length === 0;
        case "EMPTY":
          return any((v) => v === "");
        case "NOT_EMPTY":
          return any((v) => v !== "");
      }
      return true;
    }
    case "SUBSCRIPTION":
      if (ctx.subscription === undefined) return true;
      return ctx.subscription === c.has;
  }
  if (customer) {
    switch (c.type) {
      case "CUSTOMER_TAGS": {
        if (!c.values.length) return true;
        const tags = lower(customer.tags);
        const want = lower(c.values);
        switch (c.match ?? "ANY") {
          case "ALL":
            return want.every((v) => tags.includes(v));
          case "NONE":
            return !want.some((v) => tags.includes(v));
          case "NOT_ALL":
            return !want.every((v) => tags.includes(v));
          default:
            return want.some((v) => tags.includes(v));
        }
      }
      case "SEGMENTS":
        if (!c.ids.length) return true;
        return c.ids.some((id) => customer.segments.includes(id));
      case "FIRST_ORDER": {
        // A placed order is already counted in the customer's orders.
        const first = customer.orders <= (ctx.placed ? 1 : 0);
        return first === c.first;
      }
    }
  }
  switch (c.type) {
    case "ORDER_TOTAL":
      return compare(ctx.total, c.op, c.amount);
    case "ORDER_QTY":
      if (c.unit === "PRODUCTS")
        return compare(new Set(ctx.productIds).size, c.op, c.qty);
      if (!ctx.quantities) return true;
      return compare(
        Object.values(ctx.quantities).reduce((a, b) => a + b, 0),
        c.op,
        c.qty,
      );
    case "PRODUCT_QTY":
      if (!ctx.quantities || !c.ids[0]) return true;
      return compare(ctx.quantities[c.ids[0]] ?? 0, c.op, c.qty);
    case "DISCOUNT_CODE": {
      if (!ctx.discountCodes) return true;
      const used = lower(ctx.discountCodes);
      const hit = (v: string) =>
        c.partial ? used.some((u) => u.includes(v)) : used.includes(v);
      const want = lower(c.values);
      return c.match === "ALL" ? want.every(hit) : want.some(hit);
    }
    case "NO_DISCOUNT_CODE": {
      if (!ctx.discountCodes) return true;
      const used = lower(ctx.discountCodes).filter(Boolean);
      const want = lower(c.values);
      switch (c.codes ?? "SPECIFIC") {
        case "ANY":
          return used.length === 0;
        case "CONTAINS":
          return !used.some((u) => want.some((v) => u.includes(v)));
        default:
          return !used.some((u) => want.includes(u));
      }
    }
    case "PRODUCTS":
    case "NOT_PRODUCTS": {
      const has = c.ids.some((id) => {
        if (!ctx.productIds.includes(id)) return false;
        // Specific sizes/colours: only when the order's variants are known.
        if (!c.variantIds?.length || !ctx.variantIds) return true;
        return c.variantIds.some((v) => ctx.variantIds!.includes(v));
      });
      return c.type === "PRODUCTS" ? has : !has;
    }
  }
  if (!facts) return true;
  switch (c.type) {
    case "ORDER_TAGS":
    case "NO_TAGS": {
      if (c.type === "ORDER_TAGS" && facts.products) {
        // How many of the cart's products have one of the tags.
        const want = lower(c.values);
        const matched = facts.products.filter((p) =>
          lower(p.tags).some((t) => want.includes(t)),
        ).length;
        return countMatches(c, matched, facts.products.length);
      }
      const has = lower(c.values).some((v) => lower(facts.tags).includes(v));
      return c.type === "ORDER_TAGS" ? has : !has;
    }
    case "TYPE":
    case "NOT_TYPE": {
      if (c.type === "TYPE" && facts.products) {
        // How many of the cart's products are of one of the types.
        const want = lower(c.values);
        const matched = facts.products.filter((p) =>
          want.includes(p.type.trim().toLowerCase()),
        ).length;
        return countMatches(c, matched, facts.products.length);
      }
      const has = lower(c.values).some((v) => lower(facts.types).includes(v));
      return c.type === "TYPE" ? has : !has;
    }
    case "COLLECTION":
    case "NOT_COLLECTION": {
      const has = c.ids.some((id) => facts.collections.includes(id));
      return c.type === "COLLECTION" ? has : !has;
    }
    case "TITLE_CONTAINS": {
      if (!c.values.length) return true;
      const words = lower(c.values);
      if (facts.products) {
        // How many of the cart's products have one of the words in their title.
        const matched = facts.products.filter((p) => {
          const title = p.title.toLowerCase();
          return words.some((w) => title.includes(w));
        }).length;
        return countMatches(c, matched, facts.products.length);
      }
      const titles = lower(facts.titles);
      return words.some((v) => titles.some((t) => t.includes(v)));
    }
  }
  return true;
}

/**
 * Filters in the same group must all match; any one group matching is enough.
 * `facts` is needed for tag, type, title and collection filters; `customer`
 * for customer filters (missing = those filters are skipped).
 */
export function conditionsMatch(
  conditions: Condition[],
  ctx: FilterContext,
  facts?: OrderFacts | null,
  customer?: CustomerFacts | null,
) {
  if (!conditions.length) return true;
  const groups = new Map<number, Condition[]>();
  for (const c of conditions)
    groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  return [...groups.values()].some((g) =>
    g.every((c) => conditionMatches(c, ctx, facts, customer)),
  );
}

/** Segment GIDs used by Shopify segments filters (to ask about membership). */
export const segmentIdsOf = (conditions: Condition[]) => [
  ...new Set(
    conditions.flatMap((c) => (c.type === "SEGMENTS" ? c.ids : [])),
  ),
];

/** Market targeting: no markets = everywhere; else the shipping country must be one of them. */
export const marketMatches = (markets: string[], countryCode?: string | null) =>
  !markets.length ||
  (!!countryCode && markets.includes(countryCode.toUpperCase()));

export const parseMarkets = (market: string) =>
  market === "ALL" || !market
    ? []
    : market
        .split(",")
        .map((m) => m.trim().toUpperCase())
        .filter((m) => /^[A-Z]{2}$/.test(m));

/* ---------------------------------------------------------- time zones */

function zoneParts(d: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(d);
  const get = (t: string) =>
    Number(parts.find((p) => p.type === t)?.value ?? 0);
  return {
    y: get("year"),
    mo: get("month"),
    d: get("day"),
    h: get("hour"),
    mi: get("minute"),
    s: get("second"),
  };
}

/** Offset of `timeZone` from UTC at instant `d`, in ms. */
function offsetMs(d: Date, timeZone: string) {
  const p = zoneParts(d, timeZone);
  return (
    Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) -
    Math.floor(d.getTime() / 1000) * 1000
  );
}

/** "2026-12-01" + "09:30" in Europe/Copenhagen → UTC Date (null if invalid). */
export function zonedToUtc(
  date: string,
  time: string,
  timeZone: string,
): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [h, mi] = /^\d{2}:\d{2}$/.test(time)
    ? time.split(":").map(Number)
    : [0, 0];
  const [y, mo, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  try {
    let t = guess - offsetMs(new Date(guess), timeZone);
    t = guess - offsetMs(new Date(t), timeZone); // DST edge
    return new Date(t);
  } catch {
    return new Date(guess);
  }
}

/** UTC Date → { date: "YYYY-MM-DD", time: "HH:MM" } in `timeZone`. */
export function utcToZoned(d: Date | string | null, timeZone: string) {
  if (!d) return { date: "", time: "" };
  try {
    const p = zoneParts(new Date(d), timeZone);
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
      date: `${p.y}-${pad(p.mo)}-${pad(p.d)}`,
      time: `${pad(p.h)}:${pad(p.mi)}`,
    };
  } catch {
    const iso = new Date(d).toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
}

/** "Europe/Copenhagen (UTC+01:00)" for the time zone select. */
export function zoneLabel(timeZone: string, at = new Date()) {
  try {
    const off = Math.round(offsetMs(at, timeZone) / 60000);
    const sign = off >= 0 ? "+" : "-";
    const a = Math.abs(off);
    return `${timeZone} (UTC${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")})`;
  } catch {
    return timeZone;
  }
}
