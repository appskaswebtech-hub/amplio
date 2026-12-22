import { useEffect, useRef, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { StateSaveBar, useResyncOnLoad } from "../components/state-save-bar";
import { Flag } from "../components/flag";
import type { PickerProduct, PickerVariant } from "./app.product-picker";
import {
  PLACEMENT_CHOICES,
  PlacementCards,
  choiceOf,
  type PlacementChoiceKey,
} from "../components/placement-cards";
import {
  Form,
  redirect,
  useActionData,
  useFetcher,
  useLoaderData,
  useNavigate,
  useNavigation,
  useSubmit,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getSettings, updateSettings } from "../models/settings.server";
import {
  discountedPrice,
  fillVariables,
  MESSAGE_VARIABLES,
  QUANTITY_RULES,
  type MessageVariable,
  type QuantityRule,
} from "../lib/shared";
import {
  buildSearchQuery,
  searchSummary,
  SEARCH_FIELD_LABEL,
  SEARCH_OPS_FOR,
} from "../lib/product-search";
import type { SourcePreviewProduct } from "./app.product-search";
import {
  PLACEMENTS,
  STATUSES,
  STATUS_LABEL,
  PLACEMENT_LABEL,
  parsePlacements,
  type Placement,
  type Status,
} from "../lib/strategies";
import {
  parseConditions,
  parseDisplay,
  parseMarkets,
  parseModules,
  parseRules,
  MAX_CONTENT_BLOCKS,
  type ContentBlock,
  type Display,
  isMetafieldKey,
  RULE_PLACEMENTS,
  FILTER_UNAVAILABLE,
  PICK_FILTERS,
  PRODUCT_COUNTS,
  TAG_MATCHES,
  NUM_OPS,
  ATTR_OPS,
  ATTR_NO_VALUE,
  NOT_USED_CODES,
  VALUE_FILTERS,
  utcToZoned,
  zoneLabel,
  zonedToUtc,
  type CompareOp,
  type Condition,
  type ConditionType,
  type ModuleKind,
  type ProductCount,
  type TagMatch,
  type NumOp,
  type AttrOp,
  type NotUsedCodes,
  type OfferModule,
  type OfferRule,
  type ProductSearch,
  type SearchField,
  type SearchOp,
  type SearchRule,
  SEARCH_FIELDS,
  searchValue,
  CART_PICKS,
  type CartPick,
  SKU_NARROW_OPS,
  skuValue,
  type SkuNarrow,
  type SkuNarrowOp,
  type RuleKind,
  type SameMatch,
} from "../lib/strategy-config";
import { connectedIntegrations } from "../lib/integrations.server";
import {
  parseProductDiscounts,
  type ProductDiscount,
} from "../lib/strategy-globals";
import { parseExcludedProducts, type ExcludedProduct } from "../lib/edit-rules";
import { formatMoney } from "../components/ui";
import {
  BlockTile,
  BlockView,
  CONTENT_CSS,
  ContentBlockDialog,
  type SavedBlockItem,
} from "../components/content-blocks-ui";
import {
  blockSummary,
  parseRefs,
  TEMPLATE_BY_TYPE,
} from "../lib/content-blocks";
import { blockLibrary, moveInlineBlocks } from "../lib/content-blocks.server";
import { DateField } from "../components/date-range-picker";
import { DIALOG_CSS } from "../components/app-dialog";
import { AppDialog } from "../components/app-dialog-ui";

/* ------------------------------------------------------------------ form */

/** The Strategy Discount popup's fields: kept when it opens, put back on Cancel. */
const DISCOUNT_KEYS = [
  "discountType",
  "discountValue",
  "discountCode",
  "stackWithSale",
  "combineProduct",
  "combineOrder",
  "combineShipping",
  "buyQty",
  "getQty",
  "getPercent",
] as const;
type DiscountFields = Pick<StrategyForm, (typeof DISCOUNT_KEYS)[number]>;
const pickDiscount = (f: StrategyForm) =>
  Object.fromEntries(DISCOUNT_KEYS.map((k) => [k, f[k]])) as DiscountFields;

interface StrategyForm {
  title: string;
  status: Status;
  buildMode: "ADVANCED" | "GUIDED";
  markets: string[]; // [] = all markets
  placements: Placement[];
  audience: "ALL" | "FILTER";
  conditions: Condition[];
  modules: OfferModule[];
  /** Modules whose products are picked for each order. */
  rules: OfferRule[];
  /** Saved blocks shown above the products (their ids, in order). */
  content: string[];
  /** "How products show" switches. */
  display: Display;
  headline: string;
  description: string;
  buttonText: string;
  discountType: string;
  discountValue: number;
  discountCode: string;
  stackWithSale: boolean;
  /** "Combines with" for the checkout discount code. */
  combineProduct: boolean;
  combineOrder: boolean;
  combineShipping: boolean;
  buyQty: number;
  getQty: number;
  getPercent: number;
  maxQuantity: number | null;
  /** Quantity: what the picker starts at, and at least / exactly / at most that many. */
  quantityAdded: number;
  quantityRule: QuantityRule;
  offerBehavior: "RESHOW" | "FALLBACK" | "NONE";
  fallbackOfferId: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  tz: string;
  countdownMinutes: number | null;
  productSelection: "FIRST" | "GRID";
  freeShippingPick: "SELECTED" | "ANY";
  /** Group of Products → Separate offers: option name (e.g. Color); "" = don't split. */
  splitOption: string;
}

const DISCOUNT_TYPES = [
  "PERCENTAGE",
  "FIXED_AMOUNT",
  "SET_PRICE",
  "BUY_X_GET_Y",
];

/** "36% off", "Set price 400 kr", "Buy 2, get 1 free" … */
function discountSummary(
  f: Pick<
    StrategyForm,
    "discountType" | "discountValue" | "buyQty" | "getQty" | "getPercent"
  >,
  money: (n: number) => string,
) {
  if (f.discountType === "BUY_X_GET_Y")
    return `buy ${f.buyQty}, get ${f.getQty} ${f.getPercent >= 100 ? "free" : `at ${f.getPercent}% off`}`;
  if (!(f.discountValue > 0)) return "no discount";
  if (f.discountType === "SET_PRICE")
    return `set price ${money(f.discountValue)}`;
  if (f.discountType === "FIXED_AMOUNT") return `${money(f.discountValue)} off`;
  return `${f.discountValue}% off`;
}

/** Status badge colours (Draft in yellow, like the reference). */
type StatusTone = "success" | "info" | "caution" | undefined;
const STATUS_TONE: Record<Status, StatusTone> = {
  ACTIVE: "success",
  SCHEDULED: "info",
  DRAFT: "caution",
  ARCHIVED: undefined,
};
/** The Status block's line under the dropdown. */
const STATUS_HELP: Record<Status, string> = {
  ACTIVE: "Customers see it on its placements.",
  DRAFT: "Hidden from customers while you work on it.",
  SCHEDULED: "Goes live at the start date you set.",
  ARCHIVED: "Turned off and kept for its stats.",
};

/** Products a strategy can hold (also capped when saved). */
const MAX_MODULES = 20;
/** Products taken from one collection by Collection Upsell. */
const COLLECTION_LIMIT = 10;

/**
 * "What do you want to offer?" - the module types, grouped like the reference.
 * `rule` rows pick their products for each order; `soon` rows can't be chosen;
 * rows with `worksOn` can't be chosen when none of the strategy's placements fits.
 */
type OfferKindKey = ModuleKind | RuleKind | "UPGRADE" | "BUNDLE";
const OFFER_KINDS: {
  key: OfferKindKey;
  group: string;
  label: string;
  text: string;
  rule?: boolean;
  soon?: boolean;
  integration?: "clerk" | "relewise";
}[] = [
  {
    key: "SINGLE",
    group: "A specific product",
    label: "Single Product Upsell",
    text: "Show a specific product as an upsell offer.",
  },
  {
    key: "GROUP",
    group: "A specific product",
    label: "Group of Products",
    text: "Display a curated group of products.",
  },
  {
    key: "MIX_MATCH",
    group: "A specific product",
    label: "Mix and Match",
    text: "Customers tick several variants of one product and add them together.",
  },
  {
    key: "RELATED",
    group: "Let us pick the best",
    label: "Related Products",
    text: "Similar items to what the customer bought, from Shopify Search & Discovery.",
    rule: true,
  },
  {
    key: "COMPLEMENTARY",
    group: "Let us pick the best",
    label: "Complementary Products",
    text: "The products you paired with what the customer bought in Shopify Search & Discovery.",
    rule: true,
  },
  {
    key: "UPGRADE",
    group: "A specific product",
    label: "Product Upgrade",
    text: "Offer customers who bought one product an upgrade to a different product at the price difference.",
    soon: true,
  },
  {
    key: "COLLECTION",
    group: "From a collection",
    label: "Collection Upsell",
    text: "Show products from a specific collection.",
  },
  {
    key: "TAGS",
    group: "From a collection",
    label: "Product Tags",
    text: "Show products carrying specific tags — and optionally hide ones carrying others. Uses the tags already on your products.",
  },
  {
    key: "SEARCH",
    group: "From a collection",
    label: "Search Query Upsell",
    text: "Show products based on a storefront search query.",
  },
  {
    key: "ON_SALE",
    group: "Discounted / on-sale",
    label: "On-Sale Products",
    text: "Show products already on sale (with a compare-at price set).",
  },
  {
    key: "STORE_WIDE",
    group: "Discounted / on-sale",
    label: "Store-Wide Discount",
    text: "Show all active products at a discount. No product selection needed.",
    rule: true,
  },
  {
    key: "BEST_PRODUCT",
    group: "Let us pick the best",
    label: "Best Product",
    text: "Automatically show the best product that qualifies the order.",
    rule: true,
  },
  {
    key: "RECENT",
    group: "Let us pick the best",
    label: "Recently Viewed Products",
    text: "Show the products the customer viewed most recently in your store. Needs the Amplio app embed enabled in your theme.",
    rule: true,
  },
  {
    key: "CART",
    group: "Let us pick the best",
    label: "Upsell Products from Cart",
    text: "Upsell products customers already purchased.",
    rule: true,
  },
  {
    key: "SKU_SIMILAR",
    group: "Let us pick the best",
    label: "SKU Similarity",
    text: "Products that share parts of the cart item's SKU.",
    rule: true,
  },
  {
    key: "SKU_MATCH",
    group: "Let us pick the best",
    label: "SKU Matches",
    text: "Find by SKU keyword, then narrow by prefix or suffix.",
    rule: true,
  },
  {
    key: "METAFIELD",
    group: "Let us pick the best",
    label: "Metafields Upsell",
    text: "Upsell the products referenced in your product metafields, e.g. accessories or related products. Set it up once and it works for your whole catalog.",
    rule: true,
  },
  {
    key: "SAME",
    group: "Let us pick the best",
    label: "More From the Same",
    text: "Offer other products that share a value with what the customer bought — the same author, brand or series. Reads a metafield, the vendor or the product type. Set it up once and it works for your whole catalog.",
    rule: true,
  },
  {
    key: "CLERK",
    group: "Let us pick the best",
    label: "Clerk.io Recommendations",
    text: "Let Clerk.io pick what to offer: the products your Clerk store recommends alongside what the customer bought. Connect your Clerk public key under Integrations first.",
    rule: true,
    integration: "clerk",
  },
  {
    key: "RELEWISE",
    group: "Let us pick the best",
    label: "Relewise Recommendations",
    text: "Let Relewise pick what to offer: what is usually bought together with the products in the order, from your own Relewise dataset. Connect Relewise under Integrations first.",
    rule: true,
    integration: "relewise",
  },
  {
    key: "BUNDLE",
    group: "A bundle upgrade",
    label: "Bundle Upgrade",
    text: "Offer the next-tier bundle to customers who already bought the trigger product. Detected from your Shopify automatic discounts - no per-product setup needed.",
    soon: true,
  },
];

/** "Add source" (like the reference): Manual, Automatic and More sources, each row a chevron. */
type SourceIcon =
  | "product"
  | "product-list"
  | "variant"
  | "collection"
  | "search"
  | "cart-up"
  | "view"
  | "product-reference"
  | "link"
  | "chart-histogram-growth"
  | "adjust"
  | "apps"
  | "wand"
  | "list-bulleted"
  | "barcode"
  | "filter"
  | "metafields";
type SourceKey = OfferKindKey | "ADVANCED" | "INTEGRATIONS";
const SOURCE_SECTIONS: {
  key: string;
  label: string;
  icon: SourceIcon;
  /** Automatic rows get a ✦ badge on their icon. */
  auto?: boolean;
  rows: {
    key: SourceKey;
    label: string;
    text: string;
    icon: SourceIcon;
    badge?: string;
  }[];
}[] = [
  {
    key: "manual",
    label: "Manual",
    icon: "product",
    rows: [
      { key: "SINGLE", label: "Single Product", text: "One product you pick", icon: "product" },
      { key: "GROUP", label: "Group of Products", text: "A few products you pick", icon: "product-list" },
      { key: "MIX_MATCH", label: "Mix and Match", text: "Customers pick several variants", icon: "variant" },
      { key: "COLLECTION", label: "Collection", text: "Products from one collection", icon: "collection" },
      { key: "SEARCH", label: "Keyword Search", text: "Products that match a storefront search", icon: "search" },
    ],
  },
  {
    key: "auto",
    label: "Automatic",
    icon: "wand",
    auto: true,
    rows: [
      { key: "CART", label: "Upsell Products from Cart", text: "More of what they already bought", icon: "cart-up" },
      // Recently Viewed is hidden with its tracker app embed (not deployed); existing rules still work.
      { key: "RELATED", label: "Related Products", text: "Similar items, from Search & Discovery", icon: "product-reference", badge: "Recommended" },
      { key: "COMPLEMENTARY", label: "Complementary Products", text: "Pairs you set in Search & Discovery", icon: "link" },
      { key: "BEST_PRODUCT", label: "Recent Best Sellers", text: "Top sellers from the last 30 days, in stock", icon: "chart-histogram-growth" },
    ],
  },
  {
    key: "more",
    label: "More sources",
    icon: "list-bulleted",
    rows: [
      { key: "ADVANCED", label: "Advanced", text: "SKU similarity, SKU matches, metafields and more", icon: "adjust" },
    ],
  },
];
/** Add source → Advanced / Integrations sub-lists (rows from OFFER_KINDS). */
const SOURCE_SUBLISTS: Record<"ADVANCED" | "INTEGRATIONS", OfferKindKey[]> = {
  ADVANCED: [
    "SKU_SIMILAR",
    "SKU_MATCH",
    "METAFIELD",
    "SAME",
    "TAGS",
    "ON_SALE",
    "STORE_WIDE",
  ],
  INTEGRATIONS: ["CLERK", "RELEWISE"],
};
/** Add source → Advanced rows (like the reference: icon tile, ✦ for automatic ones, chevron). */
const ADVANCED_ROWS: {
  key: OfferKindKey;
  label: string;
  text: string;
  icon: SourceIcon;
  auto?: boolean;
}[] = [
  { key: "SKU_SIMILAR", label: "SKU Similarity", text: "Products that share SKU terms", icon: "barcode", auto: true },
  { key: "SKU_MATCH", label: "SKU Matches", text: "Find by SKU keyword, then narrow by prefix or suffix", icon: "filter" },
  { key: "METAFIELD", label: "Metafields", text: "Products named in a product's metafields", icon: "metafields", auto: true },
  { key: "SAME", label: "More From the Same", text: "Same vendor, product type or metafield value", icon: "link", auto: true },
  { key: "TAGS", label: "Product Tags", text: "Products carrying your tags", icon: "product-list" },
  { key: "ON_SALE", label: "On-Sale Products", text: "Products with a compare-at price", icon: "chart-histogram-growth" },
  { key: "STORE_WIDE", label: "Store-Wide Discount", text: "Best sellers, then any product", icon: "apps", auto: true },
];
const SKU_NARROW_LABEL: Record<SkuNarrowOp, string> = {
  CONTAINS: "Contains",
  NOT_CONTAINS: "Does not contain",
  STARTS: "Starts with",
  ENDS: "Ends with",
};

const MODULE_LABEL: Record<ModuleKind, string> = {
  SINGLE: "Single Product Upsell",
  GROUP: "Group of Products",
  COLLECTION: "Collection Upsell",
  TAGS: "Product Tags",
  SEARCH: "Search Query Upsell",
  ON_SALE: "On-Sale Products",
  MIX_MATCH: "Mix and Match",
};

const RULE_LABEL: Record<RuleKind, string> = {
  BEST_PRODUCT: "Best Product",
  RECENT: "Recently Viewed Products",
  CART: "Upsell Products from Cart",
  METAFIELD: "Metafields",
  SAME: "More From the Same",
  CLERK: "Clerk.io Recommendations",
  RELEWISE: "Relewise Recommendations",
  STORE_WIDE: "Store-Wide Discount",
  RELATED: "Related Products",
  COMPLEMENTARY: "Complementary Products",
  LIVE_COLLECTION: "Collection",
  LIVE_SEARCH: "Keyword Search",
  SKU_SIMILAR: "SKU Similarity",
  SKU_MATCH: "SKU Matches",
};

const SAME_LABEL: Record<SameMatch, string> = {
  VENDOR: "the same vendor",
  TYPE: "the same product type",
  METAFIELD: "the same metafield value",
};

/** What a rule row says it does. */
function ruleSummary(r: OfferRule) {
  if (r.rule === "METAFIELD") return `Products referenced in ${r.metafield}`;
  if (r.rule === "SAME")
    return `Products with ${r.match === "METAFIELD" ? `the same ${r.metafield}` : SAME_LABEL[r.match ?? "VENDOR"]} as the order`;
  if (r.rule === "STORE_WIDE")
    return "Best sellers, then any active product - discount works on every product";
  if (r.rule === "BEST_PRODUCT")
    return "Your best sellers that aren't in the order";
  if (r.rule === "RECENT") return "What this customer viewed last";
  if (r.rule === "CART")
    return r.cartPick === "PICKED"
      ? `More of ${r.cartProducts?.map((p) => p.title).join(", ") || "the products you pick"}, if bought`
      : r.cartPick
        ? `More of the ${CART_PICK_LABEL[r.cartPick].toLowerCase()}`
        : "More of what the customer just bought";
  if (r.rule === "RELATED") return "Similar items, from Search & Discovery";
  if (r.rule === "COMPLEMENTARY") return "Pairs you set in Search & Discovery";
  if (r.rule === "LIVE_COLLECTION")
    return `Products in ${r.collectionTitle || "the collection"}`;
  if (r.rule === "LIVE_SEARCH")
    return (r.search && searchSummary(r.search)) || "No search rules yet";
  if (r.rule === "SKU_SIMILAR")
    return `Products sharing SKU terms with the order · up to ${r.limit ?? 10}`;
  if (r.rule === "SKU_MATCH")
    return [
      r.skuKeywords?.length
        ? `SKU contains ${r.skuKeywords.join(", ")}`
        : "No SKU keyword yet",
      ...(r.skuNarrow ?? []).map(
        (n) => `${SKU_NARROW_LABEL[n.op].toLowerCase()} ${n.value}`,
      ),
      `up to ${r.limit ?? 10}`,
    ].join(" · ");
  return "Picked for each order";
}

/** Why a row can't be chosen for these placements ("" = it can). */
function kindWarning(key: OfferKindKey, placements: Placement[]) {
  if (key === "UPGRADE" || key === "BUNDLE")
    return "Not available yet - it won't show on any placement.";
  const only = RULE_PLACEMENTS[key as RuleKind];
  if (!only || !placements.length || placements.some((p) => only.includes(p)))
    return "";
  return `Won't show where this strategy is placed. Only works on: ${only
    .map((p) => PLACEMENT_LABEL[p as Placement] ?? p)
    .join(", ")}.`;
}

/** "Add filter" tabs (besides All), like the reference. */
type FilterTab = "Products" | "Customer" | "Cart" | "Order";
const FILTER_TABS: {
  key: FilterTab;
  icon: "product" | "person" | "cart" | "order";
}[] = [
  { key: "Products", icon: "product" },
  { key: "Customer", icon: "person" },
  { key: "Cart", icon: "cart" },
  { key: "Order", icon: "order" },
];
type FilterIcon =
  | "product"
  | "product-add"
  | "collection"
  | "hashtag"
  | "text"
  | "catalog-product"
  | "order-first"
  | "person-segment"
  | "receipt-dollar"
  | "list-numbered"
  | "refresh"
  | "key"
  | "discount-code";

/** "Add filter": every customer filter, in the reference's tabs, order and wording. `not` = red minus badge. */
const FILTER_KINDS: {
  key: ConditionType;
  tab: FilterTab;
  label: string;
  text: string;
  icon: FilterIcon;
  not?: boolean;
  /** Not offered in Add filter any more (saved ones still show and work). */
  hidden?: boolean;
}[] = [
  { key: "PRODUCTS", tab: "Products", label: "Products in cart", text: "Specific products or variants", icon: "product" },
  { key: "NOT_PRODUCTS", tab: "Products", label: "Products not in cart", text: "None of the products you pick", icon: "product", not: true },
  { key: "COLLECTION", tab: "Products", label: "Products in collection", text: "Any item from your collections", icon: "collection" },
  { key: "NOT_COLLECTION", tab: "Products", label: "Products not in collection", text: "No items from your collections", icon: "collection", not: true },
  { key: "ORDER_TAGS", tab: "Products", label: "Product tags", text: "Any item with your tags", icon: "hashtag" },
  { key: "NO_TAGS", tab: "Products", label: "Product tags not in cart", text: "No item with your tags", icon: "hashtag", not: true },
  { key: "TITLE_CONTAINS", tab: "Products", label: "Product title contains", text: "Any item title with your word", icon: "text" },
  { key: "TYPE", tab: "Products", label: "Product type in cart", text: "Any item of your types", icon: "catalog-product" },
  { key: "NOT_TYPE", tab: "Products", label: "Product type not in cart", text: "No items of your types", icon: "catalog-product", not: true },
  { key: "PRODUCT_QTY", tab: "Products", label: "Product quantity", text: "How many of one product", icon: "product-add", hidden: true },
  { key: "FIRST_ORDER", tab: "Customer", label: "First order", text: "Customer's first order with you", icon: "order-first" },
  { key: "CUSTOMER_TAGS", tab: "Customer", label: "Customer tags", text: "Any or all of your tags", icon: "hashtag" },
  { key: "SEGMENTS", tab: "Customer", label: "Shopify segments", text: "In your Shopify segments", icon: "person-segment" },
  { key: "ORDER_TOTAL", tab: "Cart", label: "Order total", text: "Over or under an amount you set", icon: "receipt-dollar" },
  { key: "ORDER_QTY", tab: "Cart", label: "Item count", text: "Total quantity in cart", icon: "list-numbered" },
  { key: "SUBSCRIPTION", tab: "Cart", label: "Subscription in cart", text: "Has a selling plan product", icon: "refresh" },
  { key: "CART_ATTRIBUTE", tab: "Cart", label: "Cart attribute", text: "A key and value you set", icon: "key" },
  { key: "ORDER_OWN_TAGS", tab: "Order", label: "Order tags", text: "Any of your tags", icon: "hashtag" },
  { key: "DISCOUNT_CODE", tab: "Order", label: "Discount code used", text: "One of your codes applied", icon: "discount-code" },
  { key: "NO_DISCOUNT_CODE", tab: "Order", label: "Discount code not used", text: "No code, or none of yours", icon: "discount-code", not: true },
];
const FILTER_LABEL = Object.fromEntries(
  FILTER_KINDS.map((k) => [k.key, k.label]),
) as Record<ConditionType, string>;

/** "Won't apply on …" when a filter has nothing to check on some of the strategy's placements. */
function filterWarning(type: ConditionType, placements: Placement[]) {
  const off = placements.filter((p) => FILTER_UNAVAILABLE[type]?.includes(p));
  if (!off.length) return "";
  const names = [...new Set(off.map((p) => PLACEMENT_LABEL[p]))];
  return `Won't apply on ${names.join(", ")} - ${names.length > 1 ? "those surfaces have" : "that surface has"} no cart/order context.`;
}

const VALUE_FIELD: Record<
  (typeof VALUE_FILTERS)[number],
  { label: string; placeholder: string; text: string }
> = {
  NO_DISCOUNT_CODE: {
    label: "Discount codes",
    placeholder: "e.g. FREEBIE",
    text: "Rule is met when the order used none of these codes.",
  },
  DISCOUNT_CODE: {
    label: "Discount codes",
    placeholder: "e.g. WELCOME10, SUMMER",
    text: "Rule is met when the order used one of these codes.",
  },
  ORDER_TAGS: {
    label: "Product tags",
    placeholder: "e.g. accessories",
    text: "Rule is met when a product in the order has one of these tags.",
  },
  NO_TAGS: {
    label: "Product tags",
    placeholder: "e.g. gift-card",
    text: "Rule is met when no product in the order has any of these tags.",
  },
  TYPE: {
    label: "Product types",
    placeholder: "e.g. Snowboard",
    text: "Rule is met when a product in the order has one of these types.",
  },
  NOT_TYPE: {
    label: "Product types",
    placeholder: "e.g. Gift Card",
    text: "Rule is met when no product in the order has any of these types.",
  },
  TITLE_CONTAINS: {
    label: "Words in the product title",
    placeholder: "e.g. gift, sample",
    text: "Rule is met when a product title in the order contains one of these words.",
  },
  ORDER_OWN_TAGS: {
    label: "Order tags",
    placeholder: "e.g. wholesale",
    text: "Rule is met when the order itself has one of these tags.",
  },
  CUSTOMER_TAGS: {
    label: "Customer tags",
    placeholder: "e.g. vip",
    text: "Rule is met when the customer has these tags. Guest shoppers have no tags.",
  },
};
const PICK_TEXT: Record<(typeof PICK_FILTERS)[number], string> = {
  PRODUCTS:
    "Rule is met when the order contains at least one of these products (or chosen variants).",
  NOT_PRODUCTS:
    "Rule is met when the order contains none of these products (or chosen variants).",
  COLLECTION:
    "Rule is met when the order contains a product from one of these collections.",
  NOT_COLLECTION:
    "Rule is met when the order contains no product from these collections.",
};
const OP_LABEL: Record<CompareOp, string> = {
  GTE: "at least (≥)",
  LTE: "at most (≤)",
  EQ: "exactly (=)",
};
const splitValues = (v: string) =>
  [
    ...new Set(
      v
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ].slice(0, 30);

const OP_WORDS: Record<CompareOp, string> = {
  GTE: "at least",
  LTE: "at most",
  EQ: "exactly",
};
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;
/** "vip, wholesale, sale +2" */
const listValues = (values: string[]) =>
  values.length > 3
    ? `${values.slice(0, 3).join(", ")} +${values.length - 3}`
    : values.join(", ");

/** Who sees it → a filter row's summary, e.g. "6 products · any in cart". */
function conditionSummary(c: Condition, money: (n: number) => string) {
  switch (c.type) {
    // Up to 3 picks: their names (like the reference); more: the count.
    case "PRODUCTS":
    case "NOT_PRODUCTS":
      return c.ids.length && c.ids.length <= 3
        ? c.titles.join(", ")
        : [
            plural(c.ids.length, "product"),
            c.type === "PRODUCTS" ? "any in cart" : "none in cart",
            ...(c.variantIds?.length ? ["chosen variants"] : []),
          ].join(" · ");
    case "COLLECTION":
    case "NOT_COLLECTION":
      return c.ids.length && c.ids.length <= 3
        ? c.titles.join(", ")
        : `${plural(c.ids.length, "collection")} · ${c.type === "COLLECTION" ? "any item" : "no items"}`;
    case "PRODUCT_QTY":
      return `${c.titles[0] ?? "No product"} · ${OP_WORDS[c.op]} ${c.qty}`;
    case "ORDER_TOTAL":
      return `${NUM_OP_LABEL[c.op]} ${money(c.amount)}`;
    case "ORDER_QTY":
      return `${c.unit === "PRODUCTS" ? "Different products" : "Total quantity"} ${NUM_OP_LABEL[c.op]} ${c.qty}`;
    case "FIRST_ORDER":
      return c.first ? "First order" : "Returning customers";
    case "SUBSCRIPTION":
      return c.has ? "Has a subscription product" : "No subscription product";
    case "CART_ATTRIBUTE": {
      const op = attrOp(c);
      return c.key
        ? `${c.key} ${ATTR_OP_LABEL[op]}${ATTR_NO_VALUE.includes(op) ? "" : ` ${c.value}`}`
        : "";
    }
    case "NO_DISCOUNT_CODE":
      return c.codes === "ANY"
        ? "No discount code"
        : c.values.length
          ? `${listValues(c.values)} · ${c.codes === "CONTAINS" ? "none containing" : "none used"}`
          : "";
    case "SEGMENTS":
      return plural(c.ids.length, "segment");
    default:
      return c.values.length
        ? [
            listValues(c.values),
            c.type === "CUSTOMER_TAGS" ? TAG_MATCH_WORDS[c.match ?? "ANY"] : "",
            c.type === "DISCOUNT_CODE" && c.match === "ALL" ? "all" : "",
            c.type === "DISCOUNT_CODE" && c.partial ? "partial match" : "",
            countWords(c),
          ]
            .filter(Boolean)
            .join(" · ")
        : "";
  }
}

/* Order total / Item count / Cart attribute / Discount code not used: the reference's wording. */
const NUM_OP_LABEL: Record<NumOp, string> = {
  EQ: "is equal to",
  NE: "is not equal to",
  GT: "is greater than",
  GTE: "is greater than or equal to",
  LT: "is less than",
  LTE: "is less than or equal to",
};
/** Item count offers these (≥ / ≤ only for filters saved with them). */
const QTY_OPS: readonly NumOp[] = ["EQ", "NE", "GT", "LT"];
const ATTR_OP_LABEL: Record<AttrOp, string> = {
  EQ: "equals",
  NE: "does not equal",
  CONTAINS: "contains",
  NOT_CONTAINS: "does not contain",
  STARTS: "starts with",
  ENDS: "ends with",
  EXISTS: "exists",
  MISSING: "is missing",
  EMPTY: "exists and is empty",
  NOT_EMPTY: "exists and is not empty",
};
/** A cart attribute filter's op (saved before ops: value ? equals : exists). */
const attrOp = (c: { op?: AttrOp; value: string }): AttrOp =>
  c.op ?? (c.value ? "EQ" : "EXISTS");
const NOT_USED_LABEL: Record<NotUsedCodes, string> = {
  ANY: "Any discount code",
  CONTAINS: "Codes containing text",
  SPECIFIC: "Specific codes",
};

/* Product tags / Product title contains: how many of the cart's products must match. */
const COUNT_LABEL: Record<ProductCount, string> = {
  ANY: "Any product",
  ALL: "All products",
  EQ: "Exactly",
  GTE: "At least",
  LTE: "No more than",
  BETWEEN: "Between",
};
type CountSettings = { count?: ProductCount; qty?: number; qtyMax?: number };

/** "Matches when at least one product in the cart matches this rule." */
function countHelp(c: CountSettings) {
  const n = c.qty ?? 0;
  const some = (k: number) =>
    `${plural(k, "product")} in the cart ${k === 1 ? "matches" : "match"}`;
  switch (c.count ?? "ANY") {
    case "ALL":
      return "Matches when every product in the cart matches this rule.";
    case "EQ":
      return `Matches when exactly ${some(n)} this rule.`;
    case "GTE":
      return `Matches when at least ${some(n)} this rule.`;
    case "LTE":
      return `Matches when no more than ${some(n)} this rule.`;
    case "BETWEEN":
      return `Matches when between ${n} and ${c.qtyMax ?? n} products in the cart match this rule.`;
    default:
      return "Matches when at least one product in the cart matches this rule.";
  }
}

/** A filter row's count words ("" for Any product). */
function countWords(c: CountSettings) {
  const n = c.qty ?? 0;
  switch (c.count ?? "ANY") {
    case "ALL":
      return "all products";
    case "EQ":
      return `exactly ${plural(n, "product")}`;
    case "GTE":
      return `at least ${plural(n, "product")}`;
    case "LTE":
      return `no more than ${plural(n, "product")}`;
    case "BETWEEN":
      return `${n}–${c.qtyMax ?? n} products`;
    default:
      return "";
  }
}

/** Filters picked from a list (the store's tags or types): the words around the picker. */
const PICK_WORDS: Partial<
  Record<ConditionType, { lead: string; button: string; search: string; noun: string }>
> = {
  ORDER_TAGS: { lead: "tagged", button: "Select tags", search: "Search or add a tag", noun: "tag" },
  TYPE: {
    lead: "of type",
    button: "Select product types",
    search: "Search or add a product type",
    noun: "product type",
  },
  NOT_TYPE: {
    lead: "No product of type",
    button: "Select product types",
    search: "Search or add a product type",
    noun: "product type",
  },
};

/** Customer tags: the choices (like the reference) and the filter row's words. */
const TAG_MATCH_LABEL: Record<TagMatch, string> = {
  ANY: "Has at least one selected tag",
  ALL: "Has every selected tag",
  NONE: "Has none of the selected tags",
  NOT_ALL: "Is missing at least one selected tag",
};
const TAG_MATCH_WORDS: Record<TagMatch, string> = {
  ANY: "",
  ALL: "has all",
  NONE: "has none",
  NOT_ALL: "missing at least one",
};
const MAX_CUSTOMER_TAGS = 20;

const COUNTED_CSS = `
.cf-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.cf-select{min-inline-size:150px}
.cf-num{inline-size:84px}
.cf-add{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center}
.cf-tags{max-block-size:220px;overflow-y:auto;display:flex;flex-direction:column;gap:6px}
.cf-match{min-inline-size:230px}
.cf-grow{flex:1 1 160px;min-inline-size:0}
.cf-short{min-inline-size:96px}
`;

/**
 * Product tags / title contains / type in or not in cart (like the reference):
 * "Any product ⌄" (or Exactly / At least … N), then "tagged ⌄ Select tags" /
 * "of type ⌄ Select product types" with the store's list, or title words typed
 * in and added one at a time. Type not in cart has no count.
 */
function CountedFields({
  c,
  onChange,
  options,
}: {
  c: Extract<Condition, { values: string[] }>;
  onChange: (c: Condition) => void;
  /** The store's tags or product types, for the picker. */
  options: string[];
}) {
  // Picked from a list (tags, types) or typed in (title words).
  const picker = PICK_WORDS[c.type];
  // "Product type not in cart" has no count: no product may match.
  const counted = c.type !== "NOT_TYPE";
  const [query, setQuery] = useState("");
  const [word, setWord] = useState("");
  const count = c.count ?? "ANY";
  const numbered = count !== "ANY" && count !== "ALL";
  const has = (v: string) =>
    c.values.some((x) => x.toLowerCase() === v.trim().toLowerCase());
  const add = (v: string) => {
    const t = v.trim().slice(0, 100);
    if (!t || has(t) || c.values.length >= 30) return;
    onChange({ ...c, values: [...c.values, t] });
  };
  const remove = (v: string) =>
    onChange({
      ...c,
      values: c.values.filter((x) => x.toLowerCase() !== v.toLowerCase()),
    });
  const whole = (v: string) => Math.max(0, Math.round(Number(v) || 0));
  // The store's list plus any typed-in ones, filtered by the search.
  const all = [
    ...options,
    ...c.values.filter(
      (v) => !options.some((t) => t.toLowerCase() === v.toLowerCase()),
    ),
  ];
  const q = query.trim().toLowerCase();
  const shown = q ? all.filter((t) => t.toLowerCase().includes(q)) : all;
  const enter = (run: () => void) => ({
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        run();
      }
    },
  });
  const chips = c.values.length ? (
    <s-stack direction="inline" gap="small-200">
      {c.values.map((v) => (
        <s-clickable-chip
          key={v}
          removable
          accessibilityLabel={`Remove ${v}`}
          onRemove={() => remove(v)}
        >
          {v}
        </s-clickable-chip>
      ))}
    </s-stack>
  ) : null;

  return (
    <>
      <style>{COUNTED_CSS}</style>
      <div className="cf-row">
        {counted ? (
          <>
            <div className="cf-select">
              <s-select
                label="How many products"
                labelAccessibilityVisibility="exclusive"
                value={count}
                onChange={(e) => {
                  const next = e.currentTarget.value as ProductCount;
                  const qty = c.qty ?? 1;
                  onChange({
                    ...c,
                    count: next === "ANY" ? undefined : next,
                    qty: next === "ANY" || next === "ALL" ? undefined : qty,
                    qtyMax:
                      next === "BETWEEN"
                        ? Math.max(qty, c.qtyMax ?? qty + 1)
                        : undefined,
                  });
                }}
              >
                {PRODUCT_COUNTS.map((k) => (
                  <s-option key={k} value={k}>
                    {COUNT_LABEL[k]}
                  </s-option>
                ))}
              </s-select>
            </div>
            {numbered ? (
              <div className="cf-num">
                <s-number-field
                  label={count === "BETWEEN" ? "From" : "Products"}
                  labelAccessibilityVisibility="exclusive"
                  min={0}
                  step={1}
                  value={String(c.qty ?? 0)}
                  onInput={(e) => {
                    const qty = whole(e.currentTarget.value);
                    onChange({
                      ...c,
                      qty,
                      ...(count === "BETWEEN"
                        ? { qtyMax: Math.max(qty, c.qtyMax ?? qty) }
                        : {}),
                    });
                  }}
                />
              </div>
            ) : null}
            {count === "BETWEEN" ? (
              <>
                <s-text>and</s-text>
                <div className="cf-num">
                  <s-number-field
                    label="To"
                    labelAccessibilityVisibility="exclusive"
                    min={c.qty ?? 0}
                    step={1}
                    value={String(c.qtyMax ?? c.qty ?? 0)}
                    onInput={(e) =>
                      onChange({
                        ...c,
                        qtyMax: Math.max(c.qty ?? 0, whole(e.currentTarget.value)),
                      })
                    }
                  />
                </div>
              </>
            ) : null}
          </>
        ) : null}
        {picker ? (
          <>
            <s-text>{picker.lead}</s-text>
            <s-button icon="chevron-down" commandFor="cf-tags-popover">
              {picker.button}
            </s-button>
            <s-popover id="cf-tags-popover" minInlineSize="240px">
              <s-box padding="small">
                <s-stack gap="small">
                  <s-text-field
                    label={picker.search}
                    labelAccessibilityVisibility="exclusive"
                    placeholder={picker.search}
                    value={query}
                    onInput={(e) => setQuery(e.currentTarget.value)}
                    {...enter(() => {
                      add(query);
                      setQuery("");
                    })}
                  />
                  <s-text color="subdued">
                    {q
                      ? `${plural(shown.length, picker.noun)} found`
                      : `${plural(all.length, picker.noun)}. Type to search.`}
                  </s-text>
                  {q && !has(query) ? (
                    <s-stack direction="inline">
                      <s-button
                        variant="tertiary"
                        icon="plus"
                        onClick={() => {
                          add(query);
                          setQuery("");
                        }}
                      >
                        Add &quot;{query.trim()}&quot;
                      </s-button>
                    </s-stack>
                  ) : null}
                  {shown.length ? (
                    <div className="cf-tags">
                      {shown.map((t) => (
                        <s-checkbox
                          key={t}
                          label={t}
                          checked={has(t)}
                          onChange={() => (has(t) ? remove(t) : add(t))}
                        />
                      ))}
                    </div>
                  ) : null}
                </s-stack>
              </s-box>
            </s-popover>
          </>
        ) : null}
      </div>
      <s-text color="subdued">
        {counted
          ? countHelp(c)
          : "Matches when no product in the cart has any of these types."}
      </s-text>
      {picker ? (
        chips
      ) : (
        <>
          <div className="cf-add">
            <s-text-field
              label="Word in the product title"
              labelAccessibilityVisibility="exclusive"
              placeholder="e.g. Blush"
              value={word}
              onInput={(e) => setWord(e.currentTarget.value)}
              {...enter(() => {
                add(word);
                setWord("");
              })}
            />
            <s-button
              disabled={!word.trim()}
              onClick={() => {
                add(word);
                setWord("");
              }}
            >
              Add
            </s-button>
          </div>
          <s-text color="subdued">
            Words to match in product titles, for example &quot;Blush&quot;.
          </s-text>
          {chips}
        </>
      )}
    </>
  );
}

/**
 * "Customers who match any filter" (OR): every filter in its own group. Else all
 * filters share a group (AND). Groups: see conditionsMatch in lib/strategy-config.
 */
const isAnyMode = (conditions: Condition[]) =>
  conditions.length > 1 &&
  new Set(conditions.map((c) => c.group)).size === conditions.length;

/** A filter that isn't set up yet (nothing picked or typed): shown as Incomplete. */
function conditionIncomplete(c: Condition) {
  // "Discount code not used: Any discount code" needs no codes.
  if (c.type === "NO_DISCOUNT_CODE" && c.codes === "ANY") return false;
  if ("ids" in c) return !c.ids.length;
  if ("values" in c) return !c.values.length;
  if (c.type === "CART_ATTRIBUTE")
    return !c.key || (!ATTR_NO_VALUE.includes(attrOp(c)) && !c.value);
  return false;
}

/** A new filter of this type with its starting settings (in group 1). */
function newCondition(type: ConditionType): Condition {
  const group = 1;
  switch (type) {
    case "ORDER_TOTAL":
      return { type, op: "GT", amount: 0, group };
    case "ORDER_QTY":
      return { type, op: "GT", qty: 0, group };
    case "PRODUCT_QTY":
      return { type, ids: [], titles: [], op: "EQ", qty: 1, group };
    case "FIRST_ORDER":
      return { type, first: true, group };
    case "SUBSCRIPTION":
      return { type, has: true, group };
    case "CART_ATTRIBUTE":
      return { type, key: "", value: "", op: "EQ", group };
    case "SEGMENTS":
    case "PRODUCTS":
    case "NOT_PRODUCTS":
    case "COLLECTION":
    case "NOT_COLLECTION":
      return { type, ids: [], titles: [], group };
    default:
      return {
        type,
        values: [],
        ...(type === "CUSTOMER_TAGS" ? { match: "ANY" as const } : {}),
        ...(type === "NO_DISCOUNT_CODE" ? { codes: "SPECIFIC" as const } : {}),
        group,
      };
  }
}

/**
 * Customer tags (like the reference): "Has at least one selected tag ⌄" +
 * "Add customer tag" + Add, then the tags as chips.
 */
function CustomerTagFields({
  c,
  onChange,
}: {
  c: Extract<Condition, { values: string[] }>;
  onChange: (c: Condition) => void;
}) {
  const [tag, setTag] = useState("");
  const full = c.values.length >= MAX_CUSTOMER_TAGS;
  const add = () => {
    const t = tag.trim().slice(0, 100);
    setTag("");
    if (
      !t ||
      full ||
      c.values.some((x) => x.toLowerCase() === t.toLowerCase())
    )
      return;
    onChange({ ...c, values: [...c.values, t] });
  };
  return (
    <>
      <style>{COUNTED_CSS}</style>
      <div className="cf-row">
        <div className="cf-match">
          <s-select
            label="Customer"
            labelAccessibilityVisibility="exclusive"
            value={c.match ?? "ANY"}
            onChange={(e) =>
              onChange({ ...c, match: e.currentTarget.value as TagMatch })
            }
          >
            {TAG_MATCHES.map((m) => (
              <s-option key={m} value={m}>
                {TAG_MATCH_LABEL[m]}
              </s-option>
            ))}
          </s-select>
        </div>
        <div className="cf-grow">
          <s-text-field
            label="Add customer tag"
            labelAccessibilityVisibility="exclusive"
            placeholder="Add customer tag"
            value={tag}
            disabled={full}
            onInput={(e) => setTag(e.currentTarget.value)}
            {...{
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              },
            }}
          />
        </div>
        <s-button disabled={!tag.trim() || full} onClick={add}>
          Add
        </s-button>
      </div>
      <s-text color="subdued">
        Matches tags exactly, ignoring capitalization. Add up to{" "}
        {MAX_CUSTOMER_TAGS} tags.
      </s-text>
      {c.values.length ? (
        <s-stack direction="inline" gap="small-200">
          {c.values.map((v) => (
            <s-clickable-chip
              key={v}
              removable
              accessibilityLabel={`Remove ${v}`}
              onRemove={() =>
                onChange({ ...c, values: c.values.filter((x) => x !== v) })
              }
            >
              {v}
            </s-clickable-chip>
          ))}
        </s-stack>
      ) : null}
    </>
  );
}

/**
 * Discount code used ("Any / All of these codes, Exact / Partial match") and
 * not used ("Any discount code / Codes containing text / Specific codes"),
 * then a code field + "Add code" and the codes as chips (like the reference).
 */
function CodeFields({
  c,
  onChange,
}: {
  c: Extract<Condition, { values: string[] }>;
  onChange: (c: Condition) => void;
}) {
  const [code, setCode] = useState("");
  const notUsed = c.type === "NO_DISCOUNT_CODE";
  const mode = c.codes ?? "SPECIFIC";
  const typing = !notUsed || mode !== "ANY";
  const add = () => {
    const t = code.trim().slice(0, 100);
    setCode("");
    if (
      !t ||
      c.values.length >= 30 ||
      c.values.some((x) => x.toLowerCase() === t.toLowerCase())
    )
      return;
    onChange({ ...c, values: [...c.values, t] });
  };
  const input = typing ? (
    <>
      <div className="cf-grow">
        <s-text-field
          label="Discount code"
          labelAccessibilityVisibility="exclusive"
          placeholder={notUsed ? "e.g. FREEBIE" : "e.g. SUMMER20"}
          value={code}
          onInput={(e) => setCode(e.currentTarget.value)}
          {...{
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            },
          }}
        />
      </div>
      <s-button disabled={!code.trim()} onClick={add}>
        Add code
      </s-button>
    </>
  ) : null;
  return (
    <>
      <style>{COUNTED_CSS}</style>
      {notUsed ? (
        <div className="cf-row">
          <div className="cf-select">
            <s-select
              label="Codes"
              labelAccessibilityVisibility="exclusive"
              value={mode}
              onChange={(e) =>
                onChange({
                  ...c,
                  codes: e.currentTarget.value as NotUsedCodes,
                })
              }
            >
              {NOT_USED_CODES.map((m) => (
                <s-option key={m} value={m}>
                  {NOT_USED_LABEL[m]}
                </s-option>
              ))}
            </s-select>
          </div>
          {input}
        </div>
      ) : (
        <>
          <div className="cf-row">
            <div className="cf-short">
              <s-select
                label="Any or all of the codes"
                labelAccessibilityVisibility="exclusive"
                value={c.match === "ALL" ? "ALL" : "ANY"}
                onChange={(e) =>
                  onChange({
                    ...c,
                    match: e.currentTarget.value === "ALL" ? "ALL" : "ANY",
                  })
                }
              >
                <s-option value="ANY">Any</s-option>
                <s-option value="ALL">All</s-option>
              </s-select>
            </div>
            <s-text>of these codes,</s-text>
            <div className="cf-select">
              <s-select
                label="Match"
                labelAccessibilityVisibility="exclusive"
                value={c.partial ? "PARTIAL" : "EXACT"}
                onChange={(e) =>
                  onChange({
                    ...c,
                    partial: e.currentTarget.value === "PARTIAL" || undefined,
                  })
                }
              >
                <s-option value="EXACT">Exact match</s-option>
                <s-option value="PARTIAL">Partial match</s-option>
              </s-select>
            </div>
          </div>
          <div className="cf-row">{input}</div>
        </>
      )}
      <s-text color="subdued">
        {!typing
          ? "Matches when the order used no discount code."
          : notUsed
            ? 'Type a discount code, then click "Add code" or press Enter, or switch to "Any discount code".'
            : 'Type a discount code, then click "Add code" or press Enter. This rule has no effect until the code is added.'}
      </s-text>
      {typing && c.values.length ? (
        <s-stack direction="inline" gap="small-200">
          {c.values.map((v) => (
            <s-clickable-chip
              key={v}
              removable
              accessibilityLabel={`Remove ${v}`}
              onRemove={() =>
                onChange({ ...c, values: c.values.filter((x) => x !== v) })
              }
            >
              {v}
            </s-clickable-chip>
          ))}
        </s-stack>
      ) : null}
    </>
  );
}

/** Value filters with their own list fields (CountedFields). */
const LIST_FIELDS: readonly ConditionType[] = [
  "ORDER_TAGS",
  "TITLE_CONTAINS",
  "TYPE",
  "NOT_TYPE",
];

/** A filter's settings, shared by the filter cards and the "Add filter" popup. */
function ConditionFields({
  c,
  onChange,
  onPick,
  segments,
  productTags,
  productTypes,
  currency,
}: {
  c: Condition;
  onChange: (c: Condition) => void;
  /** Opens Shopify's product or collection picker for this filter. */
  onPick: () => void;
  segments: Array<{ id: string; name: string }>;
  /** The store's product tags (Product tags filter). */
  productTags: string[];
  /** The store's product types (Product type filters). */
  productTypes: string[];
  /** Store currency code (Order total). */
  currency: string;
}) {
  // Tags / codes text while it's being typed (commas and spaces kept).
  const [valuesText, setValuesText] = useState<string | null>(null);
  // Amount / count text while it's being typed ("12." stays as typed).
  const [numText, setNumText] = useState<string | null>(null);
  const numInput = (
    value: number,
    set: (n: number) => void,
    decimals: boolean,
  ) => ({
    value: numText ?? String(value),
    onInput: (e: { currentTarget: { value: string } }) => {
      setNumText(e.currentTarget.value);
      const n = Math.max(0, Number(e.currentTarget.value) || 0);
      set(decimals ? Math.round(n * 100) / 100 : Math.round(n));
    },
    onChange: () => setNumText(null),
  });
  return (
    <>
      <style>{COUNTED_CSS}</style>
      {c.type === "ORDER_TOTAL" ? (
        <>
          <div className="cf-row">
            <div className="cf-match">
              <s-select
                label="Order total"
                labelAccessibilityVisibility="exclusive"
                value={c.op}
                onChange={(e) =>
                  onChange({ ...c, op: e.currentTarget.value as NumOp })
                }
              >
                {NUM_OPS.map((o) => (
                  <s-option key={o} value={o}>
                    {NUM_OP_LABEL[o]}
                  </s-option>
                ))}
              </s-select>
            </div>
            <div className="cf-grow">
              <s-number-field
                label="Amount"
                labelAccessibilityVisibility="exclusive"
                prefix={`${currency} `}
                min={0}
                step={0.01}
                {...numInput(
                  c.amount,
                  (amount) => onChange({ ...c, amount }),
                  true,
                )}
              />
            </div>
          </div>
          <s-text color="subdued">Uses {currency}, your store currency.</s-text>
        </>
      ) : null}
      {c.type === "ORDER_QTY" ? (
        <>
          <div className="cf-row">
            <div className="cf-select">
              <s-select
                label="Count"
                labelAccessibilityVisibility="exclusive"
                value={c.unit ?? "QTY"}
                onChange={(e) =>
                  onChange({
                    ...c,
                    unit:
                      e.currentTarget.value === "PRODUCTS"
                        ? "PRODUCTS"
                        : undefined,
                  })
                }
              >
                <s-option value="QTY">Total quantity</s-option>
                <s-option value="PRODUCTS">Different products</s-option>
              </s-select>
            </div>
            <div className="cf-select">
              <s-select
                label="Condition"
                labelAccessibilityVisibility="exclusive"
                value={c.op}
                onChange={(e) =>
                  onChange({ ...c, op: e.currentTarget.value as NumOp })
                }
              >
                {(QTY_OPS.includes(c.op) ? QTY_OPS : [...QTY_OPS, c.op]).map(
                  (o) => (
                    <s-option key={o} value={o}>
                      {NUM_OP_LABEL[o]}
                    </s-option>
                  ),
                )}
              </s-select>
            </div>
          </div>
          <s-number-field
            label={c.unit === "PRODUCTS" ? "Products" : "Items"}
            labelAccessibilityVisibility="exclusive"
            min={0}
            step={1}
            {...numInput(c.qty, (qty) => onChange({ ...c, qty }), false)}
          />
        </>
      ) : null}
      {c.type === "PRODUCT_QTY" ? (
        <>
          <s-text color="subdued">
            Rule is met when the number of this product (all variants) in the
            order matches.
          </s-text>
          <s-stack direction="inline" gap="small" alignItems="center">
            {c.titles[0] ? <s-chip>{c.titles[0]}</s-chip> : null}
            <s-button onClick={() => onPick()}>
              {c.ids.length ? "Change product" : "Select product"}
            </s-button>
          </s-stack>
          <s-grid
            gridTemplateColumns="minmax(0, 1fr) minmax(0, 1fr)"
            gap="small"
          >
            <s-select
              label="Condition"
              value={c.op}
              onChange={(e) =>
                onChange({
                  ...c,
                  op: e.currentTarget.value as CompareOp,
                })
              }
            >
              {(["GTE", "LTE", "EQ"] as const).map((o) => (
                <s-option key={o} value={o}>
                  {OP_LABEL[o]}
                </s-option>
              ))}
            </s-select>
            <s-number-field
              label="Items"
              min={0}
              step={1}
              value={String(c.qty)}
              onInput={(e) =>
                onChange({
                  ...c,
                  qty: Math.max(
                    0,
                    Math.round(Number(e.currentTarget.value) || 0),
                  ),
                })
              }
            />
          </s-grid>
        </>
      ) : null}
      {"values" in c && LIST_FIELDS.includes(c.type) ? (
        <CountedFields
          c={c}
          onChange={onChange}
          options={c.type === "ORDER_TAGS" ? productTags : productTypes}
        />
      ) : null}
      {"values" in c && c.type === "CUSTOMER_TAGS" ? (
        <CustomerTagFields c={c} onChange={onChange} />
      ) : null}
      {"values" in c &&
      (c.type === "DISCOUNT_CODE" || c.type === "NO_DISCOUNT_CODE") ? (
        <CodeFields c={c} onChange={onChange} />
      ) : null}
      {"values" in c &&
      !LIST_FIELDS.includes(c.type) &&
      c.type !== "CUSTOMER_TAGS" &&
      c.type !== "DISCOUNT_CODE" &&
      c.type !== "NO_DISCOUNT_CODE" ? (
        <>
          <s-text color="subdued">{VALUE_FIELD[c.type].text}</s-text>
          <s-text-field
            label={VALUE_FIELD[c.type].label}
            placeholder={VALUE_FIELD[c.type].placeholder}
            details="Separate several with commas. Not case-sensitive."
            value={valuesText ?? c.values.join(", ")}
            onInput={(e) => {
              // Saved as typed (so "Add filter" never misses it); shown raw until done.
              setValuesText(e.currentTarget.value);
              onChange({
                ...c,
                values: splitValues(e.currentTarget.value),
              });
            }}
            onChange={(e) => {
              setValuesText(null);
              onChange({
                ...c,
                values: splitValues(e.currentTarget.value),
              });
            }}
          />
        </>
      ) : null}
      {(PICK_FILTERS as readonly string[]).includes(c.type) && "ids" in c ? (
        <>
          <s-text color="subdued">
            {PICK_TEXT[c.type as (typeof PICK_FILTERS)[number]]}
          </s-text>
          {c.titles.length ? (
            <s-stack direction="inline" gap="small-200">
              {c.titles.map((t, j) => (
                <s-chip key={c.ids[j] ?? t}>{t}</s-chip>
              ))}
            </s-stack>
          ) : null}
          <s-stack direction="inline">
            <s-button onClick={() => onPick()}>
              {c.type === "COLLECTION" || c.type === "NOT_COLLECTION"
                ? c.ids.length
                  ? "Edit collections"
                  : "Select collections"
                : c.ids.length
                  ? "Edit products"
                  : "Select products"}
            </s-button>
          </s-stack>
        </>
      ) : null}
      {c.type === "FIRST_ORDER" ? (
        <s-choice-list
          label="First order"
          labelAccessibilityVisibility="exclusive"
          values={[c.first ? "FIRST" : "RETURNING"]}
          onChange={(e) =>
            onChange({
              ...c,
              first:
                (e.currentTarget as unknown as { values: string[] })
                  .values[0] !== "RETURNING",
            })
          }
        >
          <s-choice value="FIRST">First-time customer</s-choice>
          <s-choice value="RETURNING">Returning customer</s-choice>
        </s-choice-list>
      ) : null}
      {c.type === "SUBSCRIPTION" ? (
        <s-choice-list
          label="Subscription in cart"
          labelAccessibilityVisibility="exclusive"
          values={[c.has ? "HAS" : "NONE"]}
          onChange={(e) =>
            onChange({
              ...c,
              has:
                (e.currentTarget as unknown as { values: string[] })
                  .values[0] !== "NONE",
            })
          }
        >
          <s-choice value="HAS">
            Cart must contain products with selling plans
            <s-text slot="details">
              Only show this offer when the cart includes products with selling
              plans
            </s-text>
          </s-choice>
          <s-choice value="NONE">
            Cart must not contain products with selling plans
            <s-text slot="details">
              Only show this offer when the cart does not include products with
              selling plans
            </s-text>
          </s-choice>
        </s-choice-list>
      ) : null}
      {c.type === "CART_ATTRIBUTE" ? (
        <>
          <div className="cf-row">
            <div className="cf-grow">
              <s-text-field
                label="Attribute key"
                labelAccessibilityVisibility="exclusive"
                placeholder="e.g., customer_type"
                value={c.key}
                onInput={(e) => onChange({ ...c, key: e.currentTarget.value })}
                onChange={(e) =>
                  onChange({ ...c, key: e.currentTarget.value.trim() })
                }
              />
            </div>
            <div className="cf-select">
              <s-select
                label="Condition"
                labelAccessibilityVisibility="exclusive"
                value={attrOp(c)}
                onChange={(e) =>
                  onChange({ ...c, op: e.currentTarget.value as AttrOp })
                }
              >
                {ATTR_OPS.map((o) => (
                  <s-option key={o} value={o}>
                    {ATTR_OP_LABEL[o]}
                  </s-option>
                ))}
              </s-select>
            </div>
          </div>
          {ATTR_NO_VALUE.includes(attrOp(c)) ? null : (
            <s-text-field
              label="Attribute value"
              labelAccessibilityVisibility="exclusive"
              placeholder="e.g., vip"
              value={c.value}
              onInput={(e) => onChange({ ...c, value: e.currentTarget.value })}
              onChange={(e) =>
                onChange({ ...c, value: e.currentTarget.value.trim() })
              }
            />
          )}
          <s-text color="subdued">
            Matching ignores upper and lowercase letters.
          </s-text>
        </>
      ) : null}
      {c.type === "SEGMENTS" ? (
        segments.length ? (
          <s-choice-list
            label="Customer is in any of these segments"
            multiple
            values={c.ids}
            onChange={(e) => {
              const ids = (
                e.currentTarget as unknown as {
                  values: string[];
                }
              ).values;
              onChange({
                ...c,
                ids,
                titles: ids.map(
                  (id) => segments.find((s) => s.id === id)?.name ?? id,
                ),
              });
            }}
          >
            {segments.map((s) => (
              <s-choice key={s.id} value={s.id}>
                {s.name}
              </s-choice>
            ))}
          </s-choice-list>
        ) : (
          <s-text color="subdued">
            No customer segments yet. Create them in Shopify under Customers →
            Segments.
          </s-text>
        )
      ) : null}
    </>
  );
}

/** Products and content → "Use it", "Products", "Source", "Content block": grey pills (like the
 * reference) that get clearly darker on hover. */
const PC_BTN_CSS = `
.pc-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 12px;border-radius:999px;background:#e3e3e3;box-shadow:none;font-family:inherit;font-size:12px;line-height:16px;font-weight:650;color:#303030;white-space:nowrap;cursor:pointer}
.pc-btn:hover{background:#d4d4d4}
.pc-btn:active{background:#c9c9c9}
.pc-btn:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.pc-btn:disabled{background:#f1f1f1;color:#b5b5b5;cursor:default}
`;

/** "Add source" popup (like the reference): section headings, rounded lists with inset dividers,
 * rows with a 40px icon tile and a chevron. Uses DIALOG_CSS for the box. */
const SRC_CSS = `
.src-body{padding:22px 20px 16px}
.src-section + .src-section{margin-top:18px}
.src-back{margin-bottom:12px}
.src-head{display:flex;align-items:center;gap:8px;margin-bottom:16px;font-size:15px;line-height:24px;font-weight:550;color:#303030}
.src-list{border:1px solid #ebebeb;border-radius:16px;overflow:hidden}
.src-row{all:unset;position:relative;box-sizing:border-box;width:100%;display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:16px;align-items:center;padding:12.5px 14px;cursor:pointer;font-family:inherit;font-size:13px;line-height:20px;color:#303030}
.src-row + .src-row::before{content:"";position:absolute;top:0;left:14px;right:14px;border-top:1px solid #ebebeb}
.src-row.plain{grid-template-columns:minmax(0,1fr) auto}
.src-row:hover:not([aria-disabled="true"]){background:#f7f7f7}
.src-row:focus-visible{outline:2px solid #005bd3;outline-offset:-2px}
.src-row[aria-disabled="true"]{cursor:default;color:#8a8a8a}
.src-title,.src-text,.src-warn{display:block}
.src-title{font-weight:550}
.src-badge{display:inline-block;margin-left:6px;padding:0 6px;border-radius:6px;background:#cdfee1;color:#0c5132;font-size:11px;line-height:18px;font-weight:550;vertical-align:1px}
.src-text{color:#616161}
.src-warn{color:#b28400;font-size:12px;line-height:16px;margin-top:2px}
`;


/** "Add filter" popup (like the reference): pill tabs over a full-width divider, then an
 * edge-to-edge list of grouped rows with an icon tile. Uses DIALOG_CSS for the box. */
const FILTER_CSS = `
.af-bar{flex:none;display:flex;align-items:center;gap:2px;flex-wrap:wrap;padding:12px 14px 11px 16px;border-bottom:1px solid #e3e3e3}
.af-tab{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 12px;border-radius:999px;font-family:inherit;font-size:12px;line-height:16px;font-weight:500;color:#303030;cursor:pointer}
.af-tab-ic{padding-left:6px}
.af-tab:hover{background:#f1f1f1}
.af-tab[aria-selected="true"]{background:#ebebeb}
.af-tab:focus-visible,.af-find:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.af-find{all:unset;box-sizing:border-box;margin-left:auto;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;cursor:pointer;background:#f1f1f1}
.af-find:hover,.af-find[aria-pressed="true"]{background:#e3e3e3}
.af-search{flex:none;padding:10px 12px;border-bottom:1px solid #e3e3e3}
.af-list{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain}
.af-group{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:6px;padding:6px 14px;background:#f7f7f7;border-bottom:1px solid #e3e3e3;font-size:12px;line-height:16px;font-weight:600;color:#616161}
.af-row{all:unset;box-sizing:border-box;width:100%;display:grid;grid-template-columns:28px minmax(0,1fr);gap:12px;align-items:center;padding:6px 16px;border-bottom:1px solid #ebebeb;cursor:pointer;font-family:inherit;font-size:13px;line-height:19.5px;color:#303030}
.af-list > div:last-child .af-row:last-child{border-bottom:0}
.af-row:hover{background:#f7f7f7}
.af-row:focus-visible{outline:2px solid #005bd3;outline-offset:-2px}
.af-ico{position:relative;width:28px;height:28px;border-radius:8px;background:#f1f1f1;display:grid;place-items:center}
.af-ico.not::after{content:"";position:absolute;right:-3px;bottom:-3px;width:11px;height:11px;box-sizing:border-box;border-radius:50%;border:1.5px solid #fff;background:#e51c00 linear-gradient(#fff,#fff) center/5px 1.5px no-repeat}
.af-title,.af-text,.af-warn{display:block}
.af-title{font-weight:650}
.af-text{color:#616161}
.af-warn{color:#b28400;font-size:12px;line-height:16px}
.af-empty{padding:16px;color:#616161;font-size:13px}
`;

/** "Choose markets" modal (like the reference): one rounded list, grey select-all head, a checkbox row per market. */
const MARKET_CSS = `
.mk-list{border:1px solid #e3e3e3;border-radius:12px;max-height:360px;overflow:auto}
.mk-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:#f7f7f7;border-bottom:1px solid #e3e3e3}
.mk-all,.mk-row{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:10px;cursor:pointer;font-size:13px;line-height:20px;color:#303030}
.mk-all{color:#616161}
.mk-row{width:100%;padding:10px 12px;border-bottom:1px solid #ebebeb}
.mk-row:last-child{border-bottom:0}
.mk-row:hover{background:#f7f7f7}
.mk-all:focus-visible,.mk-row:focus-visible,.mk-clear:focus-visible{outline:2px solid #005bd3;outline-offset:-2px;border-radius:4px}
.mk-box{flex:none;width:16px;height:16px;box-sizing:border-box;border:1px solid #8a8a8a;border-radius:4px;background:#fff;display:grid;place-items:center}
[aria-checked="true"]>.mk-box,[aria-checked="mixed"]>.mk-box{background:#303030;border-color:#303030}
[aria-checked="true"]>.mk-box::after{content:"";width:4px;height:8px;box-sizing:border-box;border:solid #fff;border-width:0 2px 2px 0;transform:translateY(-1px) rotate(45deg)}
[aria-checked="mixed"]>.mk-box::after{content:"";width:8px;height:2px;border-radius:1px;background:#fff}
.mk-name{min-width:0}
.mk-name,.mk-sub{display:block}
.mk-sub{font-size:12px;line-height:16px;color:#616161}
.mk-clear{all:unset;cursor:pointer;font-size:13px;line-height:20px;color:#005bd3}
.mk-clear:hover{text-decoration:underline}
.mk-empty{padding:16px 12px;color:#616161;font-size:13px}
`;

/** "Select products" (the app's own picker, like the reference): search + Filter, chip row, a rounded
 * list with thumbnails and prices, count, then Cancel / Select. Uses DIALOG_CSS for the box and MARKET_CSS for the list. */
const PICKER_CSS = `
.pk-dialog{height:min(600px,calc(100vh - 32px))}
.pk-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;padding:4px 20px 0}
.pk-top{flex:none;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center}
.pk-search{box-sizing:border-box;height:30px;display:flex;align-items:center;gap:4px;padding:0 10px 0 8px;border:1px solid #cccccc;border-radius:12px;background:#fff;cursor:text}
.pk-search:focus-within{border-color:#303030;outline:2px solid #005bd3;outline-offset:1px}
.pk-search input{all:unset;flex:1;min-width:0;font-family:inherit;font-size:13px;line-height:20px;color:#303030}
.pk-search input::placeholder{color:#616161;opacity:1}
.pk-filter{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:2px;height:28px;padding:0 12px 0 6px;border-radius:10px;background:#e3e3e3;font-family:inherit;font-size:12px;line-height:16px;font-weight:550;color:#303030;cursor:pointer}
.pk-filter:hover,.pk-filter[aria-pressed="true"]{background:#d4d4d4}
.pk-filters{flex:none;margin-top:12px}
.pk-bar{flex:none;display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:12px}
.pk-chip{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:8px;background:#f1f1f1;font-family:inherit;font-size:12px;line-height:16px;font-weight:550;color:#303030;cursor:pointer}
.pk-chip:hover{background:#e3e3e3}
.pk-chip:disabled{background:#f7f7f7;color:#b5b5b5;cursor:default}
.pk-sep{width:1px;height:20px;background:#e3e3e3;margin:0 4px}
.pk-tag{display:inline-flex;align-items:center;gap:2px;height:20px;padding:0 4px 0 8px;box-sizing:border-box;border-radius:8px;background:#f1f1f1;font-size:12px;line-height:16px;font-weight:550;color:#303030}
.pk-x{all:unset;box-sizing:border-box;width:16px;height:16px;display:grid;place-items:center;border-radius:4px;cursor:pointer}
.pk-x:hover{background:#e3e3e3}
.pk-chip:focus-visible,.pk-x:focus-visible,.pk-filter:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.pk-list{flex:0 1 auto;min-height:0;max-height:none;margin-top:14px;overscroll-behavior:contain}
.pk-list .mk-all{gap:12px}
.pk-list .mk-row{gap:12px;padding:8px 16px 8px 12px}
.pk-list .mk-box{margin-right:2px;border-radius:5px}
.pk-list [aria-checked="false"]>.mk-box{border-color:#b5b5b5}
.pk-thumb{flex:none;width:40px;height:40px;box-sizing:border-box;border:1px solid #e3e3e3;border-radius:8px;overflow:hidden;background:#fff;display:grid;place-items:center}
.pk-thumb img{width:100%;height:100%;object-fit:contain}
.pk-main{flex:1;min-width:0}
.pk-title{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pk-sub{display:block;margin-top:2px;font-size:13px;line-height:20px;color:#616161}
.pk-out{color:#8e1f0b}
.pk-price{flex:none;padding-left:12px;white-space:nowrap;text-align:right}
.pk-list .mk-row:last-child{border-bottom:1px solid #ebebeb}
.pk-list > div:last-child > .mk-row:last-child{border-bottom:0}
.pk-vt{all:unset;display:inline-flex;align-items:center;gap:2px;border-radius:4px;cursor:pointer}
.pk-vt:hover{text-decoration:underline}
.pk-vt:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.pk-list .pk-vrow{padding-left:54px;background:#fafafa}
.pk-count{flex:none;margin-top:12px;font-size:13px;line-height:20px;color:#616161}
`;

/** The store's active Shopify Markets: name, currency and countries. Empty if Markets can't be read. */
async function shopMarketCountries(
  admin: Awaited<ReturnType<typeof authenticate.admin>>["admin"],
) {
  try {
    const res = await admin.graphql(
      `#graphql
      query StrategyMarkets {
        markets(first: 50) {
          nodes {
            name
            status
            currencySettings { baseCurrency { currencyCode } }
            conditions {
              regionsCondition {
                regions(first: 250) { nodes { ... on MarketRegionCountry { code } } }
              }
            }
          }
        }
      }`,
    );
    const json = await res.json();
    const out: Array<{
      name: string;
      currency: string | null;
      countries: string[];
    }> = [];
    for (const m of json.data?.markets?.nodes ?? []) {
      if (m.status !== "ACTIVE") continue;
      const countries = (m.conditions?.regionsCondition?.regions?.nodes ?? [])
        .map((r) => (r as { code?: string }).code)
        .filter((c): c is string => !!c);
      if (countries.length)
        out.push({
          name: m.name,
          currency: m.currencySettings?.baseCurrency?.currencyCode ?? null,
          countries,
        });
    }
    return out;
  } catch (e) {
    console.error("markets query failed", e);
    return [];
  }
}

/** The store's customer segments, for the Shopify segments filter. Empty if they can't be read. */
async function shopSegments(
  admin: Awaited<ReturnType<typeof authenticate.admin>>["admin"],
) {
  try {
    const res = await admin.graphql(
      `#graphql
      query StrategySegments {
        segments(first: 100) { nodes { id name } }
      }`,
    );
    const json = await res.json();
    return (json.data?.segments?.nodes ?? []).map((s) => ({
      id: s.id,
      name: s.name,
    }));
  } catch (e) {
    console.error("segments query failed", e);
    return [] as Array<{ id: string; name: string }>;
  }
}

/** The store's product tags, for the Product tags filter. Empty if they can't be read. */
async function shopProductTags(
  admin: Awaited<ReturnType<typeof authenticate.admin>>["admin"],
) {
  try {
    const res = await admin.graphql(
      `#graphql
      query StrategyProductTags {
        productTags(first: 250) { nodes }
      }`,
    );
    const json = await res.json();
    return (json.data?.productTags?.nodes ?? []) as string[];
  } catch (e) {
    console.error("product tags query failed", e);
    return [] as string[];
  }
}

/** The store's product types, for the Product type filters. Empty if they can't be read. */
async function shopProductTypes(
  admin: Awaited<ReturnType<typeof authenticate.admin>>["admin"],
) {
  try {
    const res = await admin.graphql(
      `#graphql
      query StrategyProductTypes {
        productTypes(first: 250) { nodes }
      }`,
    );
    const json = await res.json();
    return ((json.data?.productTypes?.nodes ?? []) as string[]).filter(Boolean);
  } catch (e) {
    console.error("product types query failed", e);
    return [] as string[];
  }
}

/** The store's product metafields that hold products (for the Metafields source). */
async function shopMetafieldRefs(
  admin: Awaited<ReturnType<typeof authenticate.admin>>["admin"],
) {
  try {
    const res = await admin.graphql(
      `#graphql
      query StrategyProductMetafieldDefs {
        metafieldDefinitions(first: 100, ownerType: PRODUCT) {
          nodes { name namespace key type { name } }
        }
      }`,
    );
    const json = await res.json();
    return (json.data?.metafieldDefinitions?.nodes ?? [])
      .filter((m) =>
        ["product_reference", "list.product_reference"].includes(m.type.name),
      )
      .map((m) => ({
        name: m.name,
        key: `${m.namespace}.${m.key}`,
        list: m.type.name.startsWith("list."),
      }));
  } catch (e) {
    console.error("metafield definitions query failed", e);
    return [] as { name: string; key: string; list: boolean }[];
  }
}

/** A module's variant: price, title and its product's option names (null if gone). */
type ModulePriceNode = {
  id?: string;
  title?: string;
  price?: string;
  product?: { id: string; options: { name: string }[] } | null;
} | null;

/** Live prices, variant titles and option names for the strategy's products. */
async function modulePriceNodes(
  admin: Awaited<ReturnType<typeof authenticate.admin>>["admin"],
  ids: string[],
): Promise<ModulePriceNode[]> {
  const pr = await admin.graphql(
    `#graphql
    query StrategyModulePrices($ids: [ID!]!) { nodes(ids: $ids) { ... on ProductVariant { id title price product { id options { name } } } } }`,
    { variables: { ids } },
  );
  return ((await pr.json()).data?.nodes ?? []) as ModulePriceNode[];
}

/**
 * A few of the store's products shown in the preview (for reference only) until the
 * strategy has its own. Plain placeholders if there are none or Shopify doesn't answer.
 */
async function shopPreviewSamples(
  admin: Awaited<ReturnType<typeof authenticate.admin>>["admin"],
): Promise<OfferModule[]> {
  let samples: OfferModule[] = [];
  try {
    const sr = await admin.graphql(
      `#graphql
      query StrategyPreviewSamples {
        products(first: 3, query: "status:active", sortKey: UPDATED_AT, reverse: true) {
          nodes {
            id
            title
            featuredMedia { preview { image { url(transform: { maxWidth: 120, maxHeight: 120 }) } } }
            variants(first: 1) { nodes { id price } }
          }
        }
      }`,
    );
    const nodes = ((await sr.json()).data?.products?.nodes ?? []) as {
      id: string;
      title: string;
      featuredMedia?: {
        preview?: { image?: { url: string } | null } | null;
      } | null;
      variants: { nodes: { id: string; price: string }[] };
    }[];
    samples = nodes
      .filter((p) => p.variants.nodes.length)
      .map((p) => ({
        productId: p.id,
        variantId: p.variants.nodes[0].id,
        title: p.title,
        image: p.featuredMedia?.preview?.image?.url ?? null,
        price: Number(p.variants.nodes[0].price) || 0,
      }));
  } catch (e) {
    console.error("preview samples", e);
  }
  return samples.length
    ? samples
    : [49, 29, 19].map((price, i) => ({
        productId: `sample-${i}`,
        variantId: "",
        title: "Sample product",
        image: null,
        price,
      }));
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const offer = await db.offer.findFirst({ where: { id: params.id, shop } });
  if (!offer) throw redirect("/app/strategies");

  // Older strategies kept the product on the offer itself.
  let modules = parseModules(offer.modules);
  if (!modules.length && offer.productId)
    modules = [
      {
        productId: offer.productId,
        variantId: offer.variantId,
        title: offer.productTitle,
        image: offer.productImage,
        price: 0,
      },
    ];

  // Everything below is independent of each other: start it all at once, so opening
  // the editor costs one round trip to Shopify instead of several in a row.
  const [
    settings,
    others,
    shopData,
    priceNodes,
    previewSamples,
    connected,
    shopMarkets,
    segments,
    productTags,
    productTypes,
    metafieldRefs,
    splitTest,
    content,
  ] = await Promise.all([
    getSettings(shop),
    db.offer.findMany({
      where: { shop, id: { not: offer.id } },
      select: { id: true, title: true, status: true },
      orderBy: { updatedAt: "desc" },
    }),
    admin
      .graphql(
        `#graphql
      query StrategyEditorShop { shop { currencyCode shipsToCountries ianaTimezone } }`,
      )
      .then(async (res) => (await res.json()).data?.shop),
    // Live prices for the preview.
    modules.length
      ? modulePriceNodes(
          admin,
          modules.map((m) => m.variantId).filter(Boolean),
        )
      : Promise.resolve([] as ModulePriceNode[]),
    shopPreviewSamples(admin),
    connectedIntegrations(shop).catch(() => [] as string[]),
    shopMarketCountries(admin),
    shopSegments(admin),
    shopProductTags(admin),
    shopProductTypes(admin),
    shopMetafieldRefs(admin),
    // Variant B of a split test: link back to the test.
    db.splitTest.findFirst({
      where: { shop, variantId: offer.id, status: { in: ["DRAFT", "RUNNING"] } },
      select: { id: true, name: true, status: true },
    }),
    // Content blocks are shared saved blocks the strategy links ({ ref }); ones
    // stored in the strategy itself (saved before) move to the library first.
    moveInlineBlocks(shop, offer.id, offer.content).then(async (contentJson) => ({
      contentJson,
      library: await blockLibrary(shop, 200),
    })),
  ]);
  const shopTz = (shopData?.ianaTimezone as string) || "UTC";
  const tz = offer.scheduleTz || shopTz;
  const start = utcToZoned(offer.startsAt, tz);
  const end = utcToZoned(offer.endsAt, tz);

  // Option names of each product (Group of Products → Separate offers).
  const productOptions: Record<string, string[]> = {};
  // Variant names ("Small") for the One-click preview's Options box.
  const variantTitles: Record<string, string> = {};
  if (modules.length) {
    const price = new Map(
      priceNodes.filter((n) => n?.id).map((n) => [n!.id!, Number(n!.price)]),
    );
    for (const n of priceNodes)
      if (n?.id && n.title && n.title !== "Default Title")
        variantTitles[n.id] = n.title;
    for (const n of priceNodes)
      if (n?.product)
        productOptions[n.product.id] = n.product.options
          .map((o) => o.name)
          // "Title" is Shopify's option for products without variants.
          .filter((o) => o !== "Title");
    modules = modules.map((m) => ({
      ...m,
      price: price.get(m.variantId) ?? m.price,
    }));
  }

  const conditions = parseConditions(offer.conditions);
  const inMarkets = new Set(shopMarkets.flatMap((m) => m.countries));
  const { contentJson } = content;
  const savedBlocks: SavedBlockItem[] = content.library.map((b) => ({
    id: b.id,
    name: b.name,
    block: b.block,
    status: b.status,
    usedBy: b.usedBy.length,
  }));
  const known = new Set(savedBlocks.map((b) => b.id));

  return {
    splitTest,
    savedBlocks,
    connected,
    productOptions,
    variantTitles,
    previewSamples,
    id: offer.id,
    currency: (shopData?.currencyCode as string) || "USD",
    // Shopify Markets (each with its currency), then countries it ships to outside them.
    markets: shopMarkets,
    // Customer segments for the Shopify segments filter.
    segments,
    // The store's product tags and types for the Product tags / type filters.
    productTags,
    productTypes,
    // Product metafields holding products (Metafields source).
    metafieldRefs,
    countries: [
      ...new Set((shopData?.shipsToCountries ?? []) as string[]),
    ].filter((c) => /^[A-Z]{2}$/.test(c) && !inMarkets.has(c)),
    shopTz,
    others,
    globals: {
      globalDiscount: settings.globalDiscount,
      productDiscounts: parseProductDiscounts(settings.productDiscounts),
      hidden: parseExcludedProducts(settings.productExclusions),
    },
    form: {
      title: offer.title,
      status: ((STATUSES as readonly string[]).includes(offer.status)
        ? offer.status
        : "DRAFT") as Status,
      // The guided sentence is gone: every strategy opens in the advanced builder.
      buildMode: "ADVANCED",
      markets: parseMarkets(offer.market),
      placements: parsePlacements(offer.placements),
      audience: conditions.length ? "FILTER" : "ALL",
      conditions,
      modules,
      rules: parseRules(offer.modules),
      content: parseRefs(contentJson).filter((id) => known.has(id)),
      display: parseDisplay(offer.display),
      headline: offer.headline,
      description: offer.description,
      buttonText: offer.buttonText,
      discountType: offer.discountType,
      discountValue: offer.discountValue,
      discountCode: offer.discountCode,
      stackWithSale: offer.stackWithSale,
      combineProduct: offer.combineProduct,
      combineOrder: offer.combineOrder,
      combineShipping: offer.combineShipping,
      buyQty: offer.buyQty,
      getQty: offer.getQty,
      getPercent: offer.getPercent,
      maxQuantity: offer.maxQuantity,
      quantityAdded: offer.quantityAdded,
      quantityRule: (QUANTITY_RULES as readonly string[]).includes(
        offer.quantityRule,
      )
        ? (offer.quantityRule as QuantityRule)
        : "ANY",
      offerBehavior: (["RESHOW", "FALLBACK", "NONE"].includes(
        offer.offerBehavior,
      )
        ? offer.offerBehavior
        : "RESHOW") as StrategyForm["offerBehavior"],
      fallbackOfferId: offer.fallbackOfferId,
      startDate: start.date,
      startTime: start.time,
      endDate: end.date,
      endTime: end.time,
      tz,
      countdownMinutes: offer.countdownMinutes,
      productSelection: offer.productSelection === "GRID" ? "GRID" : "FIRST",
      freeShippingPick:
        offer.freeShippingPick === "SELECTED" ? "SELECTED" : "ANY",
      splitOption: offer.splitOption,
    } satisfies StrategyForm as StrategyForm,
  };
};

const isZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const intent = String(fd.get("intent") ?? "save");

  // Collection Upsell / Product Tags / Search Query / On-Sale: matching active products become the offer's products.
  if (
    intent === "collectionProducts" ||
    intent === "tagProducts" ||
    intent === "searchProducts" ||
    intent === "onSaleProducts"
  ) {
    type Node = {
      id: string;
      title: string;
      status: string;
      featuredMedia?: {
        preview?: { image?: { url: string } | null } | null;
      } | null;
      variants: {
        nodes: { id: string; price: string; compareAtPrice?: string | null }[];
      };
    };
    const productFields = `id title status featuredMedia { preview { image { url } } } variants(first: 1) { nodes { id price compareAtPrice } }`;
    // Only letters, digits, spaces, - and _ so a value can't change the search syntax.
    const clean = (v: unknown) =>
      String(v ?? "")
        .replace(/[^\p{L}\p{N} _-]/gu, "")
        .trim()
        .slice(0, 60);
    const list = (v: unknown) =>
      String(v ?? "")
        .split(",")
        .map(clean)
        .filter(Boolean)
        .slice(0, 10);
    const search = async (query: string, first = 30) => {
      const res = await admin.graphql(
        `
        query StrategyFindProducts($query: String!, $first: Int!) {
          products(first: $first, query: $query) { nodes { ${productFields} } }
        }`,
        { variables: { query, first } },
      );
      return ((await res.json()).data?.products?.nodes ?? []) as Node[];
    };
    let source = "";
    let nodes: Node[] = [];
    let kind: ModuleKind = "COLLECTION";
    if (intent === "collectionProducts") {
      const id = String(fd.get("collectionId") ?? "");
      if (!/^gid:\/\/shopify\/Collection\/\d+$/.test(id))
        return { ok: false, message: "Choose a collection" };
      const res = await admin.graphql(
        `
        query StrategyCollectionProducts($id: ID!) {
          collection(id: $id) { title products(first: 30) { nodes { ${productFields} } } }
        }`,
        { variables: { id } },
      );
      const col = (await res.json()).data?.collection as
        { title: string; products: { nodes: Node[] } } | null | undefined;
      if (!col) return { ok: false, message: "Collection not found" };
      source = col.title;
      nodes = col.products.nodes;
    } else if (intent === "tagProducts") {
      const tags = list(fd.get("tags"));
      const hide = list(fd.get("excludeTags"));
      if (!tags.length) return { ok: false, message: "Enter a tag" };
      const q = `status:active (${tags.map((t) => `tag:'${t}'`).join(" OR ")})${hide.map((t) => ` -tag:'${t}'`).join("")}`;
      nodes = await search(q);
      source = `tag${tags.length > 1 ? "s" : ""} ${tags.join(", ")}`;
      kind = "TAGS";
    } else if (intent === "searchProducts") {
      const term = clean(fd.get("query"));
      if (!term) return { ok: false, message: "Enter a search query" };
      nodes = await search(`status:active ${term}`);
      source = `search "${term}"`;
      kind = "SEARCH";
    } else {
      // Compare-at price above the price = on sale.
      nodes = (await search("status:active", 100)).filter((p) => {
        const v = p.variants.nodes[0];
        return v && Number(v.compareAtPrice) > Number(v.price);
      });
      source = "on sale";
      kind = "ON_SALE";
    }
    const collectionModules: OfferModule[] = nodes
      .filter((p) => p.status === "ACTIVE" && p.variants.nodes.length)
      .slice(0, COLLECTION_LIMIT)
      .map((p) => ({
        productId: p.id,
        variantId: p.variants.nodes[0].id,
        title: p.title,
        image: p.featuredMedia?.preview?.image?.url ?? null,
        price: Number(p.variants.nodes[0].price) || 0,
        kind,
        source,
      }));
    if (!collectionModules.length)
      return {
        ok: false,
        message:
          kind === "ON_SALE"
            ? "No active products are on sale (set a compare-at price above the price)"
            : `No active products found for ${source}`,
      };
    return { ok: true, collectionModules };
  }

  if (intent === "deleteSavedBlock") {
    // Strategies that link it skip it from now on (and drop it when next saved).
    await db.savedBlock.deleteMany({
      where: { id: String(fd.get("id") ?? ""), shop },
    });
    return { ok: true, intent, message: "Block deleted" };
  }

  // Global settings (shared by every strategy), saved on their own.
  if (intent === "globalDiscount") {
    const raw = String(fd.get("value") ?? "").trim();
    const n = Number(raw);
    if (raw && (!Number.isFinite(n) || n < 0 || n > 100))
      return { ok: false, message: "Use a percentage from 0 to 100" };
    await updateSettings(shop, { globalDiscount: raw && n > 0 ? n : null });
    return { ok: true, message: "Global discount saved" };
  }
  if (intent === "productDiscounts") {
    const list = parseProductDiscounts(String(fd.get("value") ?? "[]"));
    await updateSettings(shop, { productDiscounts: JSON.stringify(list) });
    return { ok: true, message: "Product discounts saved" };
  }
  if (intent === "hiddenProducts") {
    const list = parseExcludedProducts(String(fd.get("value") ?? "[]")).slice(
      0,
      100,
    );
    await updateSettings(shop, { productExclusions: JSON.stringify(list) });
    return { ok: true, message: "Hidden products saved" };
  }

  let f: StrategyForm;
  try {
    f = JSON.parse(String(fd.get("data") ?? "{}")) as StrategyForm;
  } catch {
    return { ok: false, message: "Could not read the form" };
  }
  const str = (v: unknown, max: number) =>
    String(v ?? "")
      .trim()
      .slice(0, max);
  const modules = parseModules(JSON.stringify(f.modules ?? []));
  const rules = parseRules(JSON.stringify(f.rules ?? []));
  const conditions =
    f.audience === "FILTER"
      ? parseConditions(JSON.stringify(f.conditions ?? []))
      : [];
  const placements = parsePlacements(JSON.stringify(f.placements ?? []));
  const markets = (Array.isArray(f.markets) ? f.markets : [])
    .map((m) => String(m).toUpperCase())
    .filter((m) => /^[A-Z]{2}$/.test(m));
  const tz = isZone(String(f.tz)) ? String(f.tz) : "UTC";
  const startsAt = f.startDate
    ? zonedToUtc(String(f.startDate), String(f.startTime || "00:00"), tz)
    : null;
  const endsAt = f.endDate
    ? zonedToUtc(String(f.endDate), String(f.endTime || "00:00"), tz)
    : null;
  let status: Status = (STATUSES as readonly string[]).includes(f.status)
    ? f.status
    : "DRAFT";
  // A future go-live time means "scheduled", whatever the select says.
  if (status === "ACTIVE" && startsAt && startsAt.getTime() > Date.now())
    status = "SCHEDULED";
  if (status === "SCHEDULED" && startsAt && startsAt.getTime() <= Date.now())
    status = "ACTIVE";

  const errors: string[] = [];
  const goingLive = status === "ACTIVE" || status === "SCHEDULED";
  if (goingLive && !modules.length && !rules.length)
    errors.push("Add a module under What to offer");
  if (goingLive && !placements.length)
    errors.push("Pick at least one placement");
  if (status === "SCHEDULED" && !startsAt)
    errors.push("Set when the strategy goes live");
  if (startsAt && endsAt && endsAt <= startsAt)
    errors.push("Turns off must be after goes live");
  if (goingLive && endsAt && endsAt.getTime() <= Date.now())
    errors.push("Turns off is in the past");
  const discountValue = Math.max(0, Number(f.discountValue) || 0);
  if (f.discountType === "PERCENTAGE" && discountValue > 100)
    errors.push("Discount can't be more than 100%");
  if (errors.length) return { ok: false, message: errors[0], errors };

  // Content blocks: links to this shop's saved blocks, in order.
  const wantedBlocks = [
    ...new Set((Array.isArray(f.content) ? f.content : []).map(String)),
  ].slice(0, MAX_CONTENT_BLOCKS);
  const ownBlocks = new Set(
    (
      await db.savedBlock.findMany({
        where: { shop, id: { in: wantedBlocks } },
        select: { id: true },
      })
    ).map((b) => b.id),
  );
  const contentRefs = wantedBlocks
    .filter((id) => ownBlocks.has(id))
    .map((ref) => ({ ref }));

  const first = modules[0];
  await db.offer.updateMany({
    where: { id: params.id, shop },
    data: {
      title: str(f.title, 120) || "Untitled Strategy",
      status,
      active: status === "ACTIVE",
      buildMode: "ADVANCED",
      market: markets.length ? [...new Set(markets)].join(",") : "ALL",
      placements: JSON.stringify(placements),
      conditions: JSON.stringify(conditions),
      modules: JSON.stringify([...modules, ...rules]),
      content: JSON.stringify(contentRefs),
      display: JSON.stringify(parseDisplay(JSON.stringify(f.display ?? {}))),
      // First module mirrors into the old single-product fields.
      productId: first?.productId ?? "",
      variantId: first?.variantId ?? "",
      productTitle: first?.title ?? "",
      productImage: first?.image ?? null,
      triggerType: "ALL",
      headline: str(f.headline, 200),
      description: str(f.description, 400),
      buttonText: str(f.buttonText, 40) || "Add to order",
      discountType: DISCOUNT_TYPES.includes(f.discountType)
        ? f.discountType
        : "PERCENTAGE",
      discountValue,
      discountCode: str(f.discountCode, 40).toUpperCase(),
      stackWithSale: !!f.stackWithSale,
      combineProduct: !!f.combineProduct,
      combineOrder: !!f.combineOrder,
      combineShipping: f.combineShipping !== false,
      buyQty: Math.max(1, Math.min(10, Math.round(Number(f.buyQty) || 1))),
      getQty: Math.max(1, Math.min(10, Math.round(Number(f.getQty) || 1))),
      getPercent: Math.max(0, Math.min(100, Number(f.getPercent) || 0)),
      maxQuantity:
        f.maxQuantity == null || !(Number(f.maxQuantity) > 0)
          ? null
          : Math.min(99, Math.round(Number(f.maxQuantity))),
      quantityAdded: Math.max(
        1,
        Math.min(10, Math.round(Number(f.quantityAdded) || 1)),
      ),
      quantityRule: (QUANTITY_RULES as readonly string[]).includes(
        f.quantityRule,
      )
        ? f.quantityRule
        : "ANY",
      offerBehavior: ["RESHOW", "FALLBACK", "NONE"].includes(f.offerBehavior)
        ? f.offerBehavior
        : "RESHOW",
      fallbackOfferId:
        f.offerBehavior === "FALLBACK" ? str(f.fallbackOfferId, 40) : "",
      startsAt,
      endsAt,
      scheduleTz: tz,
      countdownMinutes:
        f.countdownMinutes == null || !(Number(f.countdownMinutes) > 0)
          ? null
          : Math.min(120, Math.round(Number(f.countdownMinutes))),
      productSelection: f.productSelection === "GRID" ? "GRID" : "FIRST",
      freeShippingPick: f.freeShippingPick === "SELECTED" ? "SELECTED" : "ANY",
      splitOption: str(f.splitOption, 40),
    },
  });
  // The header's Publish / Unpublish button says what happened.
  if (fd.get("publish"))
    return {
      ok: true,
      message:
        status === "ACTIVE"
          ? "Strategy published"
          : status === "SCHEDULED"
            ? "Strategy scheduled to go live"
            : "Strategy unpublished",
    };
  return {
    ok: true,
    message:
      status === "SCHEDULED"
        ? "Saved. The strategy is scheduled."
        : "Strategy saved",
  };
};

/* ---------------------------------------------------------------- styles */

/* ------------------------------------------------------------ components */

const region = (code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};
/**
 * Chosen countries as chips: a whole Shopify Market by its name and currency, other countries one by one.
 * `code` is the country to show a flag for: set when the chip stands for exactly one country.
 */
function marketChips(
  chosen: string[],
  markets: Array<{
    name: string;
    currency: string | null;
    countries: string[];
  }>,
) {
  const left = new Set(chosen);
  const chips: Array<{ key: string; label: string; code: string | null }> = [];
  for (const m of markets) {
    if (m.countries.every((c) => left.has(c))) {
      chips.push({
        key: `m:${m.name}`,
        label: `${m.name}${m.currency ? ` · ${m.currency}` : ""}`,
        code: m.countries.length === 1 ? m.countries[0] : null,
      });
      m.countries.forEach((c) => left.delete(c));
    }
  }
  return [
    ...chips,
    ...[...left].map((c) => ({ key: `c:${c}`, label: region(c), code: c })),
  ];
}

function Card({
  heading,
  description,
  aside,
  tip,
  tipId,
  children,
}: {
  heading: React.ReactNode;
  description?: React.ReactNode;
  aside?: React.ReactNode;
  /** ⓘ right after the heading, with this tooltip (like SectionCard). */
  tip?: string;
  tipId?: string;
  children?: React.ReactNode;
}) {
  return (
    <s-section>
      <s-stack gap="base">
        <s-stack
          direction="inline"
          justifyContent="space-between"
          alignItems="start"
          gap="base"
        >
          <s-stack gap="small-300">
            <s-stack direction="inline" gap="small-200" alignItems="center">
              <s-heading>{heading}</s-heading>
              {tip && tipId ? (
                <>
                  <s-tooltip id={tipId}>{tip}</s-tooltip>
                  <s-icon type="info" tone="neutral" interestFor={tipId} />
                </>
              ) : null}
            </s-stack>
            {description ? (
              <s-text color="subdued">{description}</s-text>
            ) : null}
          </s-stack>
          {aside}
        </s-stack>
        {children}
      </s-stack>
    </s-section>
  );
}

/** A block like the reference: icon + heading (and an optional ⓘ tip) above a card. */
/* Collection / Keyword Search dialogs (like the reference) */

/** What the Collection / Keyword Search dialog edits: the source, plus the strategy's message and quantity. */
type SourceDraft = {
  rule: "LIVE_COLLECTION" | "LIVE_SEARCH";
  collectionId: string;
  collectionTitle: string;
  search: ProductSearch;
  headline: string;
  description: string;
  buttonText: string;
  quantityAdded: number;
  canChange: boolean;
  quantityRule: QuantityRule;
};
type SourcePreviewData = {
  count: number;
  more: boolean;
  products: SourcePreviewProduct[];
  error?: boolean;
};
/** Upsell Products from Cart → Offer more of (like the reference). */
const CART_PICK_LABEL: Record<CartPick, string> = {
  FIRST: "First product in the cart",
  LAST: "Last product added",
  MOST_EXPENSIVE: "Most expensive product",
  LEAST_EXPENSIVE: "Least expensive product",
  PICKED: "Products you pick, if they're in the cart",
};
const CART_PICK_HINT: Record<CartPick, string> = {
  FIRST: "Usually the item they wanted most.",
  LAST: "What they were looking at last.",
  MOST_EXPENSIVE: "Shoppers who buy premium often add more.",
  LEAST_EXPENSIVE: "A small price that's easy to say yes to.",
  PICKED: "Only offered when one is already in the cart.",
};
/** The strategy's texts a source dialog edits. */
type MessageDraft = { headline: string; description: string; buttonText: string };
/** The strategy's quantity settings a source dialog edits. */
type QuantityDraft = {
  quantityAdded: number;
  canChange: boolean;
  quantityRule: QuantityRule;
};

const QUANTITY_RULE_LABEL: Record<QuantityRule, string> = {
  ANY: "Any quantity",
  MIN: "At least this many",
  EXACT: "Exactly this many",
  MAX: "At most this many",
};
const SOURCE_CSS = `
.ks-head{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:center}
.ks-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.ks-pills{display:flex;gap:6px;flex-wrap:wrap}
.ks-pill{all:unset;box-sizing:border-box;cursor:pointer;padding:4px 10px;border-radius:8px;background:#f1f1f1;font-size:12px;line-height:18px;font-weight:550;color:#303030}
.ks-pill:hover{background:#ebebeb}
.ks-pill[aria-pressed="true"]{background:#e3e3e3;box-shadow:inset 0 0 0 1px #c9c9c9}
.ks-pill:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.ks-rule{border:1px solid #e3e3e3;border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:8px}
.ks-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:8px;align-items:center}
.ks-price{display:flex;align-items:center;gap:8px}
.ks-price>s-number-field{flex:1}
.ks-box{border-radius:10px;background:#f7f7f7;padding:12px}
.ks-prod{display:grid;grid-template-columns:32px minmax(0,1fr) auto;gap:10px;align-items:center;font-size:13px;line-height:18px;color:#303030}
.ks-prod img,.ks-ph{width:32px;height:32px;border-radius:6px;object-fit:cover;background:#fff;border:1px solid #e3e3e3;box-sizing:border-box}
.ks-prod>span:nth-child(2){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ks-kw{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center}
.ks-narrow{display:grid;grid-template-columns:170px minmax(0,1fr) auto;gap:8px;align-items:center}
.rv-box{border-radius:12px;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.rv-box.warn{background:#fff1c2}
.rv-box.ok{background:#e3f8ea}
.rv-box.unknown{background:#f1f1f1}
.rv-title{display:flex;align-items:center;gap:6px;font-weight:650;color:#303030}
`;

/** Pressed / not pressed pill buttons ("Build with rules / Write query", "All rules / Any rule"). */
function Pills<K extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: K;
  options: { key: K; label: string }[];
  onChange: (k: K) => void;
}) {
  return (
    <div className="ks-pills" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          className="ks-pill"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Icon tile, title with ⓘ tip, and a line of text (the dialogs' top). */
function SourceHeader({
  id,
  icon,
  title,
  text,
  tip,
  auto = false,
}: {
  id: string;
  icon: SourceIcon;
  title: string;
  text: string;
  /** ⓘ tooltip next to the title (none = no ⓘ). */
  tip?: string;
  /** Picked for each order: the ✦ badge on the tile. */
  auto?: boolean;
}) {
  return (
    <div className="ks-head">
      <SourceTile icon={icon} auto={auto} />
      <s-stack gap="none">
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-text type="strong">{title}</s-text>
          {tip ? (
            <>
              <s-tooltip id={`${id}-tip`}>{tip}</s-tooltip>
              <s-icon type="info" tone="neutral" interestFor={`${id}-tip`} />
            </>
          ) : null}
        </s-stack>
        <s-text color="subdued">{text}</s-text>
      </s-stack>
    </div>
  );
}

/** Which active products the source offers right now. */
function SourcePreview({
  empty,
  loading,
  data,
  money,
  noun = "product",
}: {
  /** Shown instead, e.g. "Add a rule to see which products match." */
  empty: string | null;
  loading: boolean;
  data: SourcePreviewData | null;
  money: (n: number) => string;
  /** What the rows are ("variant" for SKU Matches). */
  noun?: "product" | "variant";
}) {
  let body;
  if (empty) body = <s-text color="subdued">{empty}</s-text>;
  else if (loading || !data)
    body = (
      <s-stack direction="inline" gap="small" alignItems="center">
        <s-spinner accessibilityLabel="Finding products" />
        <s-text color="subdued">Finding matching products…</s-text>
      </s-stack>
    );
  else if (data.error)
    body = (
      <s-text color="subdued">
        Couldn&apos;t check the products right now.
      </s-text>
    );
  else if (!data.count)
    body = <s-text color="subdued">No {noun}s match yet.</s-text>;
  else
    body = (
      <s-stack gap="small">
        <s-text type="strong">
          {data.more
            ? `${data.count}+ ${noun}s match`
            : `${plural(data.count, noun)} ${data.count === 1 ? "matches" : "match"}`}
        </s-text>
        {data.products.map((p) => (
          <div key={p.id} className="ks-prod">
            {p.image ? <img src={p.image} alt="" /> : <span className="ks-ph" />}
            <span title={p.title}>{p.title}</span>
            <s-text color="subdued">
              {p.sku ?? (p.price ? money(p.price) : "")}
            </s-text>
          </div>
        ))}
        {data.count > data.products.length ? (
          <s-text color="subdued">
            …and{" "}
            {data.more ? "more" : `${data.count - data.products.length} more`}
          </s-text>
        ) : null}
      </s-stack>
    );
  return (
    <div className="ks-box" aria-live="polite">
      {body}
    </div>
  );
}

/** One Keyword Search rule: field, condition, remove; then its values. */
function SearchRuleCard({
  r,
  onChange,
  onRemove,
  tags,
  types,
  currency,
}: {
  r: SearchRule;
  onChange: (r: SearchRule) => void;
  onRemove: () => void;
  tags: string[];
  types: string[];
  currency: string;
}) {
  const [text, setText] = useState("");
  const list = r.field === "TAG" ? tags : r.field === "TYPE" ? types : null;
  const has = (v: string) =>
    r.values.some((x) => x.toLowerCase() === v.trim().toLowerCase());
  const add = (v: string) => {
    const t = searchValue(v);
    setText("");
    if (!t || has(t) || r.values.length >= 20) return;
    onChange({ ...r, values: [...r.values, t] });
  };
  const q = text.trim().toLowerCase();
  // The store's tags / types that match what's typed (not picked yet).
  const suggestions =
    list && q
      ? list.filter((t) => !has(t) && t.toLowerCase().includes(q)).slice(0, 8)
      : [];
  const amount = (v: string) =>
    v.trim() === "" ? undefined : Math.max(0, Number(v) || 0);
  const placeholder =
    r.field === "TAG"
      ? "Search tags"
      : r.field === "TYPE"
        ? "Search product types"
        : r.field === "TITLE"
          ? "Add a word in the product name"
          : "Add a keyword";
  return (
    <div className="ks-rule">
      <div className="ks-row">
        <s-select
          label="Field"
          labelAccessibilityVisibility="exclusive"
          value={r.field}
          onChange={(e) => {
            const field = e.currentTarget.value as SearchField;
            onChange({ field, op: SEARCH_OPS_FOR[field][0].op, values: [] });
          }}
        >
          {SEARCH_FIELDS.map((k) => (
            <s-option key={k} value={k}>
              {SEARCH_FIELD_LABEL[k]}
            </s-option>
          ))}
        </s-select>
        <s-select
          label="Condition"
          labelAccessibilityVisibility="exclusive"
          value={r.op}
          onChange={(e) =>
            onChange({ ...r, op: e.currentTarget.value as SearchOp })
          }
        >
          {SEARCH_OPS_FOR[r.field].map((o) => (
            <s-option key={o.op} value={o.op}>
              {o.label}
            </s-option>
          ))}
        </s-select>
        <s-button
          variant="tertiary"
          icon="delete"
          accessibilityLabel="Remove rule"
          onClick={onRemove}
        />
      </div>
      {r.field === "PRICE" ? (
        <div className="ks-price">
          {r.op !== "LT" ? (
            <s-number-field
              label={r.op === "BETWEEN" ? "From" : "Price"}
              labelAccessibilityVisibility="exclusive"
              prefix={`${currency} `}
              min={0}
              step={0.01}
              value={r.min == null ? "" : String(r.min)}
              onChange={(e) =>
                onChange({ ...r, min: amount(e.currentTarget.value) })
              }
            />
          ) : null}
          {r.op === "BETWEEN" ? <s-text>and</s-text> : null}
          {r.op !== "GT" ? (
            <s-number-field
              label={r.op === "BETWEEN" ? "To" : "Price"}
              labelAccessibilityVisibility="exclusive"
              prefix={`${currency} `}
              min={0}
              step={0.01}
              value={r.max == null ? "" : String(r.max)}
              onChange={(e) =>
                onChange({ ...r, max: amount(e.currentTarget.value) })
              }
            />
          ) : null}
        </div>
      ) : (
        <>
          <s-search-field
            label={placeholder}
            labelAccessibilityVisibility="exclusive"
            placeholder={placeholder}
            value={text}
            onInput={(e) => setText(e.currentTarget.value)}
            {...{
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add(text);
                }
              },
            }}
          />
          {q ? (
            <s-stack direction="inline" gap="small-200">
              {suggestions.map((t) => (
                <s-clickable-chip
                  key={t}
                  accessibilityLabel={`Add ${t}`}
                  onClick={() => add(t)}
                >
                  + {t}
                </s-clickable-chip>
              ))}
              {!has(text) &&
              !suggestions.some((t) => t.toLowerCase() === q) ? (
                <s-clickable-chip
                  accessibilityLabel={`Add ${text.trim()}`}
                  onClick={() => add(text)}
                >
                  Add &quot;{text.trim()}&quot;
                </s-clickable-chip>
              ) : null}
            </s-stack>
          ) : null}
          {r.values.length ? (
            <s-stack direction="inline" gap="small-200">
              {r.values.map((v) => (
                <s-clickable-chip
                  key={v}
                  removable
                  accessibilityLabel={`Remove ${v}`}
                  onRemove={() =>
                    onChange({ ...r, values: r.values.filter((x) => x !== v) })
                  }
                >
                  {v}
                </s-clickable-chip>
              ))}
            </s-stack>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Message: the strategy's headline, sub-headline and button text (edited in a popover). */
function SourceMessageRow({
  id,
  draft,
  set,
  saved,
}: {
  id: string;
  draft: MessageDraft;
  set: (p: Partial<MessageDraft>) => void;
  saved: MessageDraft;
}) {
  const pop = `${id}-message`;
  // Add variable goes into the field used last (the headline at first).
  const [field, setField] = useState<keyof MessageDraft>("headline");
  const max: Record<keyof MessageDraft, number> = {
    headline: 200,
    description: 400,
    buttonText: 25,
  };
  const insert = (v: MessageVariable) => {
    const now = draft[field];
    const next = `${now}${now && !now.endsWith(" ") ? " " : ""}{${v}}`;
    if (next.length <= max[field]) set({ [field]: next });
  };
  const same =
    draft.headline === saved.headline &&
    draft.description === saved.description &&
    draft.buttonText === saved.buttonText;
  return (
    <>
      <s-grid
        gridTemplateColumns="minmax(0, 1fr) auto"
        gap="small"
        alignItems="center"
      >
        <s-stack gap="none">
          <s-text type="strong">Message</s-text>
          <s-text color="subdued">
            {!draft.headline.trim()
              ? "No headline yet"
              : same
                ? "Uses the strategy's message"
                : draft.headline}
          </s-text>
        </s-stack>
        <s-button commandFor={pop}>{same ? "Customize" : "Edit"}</s-button>
      </s-grid>
      <s-popover id={pop} minInlineSize="320px">
        <s-box padding="base">
          <s-stack gap="base">
            <s-text-field
              label="Headline"
              maxLength={200}
              suffix={`${draft.headline.length}/200`}
              value={draft.headline}
              onFocus={() => setField("headline")}
              onInput={(e) => set({ headline: e.currentTarget.value })}
            />
            <s-text-field
              label="Sub-headline (optional)"
              maxLength={400}
              suffix={`${draft.description.length}/400`}
              value={draft.description}
              onFocus={() => setField("description")}
              onInput={(e) => set({ description: e.currentTarget.value })}
            />
            <s-text-field
              label="Button text"
              placeholder="Add to order"
              maxLength={25}
              suffix={`${draft.buttonText.length}/25`}
              value={draft.buttonText}
              onFocus={() => setField("buttonText")}
              onInput={(e) => set({ buttonText: e.currentTarget.value })}
            />
            <s-stack direction="inline">
              <s-button icon="chevron-down" commandFor={`${id}-vars`}>
                Add variable
              </s-button>
              <s-menu id={`${id}-vars`} accessibilityLabel="Add variable">
                {MESSAGE_VARIABLES.map((v) => (
                  <s-button key={v.key} onClick={() => insert(v.key)}>
                    {v.label}
                  </s-button>
                ))}
              </s-menu>
            </s-stack>
            <s-stack direction="inline" gap="small" justifyContent="end">
              <s-button onClick={() => set(saved)}>Use strategy text</s-button>
              <s-button variant="primary" commandFor={pop} command="--hide">
                Done
              </s-button>
            </s-stack>
          </s-stack>
        </s-box>
      </s-popover>
    </>
  );
}

/** "Show up to N products" (1-10), edited in a popover (SKU sources). */
function ShowUpToRow({
  id,
  value,
  onChange,
}: {
  id: string;
  value: number;
  onChange: (n: number) => void;
}) {
  const pop = `${id}-limit`;
  return (
    <>
      <s-grid
        gridTemplateColumns="minmax(0, 1fr) auto"
        gap="small"
        alignItems="center"
      >
        <s-stack gap="none">
          <s-text color="subdued">Show up to</s-text>
          <s-text>{plural(value, "product")}</s-text>
        </s-stack>
        <s-button commandFor={pop}>Edit</s-button>
      </s-grid>
      <s-popover id={pop} minInlineSize="240px">
        <s-box padding="base">
          <s-stack gap="small">
            <s-number-field
              label="Show up to"
              suffix="products"
              min={1}
              max={10}
              step={1}
              value={String(value)}
              onChange={(e) =>
                onChange(
                  Math.max(
                    1,
                    Math.min(10, Math.round(Number(e.currentTarget.value) || 10)),
                  ),
                )
              }
            />
            <s-text color="subdued">1 to 10</s-text>
            <s-stack direction="inline" justifyContent="end">
              <s-button variant="primary" commandFor={pop} command="--hide">
                Done
              </s-button>
            </s-stack>
          </s-stack>
        </s-box>
      </s-popover>
    </>
  );
}

/** Quantity: quantity added, shoppers can change it, and the behaviour (edited in a popover). */
function SourceQuantityRow({
  id,
  draft,
  set,
}: {
  id: string;
  draft: QuantityDraft;
  set: (p: Partial<QuantityDraft>) => void;
}) {
  const pop = `${id}-quantity`;
  const words =
    draft.quantityRule === "EXACT"
      ? "exactly this many"
      : [
          draft.canChange ? "shoppers can change it" : "fixed",
          draft.canChange && draft.quantityRule === "MIN"
            ? "at least this many"
            : "",
          draft.canChange && draft.quantityRule === "MAX"
            ? "at most this many"
            : "",
        ]
          .filter(Boolean)
          .join(" · ");
  return (
    <>
      <s-grid
        gridTemplateColumns="minmax(0, 1fr) auto"
        gap="small"
        alignItems="center"
      >
        <s-stack gap="none">
          <s-text type="strong">Quantity</s-text>
          <s-text color="subdued">{`${draft.quantityAdded} · ${words}`}</s-text>
        </s-stack>
        <s-button commandFor={pop}>Edit</s-button>
      </s-grid>
      <s-popover id={pop} minInlineSize="260px">
        <s-box padding="base">
          <s-stack gap="base">
            <s-number-field
              label="Quantity added"
              min={1}
              max={10}
              step={1}
              value={String(draft.quantityAdded)}
              onChange={(e) =>
                set({
                  quantityAdded: Math.max(
                    1,
                    Math.min(
                      10,
                      Math.round(Number(e.currentTarget.value) || 1),
                    ),
                  ),
                })
              }
            />
            <s-switch
              label="Shoppers can change it"
              checked={draft.canChange}
              onChange={(e) => set({ canChange: e.currentTarget.checked })}
            />
            <s-select
              label="Quantity behaviour"
              value={draft.quantityRule}
              onChange={(e) =>
                set({ quantityRule: e.currentTarget.value as QuantityRule })
              }
            >
              {QUANTITY_RULES.map((q) => (
                <s-option key={q} value={q}>
                  {QUANTITY_RULE_LABEL[q]}
                </s-option>
              ))}
            </s-select>
            <s-stack direction="inline" justifyContent="end">
              <s-button variant="primary" commandFor={pop} command="--hide">
                Done
              </s-button>
            </s-stack>
          </s-stack>
        </s-box>
      </s-popover>
    </>
  );
}

/** Sparkles (the reference's "Automatic" icon; s-icon has no such glyph). */
function SparkleIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      style={{ flex: "none" }}
    >
      <path
        d="M12.5 6.25c.38 2.47 1.78 3.87 4.25 4.25-2.47.38-3.87 1.78-4.25 4.25-.38-2.47-1.78-3.87-4.25-4.25 2.47-.38 3.87-1.78 4.25-4.25Z"
        stroke="#303030"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M5.75 3c.19 1.08.67 1.56 1.75 1.75-1.08.19-1.56.67-1.75 1.75C5.56 5.42 5.08 4.94 4 4.75 5.08 4.56 5.56 4.08 5.75 3Z"
        fill="#303030"
      />
      <circle cx="3.75" cy="8.75" r="1" fill="#303030" />
    </svg>
  );
}

/** Icon tile for sources (like the reference); automatic sources get a ✦ badge. Inline styles: also used inside modals. */
function SourceTile({
  icon,
  auto = false,
  size = 36,
}: {
  icon: SourceIcon;
  auto?: boolean;
  size?: number;
}) {
  return (
    <span
      aria-hidden="true"
      style={{
        position: "relative",
        display: "grid",
        placeItems: "center",
        width: size,
        height: size,
        border: "1px solid #e3e3e3",
        borderRadius: 10,
        background: "#fff",
        boxSizing: "border-box",
      }}
    >
      <s-icon type={icon} />
      {auto ? (
        <span
          style={{
            position: "absolute",
            right: -4,
            bottom: -4,
            width: 15,
            height: 15,
            borderRadius: "50%",
            background: "#ede7fb",
            color: "#5c3cc4",
            fontSize: 9,
            lineHeight: "15px",
            textAlign: "center",
          }}
        >
          ✦
        </span>
      ) : null}
    </span>
  );
}

function SectionCard({
  icon,
  heading,
  description,
  tip,
  tipId,
  badge,
  inset = false,
  children,
}: {
  icon: "globe" | "person-segment" | "product" | "discount";
  heading: string;
  description: string;
  tip?: string;
  tipId?: string;
  /** Shown right after the heading (e.g. the discount, in green). */
  badge?: React.ReactNode;
  /** Heading and line moved in to line up with the card's content. */
  inset?: boolean;
  children: React.ReactNode;
}) {
  return (
    <s-stack gap="small">
      <div style={inset ? { paddingInlineStart: 16 } : undefined}>
        <s-stack gap="small-400">
          <s-stack direction="inline" gap="small-200" alignItems="center">
            <s-icon type={icon} />
            <s-heading>{heading}</s-heading>
            {badge}
            {tip && tipId ? (
              <>
                <s-tooltip id={tipId}>{tip}</s-tooltip>
                <s-icon type="info" tone="neutral" interestFor={tipId} />
              </>
            ) : null}
          </s-stack>
          <s-text color="subdued">{description}</s-text>
        </s-stack>
      </div>
      <s-section>{children}</s-section>
    </s-stack>
  );
}

/** Reach: share of recent orders the strategy would match, as a small ring with a dash in its centre. */
function ReachRing({ pct }: { pct: number | null }) {
  // Like the reference: a light grey ring around a white centre with a dash in it;
  // the matched share fills the ring as a grey arc (the number is in the text beside it).
  const r = 19.5;
  const c = 2 * Math.PI * r;
  return (
    <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="17" fill="#ffffff" />
      <circle cx="24" cy="24" r={r} fill="none" stroke="#e3e3e3" strokeWidth="6" />
      {pct ? (
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          stroke="#8a8a8a"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${(c * pct) / 100} ${c}`}
          transform="rotate(-90 24 24)"
        />
      ) : null}
      <text
        x="24"
        y="24"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize="15"
        fontWeight="400"
        fill="#616161"
      >
        —
      </text>
    </svg>
  );
}

/** "Nov 16" for the Reach window. */
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric" });

/** "00:00" … "23:30" every 30 minutes. */
const TIMES = Array.from(
  { length: 48 },
  (_, i) =>
    `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
);
/** "13:30" → "1:30 PM". */
const time12 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

type PickedProduct = {
  id: string;
  title: string;
  /** The product's options, e.g. Color (Group of Products → Separate offers). */
  options?: Array<{ name?: string }>;
  images?: Array<{ originalSrc?: string; url?: string }>;
  variants?: Array<{ id?: string; price?: string }>;
};

type PreviewTab = "pp" | "ty" | "co";

/** Preview tabs for the strategy's placements, in this order. */
const PREVIEW_TABS: {
  key: PreviewTab;
  label: string;
  caption: string;
  placements: Placement[];
}[] = [
  {
    key: "pp",
    label: "One-Click Upsell",
    caption: "one-click post-purchase",
    placements: ["POST_PURCHASE"],
  },
  {
    key: "ty",
    label: "Thank You Page + Order Status Page",
    caption: "thank you and order status pages",
    placements: ["THANK_YOU", "ORDER_STATUS", "TRACKING"],
  },
  {
    key: "co",
    label: "Checkout Upsell",
    caption: "checkout order summary",
    placements: ["CHECKOUT", "CHECKBOX", "FREE_SHIPPING"],
  },
];

/** Preview card (like the reference): the offer scrolls on its own so the sticky column fits the window. */
const PREVIEW_CSS = `
.pv-body{max-height:min(560px,calc(100vh - 300px));overflow-x:hidden;overflow-y:auto;scrollbar-width:thin}
.pv-title{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pv-row{display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:10px;align-items:center}
.pv-row.pv-stacked{grid-template-columns:40px minmax(0,1fr)}
.pv-row.pv-stacked .pv-act{grid-column:1/-1}
.pv-info{min-width:0;font-size:13px;line-height:18px;color:#303030}
.pv-was,.pv-now,.pv-note{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pv-was{font-size:12px;line-height:16px;color:#8a8a8a;text-decoration:line-through}
.pv-now{font-weight:600}
.pv-note{font-size:12px;line-height:16px;color:#8a8a8a;white-space:normal}
.pv-block{border:1px solid #e3e3e3;border-radius:12px;padding:12px;background:#fff;display:flex;flex-direction:column;gap:10px;min-width:0}
.pv-scroll{display:flex;gap:10px;overflow-x:auto;overflow-y:hidden;padding-bottom:6px;scroll-snap-type:x proximity}
.pv-card{flex:none;width:150px;box-sizing:border-box;scroll-snap-align:start;display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid #e3e3e3;border-radius:10px;background:#fff;font-size:12px;line-height:16px;color:#303030}
.pv-img{position:relative;aspect-ratio:1;border-radius:8px;background:#f7f7f7;overflow:hidden;display:grid;place-items:center}
.pv-img img{width:100%;height:100%;object-fit:contain}
.pv-off{position:absolute;top:6px;left:6px;padding:1px 6px;border-radius:6px;background:#fee9e8;color:#8e1f0b;font-size:11px;line-height:16px;font-weight:600}
.pv-name{font-weight:650;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:32px}
.pv-price{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap}
.pv-price s{color:#8a8a8a}
.pv-price .now{font-weight:600}
.pv-price .now.off{color:#c70a24}
.pv-qty{display:flex;align-items:center;justify-content:space-between;gap:6px;border:1px solid #c9c9c9;border-radius:8px;padding:4px 8px}
.pv-qty small{display:block;font-size:10px;line-height:12px;color:#616161}
.pv-step{display:flex;gap:10px;color:#616161;font-size:14px}
.pv-btn{margin-top:auto;display:block;text-align:center;padding:8px;border-radius:8px;background:#1773b0;color:#fff;font-weight:600}
/* One-click upsell page */
.pp{max-width:300px;margin:0 auto;display:flex;flex-direction:column;gap:12px;font-size:13px;line-height:18px;color:#303030}
.pp-head{display:flex;flex-direction:column;gap:6px;text-align:center}
.pp-h{margin:0;font-size:20px;line-height:26px;font-weight:700;color:#1a1a1a}
.pp-sub{margin:0;font-size:12px;line-height:16px}
.pp-timer{padding:6px 10px;border:1px solid #f5c98a;border-radius:4px;background:#fff4e2;text-align:center;font-size:12px;line-height:16px;color:#4a4a4a}
.pp-timer b{color:#1a1a1a;font-weight:700}
.pp-item{display:flex;flex-direction:column;gap:6px;padding-bottom:16px}
.pp-img{height:180px;margin-bottom:8px;display:grid;place-items:center;overflow:hidden}
.pp-img img{max-width:100%;max-height:100%;object-fit:contain}
.pp-img.pp-empty{background:#f1f1f1;border-radius:8px}
.pp-name{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pp-stars{display:flex;align-items:center;gap:4px;color:#f5a623;font-size:12px;line-height:14px;letter-spacing:1px}
.pp-stars small{color:#616161;font-size:9px;letter-spacing:0}
.pp-price{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;font-size:14px;line-height:20px}
.pp-price b{font-weight:700}
.pp-save{color:#0c7a43;font-weight:600}
.pp-note{font-size:12px;line-height:16px;color:#616161}
.pp-selects{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.pp-selects.one{grid-template-columns:minmax(0,1fr)}
.pp-select{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;padding:4px 8px;border:1px solid #c9c9c9;border-radius:4px;background:#fff;font-size:12px;line-height:16px}
.pp-select>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pp-select small{display:block;font-size:9px;line-height:12px;color:#616161}
.pp-buy{display:block;padding:10px 8px;border-radius:4px;background:#005bd3;color:#fff;text-align:center;font-size:12px;line-height:16px;font-weight:600}
.pp-no{text-align:center;color:#005bd3;font-size:12px}
.pp-foot{display:flex;gap:12px;padding-top:10px;border-top:1px solid #e3e3e3;font-size:11px;line-height:14px;color:#005bd3}
`;

/** Line-drawn backpack: the One-click preview's placeholder product picture. */
function BagSketch() {
  return (
    <svg
      viewBox="0 0 120 120"
      width="130"
      height="130"
      fill="none"
      stroke="#1a1a1a"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M50 24c0-7 20-7 20 0" />
      <path d="M28 42c0-13 15-19 32-19s32 6 32 19c0 4-3 6-6 6H34c-3 0-6-2-6-6z" />
      <path d="M32 48v48c0 4 3 7 7 7h42c4 0 7-3 7-7V48" />
      <path d="M40 66h40v20c0 2-1 3-3 3H43c-2 0-3-1-3-3z" />
      <path d="M40 72h40" />
      <path d="M52 48l-3 24M68 48l3 24" />
      <circle cx="49" cy="76" r="2" />
      <circle cx="71" cy="76" r="2" />
    </svg>
  );
}

function Preview({
  f,
  blocks: contentBlocks,
  currency,
  tab,
  setTab,
  onCustomize,
  samples,
  variantTitles,
}: {
  f: StrategyForm;
  /** The strategy's content blocks that shoppers see (Active ones, in order). */
  blocks: ContentBlock[];
  currency: string;
  tab: PreviewTab;
  setTab: (t: PreviewTab) => void;
  onCustomize: () => void;
  /** Shown (for reference only) while the strategy has no products or sources yet. */
  samples: OfferModule[];
  /** Variant names ("Small") by variant id, for the One-click Options box. */
  variantTitles: Record<string, string>;
}) {
  const money = (n: number) => formatMoney(n, currency);
  const tabs = PREVIEW_TABS.filter((t) =>
    t.placements.some((p) => f.placements.includes(p)),
  );
  const current = tabs.find((t) => t.key === tab) ?? tabs[0] ?? PREVIEW_TABS[0];
  const placement =
    current.placements.find((p) => f.placements.includes(p)) ??
    current.placements[0];
  // One-click timer banner: counts down live from the Countdown Timer, then starts over.
  const timerTotal =
    current.key === "pp" && f.countdownMinutes ? f.countdownMinutes * 60 : 0;
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    if (!timerTotal) return;
    const t = setInterval(() => setTicks((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [timerTotal]);
  const timerLeft = timerTotal ? timerTotal - (ticks % timerTotal) : 0;
  // Nothing added yet: sample products, so the offer can be seen; yours replace them.
  const sample = !f.modules.length && !f.rules.length;
  // Products first, then the modules that pick products per order (a stand-in
  // row, as their products depend on the order).
  const all = [
    ...(sample ? samples : f.modules).map((m) => ({
      ...m,
      final: discountedPrice(m.price, f),
      note: "",
    })),
    ...f.rules
      .filter((r) => !kindWarning(r.rule, [placement]))
      .map((r) => ({
        productId: `rule-${r.rule}`,
        variantId: "",
        title: RULE_LABEL[r.rule],
        image: null,
        price: 0,
        final: 0,
        note: "Price shown to the customer",
      })),
  ];
  const pct = f.discountType === "PERCENTAGE" ? f.discountValue : 0;
  // {variables} in the texts, with sample values (customers see their own).
  const fv = (t: string) =>
    fillVariables(t, {
      product_name: all[0]?.title,
      product_price: all[0]?.price ? money(all[0].final || all[0].price) : "",
      discount: pct > 0 ? `${Math.round(pct)}%` : "",
      first_name: "Alex",
    });
  const buttonText = fv(f.buttonText) || "Add to order";

  /**
   * One product in a list: picture, name, price and the button. Short buttons
   * ("Add") sit on the right; a long button text goes full width below.
   */
  const row = (m: (typeof all)[number], add = "Add") => {
    const stacked = add.length > 8;
    return (
      <div
        key={m.productId}
        className={`pv-row${stacked ? " pv-stacked" : ""}`}
      >
        {m.image ? (
          <s-thumbnail src={m.image} alt="" size="small" />
        ) : (
          <s-box
            inlineSize="40px"
            blockSize="40px"
            border="base"
            borderRadius="base"
            background="subdued"
          />
        )}
        <div className="pv-info">
          <span className="pv-title" title={m.title}>
            {m.title}
          </span>
          {m.note ? (
            <span className="pv-note">{m.note}</span>
          ) : m.price > 0 ? (
            <>
              {m.final < m.price ? (
                <span className="pv-was">{money(m.price)}</span>
              ) : null}
              <span className="pv-now">{money(m.final)}</span>
            </>
          ) : null}
        </div>
        <div className="pv-act">
          <s-button variant="primary">{add}</s-button>
        </div>
      </div>
    );
  };

  const empty = (
    <s-box
      border="base"
      borderStyle="dashed"
      borderRadius="base"
      padding="large"
    >
      <s-paragraph color="subdued">
        <span style={{ display: "block", textAlign: "center" }}>
          {f.modules.length || f.rules.length
            ? "These products don't show on this placement."
            : "Add products or a source to preview the offer."}
        </span>
      </s-paragraph>
    </s-box>
  );

  // Content blocks ("Products and content"), shown above the products as checkout draws them.
  // (The One-click page doesn't show them.)
  const blocks = contentBlocks.length ? (
    <div className="pv-blocks">
      {contentBlocks.map((b, i) => (
        <BlockView key={`${b.type}-${i}`} b={b} currency={currency} demo />
      ))}
    </div>
  ) : null;

  const sampleNote = sample ? (
    <s-text color="subdued">
      Sample products — yours replace them once you add them.
    </s-text>
  ) : null;

  // Just the offer (like the reference), no page around it.
  let screen;
  if (current.key === "co") {
    screen = (
      <s-stack gap="small">
        <s-stack gap="none">
          <s-text type="strong">
            {fv(f.headline) || "Don't miss out on our most loved"}
          </s-text>
          {fv(f.description) ? (
            <s-text color="subdued">{fv(f.description)}</s-text>
          ) : null}
        </s-stack>
        {sampleNote}
        {blocks}
        {all.length ? all.slice(0, 5).map((m) => row(m)) : empty}
      </s-stack>
    );
  } else if (current.key === "ty") {
    // Like the thank-you block: a row of product cards that scrolls sideways.
    const items = all.slice(0, 12);
    screen = (
      <div className="pv-block">
        <s-stack gap="none">
          <s-text type="strong">{fv(f.headline) || "Before you go..."}</s-text>
          <s-text color="subdued">
            {fv(f.description) || "Add more to the order you just placed"}
          </s-text>
        </s-stack>
        {sampleNote}
        {blocks}
        {items.length ? (
          <div className="pv-scroll" role="list" aria-label="Products">
            {items.map((m) => (
              <div key={m.productId} className="pv-card" role="listitem">
                <div className="pv-img">
                  {m.image ? <img src={m.image} alt="" /> : null}
                  {pct > 0 && !m.note ? (
                    <span className="pv-off">-{Math.round(pct)}%</span>
                  ) : null}
                </div>
                <span className="pv-name" title={m.title}>
                  {m.title}
                </span>
                {m.note ? (
                  <span className="pv-note">{m.note}</span>
                ) : m.price > 0 ? (
                  <span className="pv-price">
                    {m.final < m.price ? <s>{money(m.price)}</s> : null}
                    <span className={`now${m.final < m.price ? " off" : ""}`}>
                      {money(m.final)}
                    </span>
                  </span>
                ) : null}
                <span className="pv-qty" aria-hidden="true">
                  <span>
                    <small>Quantity</small>1
                  </span>
                  <span className="pv-step">
                    <span>−</span>
                    <span>+</span>
                  </span>
                </span>
                <span className="pv-btn">{buttonText}</span>
              </div>
            ))}
          </div>
        ) : (
          empty
        )}
      </div>
    );
  } else {
    // One-click post-purchase page, like the reference: the products stacked, each
    // with its own button. Nothing added yet: one placeholder product.
    const items: {
      key: string;
      title: string;
      image: string | null;
      price: number;
      final: number;
      note: string;
      option?: string;
    }[] = sample
      ? [
          {
            key: "placeholder",
            title: "Your Product",
            image: null,
            price: 39.99,
            final: 29.99,
            note: "",
            option: "Small",
          },
        ]
      : all.slice(0, f.productSelection === "GRID" ? 4 : 1).map((m, i) => ({
          key: `${m.productId}-${i}`,
          title: m.title,
          image: m.image,
          price: m.price,
          final: m.final,
          note: m.note,
          option: variantTitles[m.variantId],
        }));
    const buy = fv(f.buttonText) || "Buy";
    const clock = (sec: number) =>
      `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    screen = (
      <div className="pp">
        {fv(f.headline) || fv(f.description) ? (
          <div className="pp-head">
            {fv(f.headline) ? <p className="pp-h">{fv(f.headline)}</p> : null}
            {fv(f.description) ? <p className="pp-sub">{fv(f.description)}</p> : null}
          </div>
        ) : null}
        {timerTotal ? (
          <div className="pp-timer">
            Offer expires in: <b>{clock(timerLeft)}</b>
          </div>
        ) : null}
        {items.length
          ? items.map((m) => {
              const priced = !m.note && m.price > 0;
              const save =
                priced && m.final < m.price
                  ? Math.round((1 - m.final / m.price) * 100)
                  : 0;
              return (
                <div key={m.key} className="pp-item">
                  <div
                    className={`pp-img${sample || m.image ? "" : " pp-empty"}`}
                  >
                    {sample ? (
                      <BagSketch />
                    ) : m.image ? (
                      <img src={m.image} alt="" />
                    ) : null}
                  </div>
                  <span className="pp-name" title={m.title}>
                    {m.title}
                  </span>
                  {/* For looks: the real page has no ratings. */}
                  <span className="pp-stars" aria-hidden="true">
                    ★★★★★<small>(128)</small>
                  </span>
                  {m.note ? (
                    <span className="pp-note">{m.note}</span>
                  ) : priced ? (
                    <span className="pp-price">
                      {save ? <s>{money(m.price)}</s> : null}
                      <b>{money(m.final)}</b>
                      {save ? (
                        <span className="pp-save">Save {save}%</span>
                      ) : null}
                    </span>
                  ) : null}
                  <div
                    className={`pp-selects${m.option ? "" : " one"}`}
                    aria-hidden="true"
                  >
                    {m.option ? (
                      <span className="pp-select">
                        <span>
                          <small>Options</small>
                          {m.option}
                        </span>
                        <s-icon type="chevron-down" size="small" />
                      </span>
                    ) : null}
                    <span className="pp-select">
                      <span>
                        <small>Quantity</small>1
                      </span>
                      <s-icon type="select" size="small" />
                    </span>
                  </div>
                  <span className="pp-buy">
                    {priced ? `${buy} · ${money(m.final)}` : buy}
                  </span>
                </div>
              );
            })
          : empty}
        <span className="pp-no">No thanks</span>
        <div className="pp-foot">
          <span>Privacy Policy</span>
          <span>Cancellations</span>
        </div>
      </div>
    );
  }

  return (
    <s-stack gap="small">
      <style>{PREVIEW_CSS}</style>
      {/* Header like the Status block above it */}
      <s-stack gap="small-400">
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-heading>Preview</s-heading>
          <s-tooltip id="preview-tip">
            A sketch of the offer: on your store it uses your theme&apos;s
            fonts and colours.
          </s-tooltip>
          <s-icon type="info" tone="neutral" interestFor="preview-tip" />
        </s-stack>
        <s-text color="subdued">How customers see this offer.</s-text>
      </s-stack>
      {tabs.length > 1 ? (
        <s-stack direction="inline" gap="small-200">
          {tabs.map((t) => (
            <s-button
              key={t.key}
              variant={t.key === current.key ? "primary" : "secondary"}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </s-button>
          ))}
        </s-stack>
      ) : null}
      <s-section>
        <s-stack gap="base">
          <div
            className="pv-body"
            role="group"
            aria-label={`Preview of the ${current.caption}`}
          >
            {screen}
          </div>
          <s-divider />
          {current.key === "pp" ? (
            <>
              <s-grid
                gridTemplateColumns="minmax(0, 1fr) auto"
                gap="small"
                alignItems="center"
              >
                <s-stack direction="inline" gap="small-200" alignItems="center">
                  <s-icon type="paint-brush-flat" tone="neutral" />
                  <s-text>Custom look</s-text>
                </s-stack>
                <s-button onClick={onCustomize}>Customize</s-button>
              </s-grid>
              <s-divider />
              <s-grid
                gridTemplateColumns="minmax(0, 1fr) auto"
                gap="small"
                alignItems="center"
              >
                <s-stack direction="inline" gap="small-200" alignItems="center">
                  <s-icon type="info" tone="neutral" />
                  <s-text>Showing default colours</s-text>
                </s-stack>
                <s-button variant="tertiary" interestFor="pp-colours-tip">
                  Use my checkout colours
                </s-button>
              </s-grid>
              <s-tooltip id="pp-colours-tip">Coming soon</s-tooltip>
            </>
          ) : (
            <s-grid
              gridTemplateColumns="minmax(0, 1fr) auto"
              gap="small"
              alignItems="center"
            >
              <s-text color="subdued">
                {current.caption.charAt(0).toUpperCase() +
                  current.caption.slice(1)}
              </s-text>
              <s-button icon="edit" onClick={onCustomize}>
                Customize
              </s-button>
            </s-grid>
          )}
        </s-stack>
      </s-section>
    </s-stack>
  );
}

/* ---------------------------------------------------------------- editor */

export default function StrategyEditor() {
  const d = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const submit = useSubmit();
  const shopify = useAppBridge();
  const [f, setF] = useState<StrategyForm>(d.form);
  const [tab, setTab] = useState<PreviewTab>("pp");
  const [dragModule, setDragModule] = useState<number | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(true);
  const [showGlobal, setShowGlobal] = useState(true);
  const [marketDraft, setMarketDraft] = useState<string[]>([]);
  // The card picked in the Select placements popup.
  const [placementDraft, setPlacementDraft] =
    useState<PlacementChoiceKey | null>(null);
  const [marketSearch, setMarketSearch] = useState("");
  // Markets radio: all markets, or only the picked ones (Specific with none picked yet falls back to All).
  const [marketMode, setMarketMode] = useState<"ALL" | "SPECIFIC">(() =>
    d.form.markets.length ? "SPECIFIC" : "ALL",
  );
  // Reach: recent orders these markets + filters would match (estimate, from /reach).
  const reachFetcher = useFetcher<{
    reach: {
      matched: number;
      total: number;
      since: string;
      until: string;
    } | null;
  }>();
  const reachKey = JSON.stringify([
    f.markets,
    f.audience === "FILTER" ? f.conditions : [],
  ]);
  useEffect(() => {
    const t = setTimeout(() => {
      const [markets, conditions] = JSON.parse(reachKey);
      reachFetcher.submit(
        { markets, conditions },
        {
          method: "post",
          action: `/app/strategies/${d.id}/reach`,
          encType: "application/json",
        },
      );
    }, 600);
    return () => clearTimeout(t);
    // reachFetcher.submit is stable; re-run only when markets/filters change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reachKey, d.id]);
  const formRef = useRef<HTMLFormElement>(null);

  const set = <K extends keyof StrategyForm>(k: K, v: StrategyForm[K]) =>
    setF((p) => ({ ...p, [k]: v }));
  const value = JSON.stringify(f);

  useEffect(() => {
    if (result?.message)
      shopify.toast.show(result.message, { isError: !result.ok });
  }, [result, shopify]);
  // After a save the loader returns the stored values (e.g. status may become Scheduled).
  useResyncOnLoad(d.form, setF);
  const dirty = value !== JSON.stringify(d.form);

  const money = (n: number) => formatMoney(n, d.currency);
  // Shopify's modals (s-modal) and the app's own <dialog>s (Select products, Add filter).
  const open = (id: string) => {
    const el = document.getElementById(id);
    if (el instanceof HTMLDialogElement) {
      if (!el.open) el.showModal();
      // Each opening starts at the top, with the cursor in its search field (if any).
      el.querySelectorAll<HTMLElement>(".ap-body").forEach((b) => (b.scrollTop = 0));
      el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    } else
      (el as (HTMLElement & { showOverlay?: () => void }) | null)?.showOverlay?.();
  };
  const close = (id: string) => {
    const el = document.getElementById(id);
    if (el instanceof HTMLDialogElement) el.close();
    else
      (el as (HTMLElement & { hideOverlay?: () => void }) | null)?.hideOverlay?.();
  };
  // Strategy Discount: the fields edit the form live; Cancel / ✕ / Esc put back what was
  // there when the popup opened, Save keeps it.
  const discountSnap = useRef<DiscountFields | null>(null);
  const openDiscount = () => {
    discountSnap.current = pickDiscount(f);
    open("strategy-discount-modal");
  };
  const cancelDiscount = () => {
    const snap = discountSnap.current;
    if (snap) setF((p) => ({ ...p, ...snap }));
    close("strategy-discount-modal");
  };
  const ready = f.placements.length > 0;
  // One-click Free Shipping, Checkout Offers and One-click upsell strategies stay on
  // their placement (set when created), so they don't get the Placement card.
  const fixedPlacement =
    f.placements.length === 1 &&
    (f.placements[0] === "CHECKOUT" ||
      f.placements[0] === "FREE_SHIPPING" ||
      f.placements[0] === "POST_PURCHASE");

  // Markets block: every market (All) or the picked ones (Specific), as flag chips.
  const allMarketChips = marketChips(
    [...d.markets.flatMap((m) => m.countries), ...d.countries],
    d.markets,
  );
  const chosenMarketChips = marketChips(f.markets, d.markets);
  const marketChip = (c: ReturnType<typeof marketChips>[number]) => (
    <s-chip key={c.key} accessibilityLabel={c.label}>
      <s-stack direction="inline" gap="small-300" alignItems="center">
        {c.code ? <Flag code={c.code} /> : null}
        {c.label}
      </s-stack>
    </s-chip>
  );
  const editMarkets = () => {
    setMarketDraft(f.markets);
    setMarketSearch("");
    open("markets-modal");
  };
  // Keeps the latest markets for the picker's close handler.
  const marketsRef = useRef(f.markets);
  // Set by Done, so the close handler doesn't undo the mode Done just chose.
  const marketsDone = useRef(false);
  useEffect(() => {
    marketsRef.current = f.markets;
  }, [f.markets]);
  const reach = reachFetcher.data?.reach ?? null;

  // "Group of Products" popup (like the reference): the strategy's GROUP
  // products, plus its message and quantity settings, edited as a draft.
  const groupModules = f.modules.filter((m) => m.kind === "GROUP");
  const [groupDraft, setGroupDraft] = useState<{
    products: OfferModule[];
    headline: string;
    description: string;
    quantity: boolean;
    maxQuantity: number | null;
    /** Separate offers: option name, "" = don't split. */
    splitOption: string;
    /** "Other…": the option name is typed in. */
    splitCustom: boolean;
  }>({
    products: [],
    headline: "",
    description: "",
    quantity: false,
    maxQuantity: null,
    splitOption: "",
    splitCustom: false,
  });
  const [groupEdit, setGroupEdit] = useState<
    "" | "MESSAGE" | "QUANTITY" | "SPLIT"
  >("");
  const [dragGroup, setDragGroup] = useState<number | null>(null);
  // Option names of products picked here (saved ones come from the loader).
  const [pickedOptions, setPickedOptions] = useState<Record<string, string[]>>(
    {},
  );
  /** Option names of these products (e.g. Color, Size), in first-seen order. */
  const optionNamesOf = (
    products: OfferModule[],
    extra: Record<string, string[]> = {},
  ) => [
    ...new Set(
      products.flatMap(
        (m) =>
          extra[m.productId] ??
          pickedOptions[m.productId] ??
          d.productOptions[m.productId] ??
          [],
      ),
    ),
  ];
  const openGroup = (
    products: OfferModule[],
    extraOptions: Record<string, string[]> = {},
  ) => {
    setGroupDraft({
      products,
      headline: f.headline,
      description: f.description,
      quantity: f.display.quantity,
      maxQuantity: f.maxQuantity,
      splitOption: f.splitOption,
      // A saved name none of the products has came from "Other…".
      splitCustom:
        !!f.splitOption &&
        !optionNamesOf(products, extraOptions).includes(f.splitOption),
    });
    setGroupEdit("");
    open("group-modal");
  };

  // The app's own "Select products" picker (like the reference), for the group.
  type PickerItem = Pick<
    PickerProduct,
    "id" | "title" | "image" | "price" | "variantId"
  > &
    Partial<PickerProduct>;
  const pickerFetcher = useFetcher<{
    products: PickerProduct[];
    more: boolean;
    error?: boolean;
  }>();
  const [pickerOpen, setPickerOpen] = useState(false);
  // Ticked products, in the order they were ticked.
  const [pickerSel, setPickerSel] = useState<Map<string, PickerItem>>(
    () => new Map(),
  );
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerStatus, setPickerStatus] = useState<
    "ACTIVE" | "DRAFT" | "ARCHIVED" | "ANY"
  >("ACTIVE");
  const [pickerInStock, setPickerInStock] = useState(false);
  const [pickerTab, setPickerTab] = useState<"ALL" | "SELECTED">("ALL");
  const [pickerFilterOpen, setPickerFilterOpen] = useState(false);
  // NEW: first products of a new group; ADD: "Add products" in the group popup;
  // FILTER: Who sees it → Products in cart / not in cart / Product quantity;
  // MODULE: Single Product / Mix and Match / a row's "Change product".
  // CART: Upsell Products from Cart → Products you pick.
  const pickerFor = useRef<"NEW" | "ADD" | "FILTER" | "MODULE" | "CART">(
    "NEW",
  );
  // MODULE: what the picked product becomes, and the row it replaces (if any).
  const pickerModule = useRef<{
    kind: ModuleKind | "AUTO";
    replaceIndex?: number;
  }>({ kind: "SINGLE" });
  const pickerDone = useRef(false);
  // One product only (picking another replaces it): Single Product, Mix and
  // Match, "Change product", Product quantity.
  const [pickerSingle, setPickerSingle] = useState(false);
  // Products in / not in cart: rows expand ("4 variants ⌄") to pick single variants.
  const [pickerVariants, setPickerVariants] = useState(false);
  // Products with only some variants picked; no entry = the whole product.
  const [pickerVariantSel, setPickerVariantSel] = useState<
    Map<string, Set<string>>
  >(() => new Map());
  const [pickerExpanded, setPickerExpanded] = useState<Set<string>>(
    () => new Set(),
  );
  const [variantCache, setVariantCache] = useState<
    Record<string, PickerVariant[] | "loading" | "error">
  >({});
  // The filter being picked for, and who gets the result (FILTER only).
  const pickerFilter = useRef<Condition | null>(null);
  const pickerResolve = useRef<((c: Condition | null) => void) | null>(null);
  useEffect(() => {
    if (!pickerOpen) return;
    const t = setTimeout(() => {
      const qs = new URLSearchParams({
        q: pickerQuery,
        status: pickerStatus === "ANY" ? "" : pickerStatus,
      });
      pickerFetcher.load(`/app/product-picker?${qs}`);
    }, 300);
    return () => clearTimeout(t);
    // pickerFetcher.load is stable; search again only when these change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerOpen, pickerQuery, pickerStatus]);
  /** Opens the picker with these products ticked; search, chips and variants start fresh. */
  const showPicker = (
    selected: PickerItem[],
    mode: { single?: boolean; variants?: boolean } = {},
  ) => {
    pickerDone.current = false;
    setPickerSel(new Map(selected.map((p) => [p.id, p])));
    setPickerVariantSel(new Map());
    setPickerExpanded(new Set());
    setPickerSingle(!!mode.single);
    setPickerVariants(!!mode.variants);
    setPickerQuery("");
    setPickerStatus("ACTIVE");
    setPickerInStock(false);
    setPickerTab("ALL");
    setPickerFilterOpen(false);
    setPickerOpen(true);
    open("product-picker-modal");
  };
  const openPicker = (forWhat: "NEW" | "ADD", current: OfferModule[]) => {
    pickerFor.current = forWhat;
    showPicker(
      current.map((m) => ({
        id: m.productId,
        title: m.title,
        image: m.image,
        price: m.price,
        variantId: m.variantId,
      })),
    );
  };
  /**
   * Single Product / Mix and Match (one product) and a row's "Change product":
   * the same picker as Group of Products. Several only for "AUTO" / a new Group
   * without a row to replace.
   */
  function pickProducts(
    replaceIndex?: number,
    kind: ModuleKind | "AUTO" = "SINGLE",
  ) {
    const several =
      replaceIndex === undefined && (kind === "GROUP" || kind === "AUTO");
    pickerFor.current = "MODULE";
    pickerModule.current = { kind, replaceIndex };
    const row = replaceIndex === undefined ? undefined : f.modules[replaceIndex];
    showPicker(
      row
        ? [
            {
              id: row.productId,
              title: row.title,
              image: row.image,
              price: row.price,
              variantId: row.variantId,
            },
          ]
        : [],
      { single: !several },
    );
  }
  /**
   * Who sees it → Products in cart / not in cart / Product quantity: the same picker.
   * Resolves to the updated filter on Select, or null when closed without it.
   */
  const openFilterPicker = (
    c: Extract<Condition, { ids: string[]; titles: string[] }>,
  ) =>
    new Promise<Condition | null>((resolve) => {
      pickerFor.current = "FILTER";
      pickerFilter.current = c;
      pickerResolve.current = resolve;
      const withVariants = c.type === "PRODUCTS" || c.type === "NOT_PRODUCTS";
      showPicker(
        c.ids.map((id, i) => ({
          id,
          // Saved titles carry "(2 variants)" for partly picked products.
          title: (c.titles[i] ?? "").replace(/ \(\d+ variants?\)$/, ""),
          image: null,
          price: 0,
          variantId: "",
        })),
        { single: c.type === "PRODUCT_QTY", variants: withVariants },
      );
      // Chosen variants: find their products, so those rows show as partly picked.
      const chosen: string[] =
        withVariants && "variantIds" in c ? (c.variantIds ?? []) : [];
      if (chosen.length)
        void fetch(
          `/app/product-picker?${new URLSearchParams({ variantIds: chosen.join(",") })}`,
        )
          .then((r) => r.json())
          .then((d: { parents?: Record<string, string> }) => {
            const m = new Map<string, Set<string>>();
            for (const [v, p] of Object.entries(d.parents ?? {})) {
              if (!m.has(p)) m.set(p, new Set());
              m.get(p)!.add(v);
            }
            setPickerVariantSel(m);
          })
          .catch(() => {});
    });
  const togglePicked = (items: PickerItem[], on: boolean) => {
    setPickerSel((prev) => {
      // Product quantity: the new pick replaces the old one.
      if (on && pickerSingle && items.length) {
        const p = items[items.length - 1];
        return new Map([[p.id, prev.get(p.id) ?? p]]);
      }
      const next = new Map(prev);
      for (const p of items) {
        if (on) next.set(p.id, next.get(p.id) ?? p);
        else next.delete(p.id);
      }
      return next;
    });
    // Whole products now (or none): their single-variant picks go.
    setPickerVariantSel((prev) => {
      if (!items.some((p) => prev.has(p.id))) return prev;
      const next = new Map(prev);
      for (const p of items) next.delete(p.id);
      return next;
    });
  };
  /** A product's variants for its expanded row (loaded once). */
  const loadVariants = (productId: string) => {
    const have = variantCache[productId];
    if (have && have !== "error") return;
    setVariantCache((c) => ({ ...c, [productId]: "loading" }));
    void fetch(
      `/app/product-picker?${new URLSearchParams({ product: productId })}`,
    )
      .then((r) => r.json())
      .then((d: { variants?: PickerVariant[]; error?: boolean }) =>
        setVariantCache((c) => ({
          ...c,
          [productId]: d.error ? "error" : (d.variants ?? []),
        })),
      )
      .catch(() =>
        setVariantCache((c) => ({ ...c, [productId]: "error" })),
      );
  };
  const toggleExpanded = (productId: string) => {
    setPickerExpanded((s) => {
      const next = new Set(s);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
    loadVariants(productId);
  };
  /** Tick / untick one variant: all ticked = the whole product, none = not picked. */
  const toggleVariant = (
    p: PickerItem,
    all: PickerVariant[],
    v: PickerVariant,
    on: boolean,
  ) => {
    const whole = pickerSel.has(p.id) && !pickerVariantSel.has(p.id);
    const picked = whole
      ? new Set(all.map((x) => x.id))
      : new Set(pickerVariantSel.get(p.id) ?? []);
    if (on) picked.add(v.id);
    else picked.delete(v.id);
    setPickerSel((prev) => {
      const next = new Map(prev);
      if (picked.size) next.set(p.id, prev.get(p.id) ?? p);
      else next.delete(p.id);
      return next;
    });
    setPickerVariantSel((prev) => {
      const next = new Map(prev);
      if (picked.size && picked.size < all.length) next.set(p.id, picked);
      else next.delete(p.id);
      return next;
    });
  };
  /** "Select": the group's products still ticked (order kept), then the new ones (pick order). */
  const pickerSelect = () => {
    // Upsell Products from Cart → Products you pick: back to its dialog.
    if (pickerFor.current === "CART") {
      const products = [...pickerSel.values()].map((p) => ({
        id: p.id,
        title: p.title,
      }));
      pickerDone.current = true;
      close("product-picker-modal");
      setCartDraft((dr) => (dr ? { ...dr, products } : dr));
      open("cart-source-modal");
      return;
    }
    // Single Product / Mix and Match / Change product: add or replace the row.
    if (pickerFor.current === "MODULE") {
      const { kind, replaceIndex } = pickerModule.current;
      const picked = [...pickerSel.values()];
      const as: ModuleKind =
        kind === "AUTO" ? (picked.length > 1 ? "GROUP" : "SINGLE") : kind;
      pickerDone.current = true;
      close("product-picker-modal");
      if (picked.length)
        addModules(
          picked.map((p) => ({
            productId: p.id,
            variantId: p.variantId,
            title: p.title,
            image: p.image,
            price: p.price,
            kind: as,
          })),
          replaceIndex,
        );
      return;
    }
    // Who sees it filter: the same shape as before (ids, titles, chosen variants).
    if (pickerFor.current === "FILTER") {
      const c = pickerFilter.current;
      const picked = [...pickerSel.values()];
      let result: Condition | null = null;
      if (c && "ids" in c) {
        const variantIds: string[] = [];
        const titles = picked.map((p) => {
          const sub = pickerVariants ? pickerVariantSel.get(p.id) : undefined;
          if (!sub?.size) return p.title;
          variantIds.push(...sub);
          return `${p.title} (${plural(sub.size, "variant")})`;
        });
        result = {
          ...c,
          ids: picked.map((p) => p.id),
          titles,
          ...(pickerVariants ? { variantIds } : {}),
        } as Condition;
      }
      pickerDone.current = true;
      close("product-picker-modal");
      pickerResolve.current?.(result);
      pickerResolve.current = null;
      return;
    }
    const current = pickerFor.current === "ADD" ? groupDraft.products : [];
    const kept = current.filter((m) => pickerSel.has(m.productId));
    const added = [...pickerSel.values()]
      .filter((p) => !kept.some((m) => m.productId === p.id))
      .map((p): OfferModule => ({
        productId: p.id,
        variantId: p.variantId,
        title: p.title,
        image: p.image,
        price: p.price,
        kind: "GROUP",
      }));
    // Room left next to the strategy's other (non-group) products.
    const room = Math.max(
      0,
      MAX_MODULES - f.modules.filter((m) => m.kind !== "GROUP").length,
    );
    const list = [...kept, ...added].slice(0, room);
    const options = Object.fromEntries(
      [...pickerSel.values()]
        .filter((p) => p.options)
        .map((p) => [p.id, p.options!]),
    );
    setPickedOptions((o) => ({ ...o, ...options }));
    pickerDone.current = true;
    close("product-picker-modal");
    if (pickerFor.current === "ADD") {
      setGroupDraft((g) => ({ ...g, products: list }));
      open("group-modal");
    } else if (list.length) openGroup(list, options);
  };
  /** "Products" / Add source → Group of Products: edit the group, or pick its first products. */
  function startGroup() {
    if (groupModules.length) openGroup(groupModules);
    else openPicker("NEW", []);
  }
  function moveGroupProduct(from: number, to: number) {
    setGroupDraft((g) => {
      if (to < 0 || to >= g.products.length || from === to) return g;
      const products = [...g.products];
      const [m] = products.splice(from, 1);
      products.splice(to, 0, m);
      return { ...g, products };
    });
  }
  function saveGroup() {
    setF((prev) => {
      // The group stays where its first product was (or goes last).
      const at = prev.modules.findIndex((m) => m.kind === "GROUP");
      const others = prev.modules.filter((m) => m.kind !== "GROUP");
      const insertAt =
        at < 0
          ? others.length
          : prev.modules.slice(0, at).filter((m) => m.kind !== "GROUP").length;
      const products = groupDraft.products.map((m) => ({
        ...m,
        kind: "GROUP" as const,
      }));
      const modules = [
        ...others.slice(0, insertAt),
        ...products,
        ...others.slice(insertAt),
      ].slice(0, MAX_MODULES);
      const title =
        prev.title && prev.title !== "Untitled Strategy"
          ? prev.title
          : `${modules[0]?.title ?? "Untitled"} upsell`;
      return {
        ...prev,
        modules,
        title,
        headline: groupDraft.headline,
        description: groupDraft.description,
        display: { ...prev.display, quantity: groupDraft.quantity },
        maxQuantity: groupDraft.maxQuantity,
        splitOption: groupDraft.splitOption.trim(),
      };
    });
    close("group-modal");
  }

  /** Adds products to "What to offer" (or replaces one row), keeping one row per product. */
  function addModules(picked: OfferModule[], replaceIndex?: number) {
    setF((prev) => {
      const modules =
        replaceIndex === undefined
          ? [
              ...prev.modules,
              ...picked.filter(
                (m) => !prev.modules.some((x) => x.productId === m.productId),
              ),
            ]
          : prev.modules.map((m, i) => (i === replaceIndex ? picked[0] : m));
      const title =
        prev.title && prev.title !== "Untitled Strategy"
          ? prev.title
          : `${modules[0]?.title ?? "Untitled"} upsell`;
      return { ...prev, modules: modules.slice(0, MAX_MODULES), title };
    });
  }

  // "Add source": add the chosen kind of module.
  function addOfferModule(kind: OfferKindKey) {
    close("source-modal");
    if (kind === "GROUP") startGroup();
    if (kind === "SINGLE" || kind === "MIX_MATCH")
      void pickProducts(undefined, kind);
    if (kind === "COLLECTION") openSource("LIVE_COLLECTION");
    if (kind === "TAGS") {
      setTagDraft("");
      setTagHide("");
      open("tag-modal");
    }
    if (kind === "SEARCH") openSource("LIVE_SEARCH");
    if (kind === "ON_SALE")
      collectionFetcher.submit(
        { intent: "onSaleProducts" },
        { method: "post" },
      );
    const def = OFFER_KINDS.find((k) => k.key === kind);
    if (!def?.rule) return;
    const rule = kind as RuleKind;
    if (def.integration && !d.connected.includes(def.integration)) {
      shopify.toast.show(
        `Connect ${def.label.replace(" Recommendations", "")} under Integrations first`,
        {
          isError: true,
        },
      );
      return;
    }
    if (rule === "SKU_SIMILAR" || rule === "SKU_MATCH") {
      openSkuSource(rule);
      return;
    }
    if (rule === "METAFIELD") {
      openMetafieldPicker();
      return;
    }
    if (rule === "CART") {
      openCartSource();
      return;
    }
    if (rule === "RECENT") {
      openRecentSource();
      return;
    }
    if (rule === "RELATED" || rule === "COMPLEMENTARY") {
      openRelatedSource(rule);
      return;
    }
    if (f.rules.some((r) => r.rule === rule)) {
      shopify.toast.show(`${RULE_LABEL[rule]} is already added`);
      return;
    }
    if (rule === "SAME") {
      setRuleDraft({ rule, match: "VENDOR", metafield: "" });
      open("rule-modal");
      return;
    }
    addRule({ rule });
  }

  /** Adds (or updates) a module whose products are picked for each order. */
  function addRule(r: OfferRule) {
    setF((prev) => ({
      ...prev,
      rules: prev.rules.some((x) => x.rule === r.rule)
        ? prev.rules.map((x) => (x.rule === r.rule ? r : x))
        : [...prev.rules, r],
      title:
        prev.title && prev.title !== "Untitled Strategy"
          ? prev.title
          : `${RULE_LABEL[r.rule]} upsell`,
    }));
  }

  function moveModule(from: number, to: number) {
    if (to < 0 || to >= f.modules.length || from === to) return;
    const next = [...f.modules];
    const [m] = next.splice(from, 1);
    next.splice(to, 0, m);
    set("modules", next);
  }

  // Filter being set up in the "Add filter" popup (added only on "Add filter").
  const [filterDraft, setFilterDraft] = useState<Condition | null>(null);
  // New on every pick, so the popup's fields start fresh.
  const [filterDraftKey, setFilterDraftKey] = useState(0);
  /** Adds a finished filter to "Who sees it", joining the current AND / OR choice. */
  const addFilter = (c: Condition) =>
    setF((p) => {
      const group = isAnyMode(p.conditions)
        ? Math.max(...p.conditions.map((x) => x.group)) + 1
        : (p.conditions[0]?.group ?? 1);
      return {
        ...p,
        audience: "FILTER",
        conditions: [...p.conditions, { ...c, group: Math.min(20, group) }],
      };
    });
  // Which filter row the popup edits (Edit); null = a new filter (Add filter).
  const [filterEditIndex, setFilterEditIndex] = useState<number | null>(null);
  /** Opens the filter's settings popup for this draft (for row `index` when editing one). */
  const editFilterDraft = (c: Condition, index: number | null = null) => {
    setFilterDraft(c);
    setFilterEditIndex(index);
    setFilterDraftKey((n) => n + 1);
    open("filter-edit-modal");
  };
  const setCondition = (i: number, c: Condition) =>
    setF((p) => ({
      ...p,
      conditions: p.conditions.map((x, j) => (j === i ? c : x)),
    }));

  /**
   * A filter's products (the app's own picker, with sizes/colours) or
   * collections (Shopify's picker). Resolves to the updated filter, or null when cancelled.
   */
  async function pickConditionItems(c: Condition): Promise<Condition | null> {
    if (
      c.type === "PRODUCTS" ||
      c.type === "NOT_PRODUCTS" ||
      c.type === "PRODUCT_QTY"
    )
      return openFilterPicker(c);
    if (!("ids" in c)) return null;
    if (c.type === "COLLECTION" || c.type === "NOT_COLLECTION") {
      const selected = (await shopify.resourcePicker({
        type: "collection",
        multiple: true,
        action: "select",
        selectionIds: c.ids.map((id) => ({ id })),
      })) as unknown as { id: string; title: string }[] | undefined;
      if (!selected) return null;
      return {
        ...c,
        ids: selected.map((x) => x.id),
        titles: selected.map((x) => x.title),
      };
    }
    // Segments use their own choice list.
    return null;
  }

  // "Before you publish" checks.
  const issues: string[] = [];
  if (!f.modules.length && !f.rules.length)
    issues.push("Add products or a source under Products and content.");
  if (!f.placements.length) issues.push("Pick at least one placement.");
  if (f.status === "SCHEDULED" && !f.startDate)
    issues.push("Set when the strategy goes live.");
  // Checkout needs its block placed in the checkout editor.
  const onCheckout = f.placements.some(
    (p) => p === "CHECKOUT" || p === "CHECKBOX" || p === "FREE_SHIPPING",
  );

  const pct = f.discountType === "PERCENTAGE" ? f.discountValue : 0;
  const zones = (() => {
    try {
      const all =
        (
          Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
        ).supportedValuesOf?.("timeZone") ?? [];
      return [...new Set([d.shopTz, f.tz, ...all])];
    } catch {
      return [d.shopTz, f.tz];
    }
  })();

  const globalFetcher = useFetcher<typeof action>();
  const collectionFetcher = useFetcher<typeof action>();
  useEffect(() => {
    const r = collectionFetcher.data as
      | { ok: boolean; message?: string; collectionModules?: OfferModule[] }
      | undefined;
    if (!r) return;
    if (r.collectionModules) {
      addModules(r.collectionModules);
      shopify.toast.show(
        `${r.collectionModules.length} products added (${r.collectionModules[0]?.source ?? ""})`,
      );
    } else if (r.message) shopify.toast.show(r.message, { isError: true });
    // addModules only uses setF; run once per answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionFetcher.data]);
  // "Add source": the main list, or the Advanced / Integrations sub-list.
  const [sourceView, setSourceView] = useState<
    "MAIN" | "ADVANCED" | "INTEGRATIONS"
  >("MAIN");
  // "How products show" open, and its summary ("All off" / "2 on").
  const [showHow, setShowHow] = useState(false);
  const howOn = [
    f.display.compareAt,
    f.display.description,
    f.display.quantity,
  ].filter(Boolean).length;
  const howSummary = howOn ? `${howOn} on` : "All off";
  // Content blocks: the strategy links shared saved blocks (by id, in order).
  const blocksById = new Map(d.savedBlocks.map((b) => [b.id, b]));
  const contentBlocks = f.content.flatMap((id) => {
    const b = blocksById.get(id);
    return b ? [b] : [];
  });
  // "Add content block" popup: a new nonce starts it over.
  const [contentNonce, setContentNonce] = useState(0);
  const navigate = useNavigate();
  // A block page asked for while the strategy has unsaved changes: save them, then go.
  const [pendingPage, setPendingPage] = useState<string | null>(null);
  const sawSubmit = useRef(false);
  useEffect(() => {
    if (!pendingPage) return;
    if (navigation.state !== "idle") {
      sawSubmit.current = true;
      return;
    }
    if (!sawSubmit.current) return;
    sawSubmit.current = false;
    const go = pendingPage;
    setPendingPage(null);
    if (result?.ok) navigate(go);
  }, [navigation.state, pendingPage, result, navigate]);
  // Save (send it), then go to `url` once the save succeeded; a failed save stays here.
  const saveAndGo = (url: string, send: () => void) => {
    sawSubmit.current = false;
    setPendingPage(url);
    send();
  };
  const openBlockPage = (url: string) => {
    close("content-modal");
    if (!dirty) {
      navigate(url);
      return;
    }
    saveAndGo(url, () => formRef.current?.requestSubmit());
  };
  // Save bar: Save goes to the Upsell Strategies list; Discard goes back to Templates.
  const saveStrategy = () =>
    saveAndGo("/app/strategies", () => formRef.current?.requestSubmit());
  const discardStrategy = () => {
    setF(d.form);
    navigate("/app/strategies/templates");
  };
  // Header button: Publish (Draft/Archived) or Unpublish (Active/Scheduled), by the saved status.
  // It saves the whole form (unsaved edits too) with the new status - the usual checks apply -
  // then goes to the Upsell Strategies list.
  const live = d.form.status === "ACTIVE" || d.form.status === "SCHEDULED";
  const publishing =
    navigation.state === "submitting" &&
    navigation.formData?.get("publish") === "1";
  const publish = (status: Status) =>
    saveAndGo("/app/strategies", () =>
      submit(
        { data: JSON.stringify({ ...f, status }), publish: "1" },
        { method: "post" },
      ),
    );
  // Add: the popup (templates and saved blocks). Edit: the block's own page.
  const editContent = (i: number | null) => {
    const b = i === null ? undefined : blocksById.get(f.content[i]);
    if (b) {
      openBlockPage(`/app/blocks/${b.id}?strategy=${d.id}`);
      return;
    }
    setContentNonce((n) => n + 1);
    open("content-modal");
  };
  // Saved blocks are deleted on their own (shared by every strategy that uses them).
  const blockFetcher = useFetcher<typeof action>();
  const linkBlock = (id: string) => {
    if (!f.content.includes(id))
      set("content", [...f.content, id].slice(0, MAX_CONTENT_BLOCKS));
    close("content-modal");
  };
  useEffect(() => {
    const r = blockFetcher.data;
    if (r?.message) shopify.toast.show(r.message, { isError: !r.ok });
  }, [blockFetcher.data, shopify]);
  const moveContent = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= f.content.length) return;
    const next = [...f.content];
    [next[i], next[j]] = [next[j], next[i]];
    set("content", next);
  };
  // Collection / Keyword Search dialogs: the source being added or edited.
  const [sourceDraft, setSourceDraft] = useState<SourceDraft | null>(null);
  const patchSource = (p: Partial<SourceDraft>) =>
    setSourceDraft((dr) => (dr ? { ...dr, ...p } : dr));
  function openSource(rule: SourceDraft["rule"]) {
    const r = f.rules.find((x) => x.rule === rule);
    setSourceDraft({
      rule,
      collectionId: r?.collectionId ?? "",
      collectionTitle: r?.collectionTitle ?? "",
      search: r?.search ?? {
        mode: "RULES",
        match: "ALL",
        rules: [{ field: "TAG", op: "ANY", values: [] }],
        query: "",
      },
      headline: f.headline,
      description: f.description,
      buttonText: f.buttonText,
      quantityAdded: f.quantityAdded,
      canChange: f.display.quantity,
      quantityRule: f.quantityRule,
    });
    open(
      rule === "LIVE_COLLECTION"
        ? "collection-source-modal"
        : "search-source-modal",
    );
  }
  /** Save: the source (added or updated) plus the strategy's message and quantity. */
  function saveSource() {
    const dr = sourceDraft;
    if (!dr) return;
    addRule(
      dr.rule === "LIVE_COLLECTION"
        ? {
            rule: dr.rule,
            collectionId: dr.collectionId,
            collectionTitle: dr.collectionTitle,
          }
        : { rule: dr.rule, search: dr.search },
    );
    setF((prev) => ({
      ...prev,
      headline: dr.headline,
      description: dr.description,
      buttonText: dr.buttonText,
      quantityAdded: dr.quantityAdded,
      quantityRule: dr.quantityRule,
      display: { ...prev.display, quantity: dr.canChange },
    }));
    close(
      dr.rule === "LIVE_COLLECTION"
        ? "collection-source-modal"
        : "search-source-modal",
    );
  }
  /** Shopify's collection picker (one popup at a time: the dialog closes meanwhile). */
  async function pickSourceCollection() {
    const current = sourceDraft?.collectionId;
    close("collection-source-modal");
    const selected = (await shopify.resourcePicker({
      type: "collection",
      multiple: false,
      action: "select",
      ...(current ? { selectionIds: [{ id: current }] } : {}),
    })) as unknown as { id: string; title: string }[] | undefined;
    if (selected?.length)
      patchSource({
        collectionId: selected[0].id,
        collectionTitle: selected[0].title,
      });
    open("collection-source-modal");
  }
  const setSearch = (p: Partial<ProductSearch>) =>
    setSourceDraft((dr) =>
      dr ? { ...dr, search: { ...dr.search, ...p } } : dr,
    );
  // Preview: the products the source would offer now (looked up after a pause in typing).
  const sourceFetcher = useFetcher<SourcePreviewData>();
  const sourceQuery =
    sourceDraft?.rule === "LIVE_SEARCH"
      ? buildSearchQuery(sourceDraft.search)
      : "";
  const sourceKey = !sourceDraft
    ? ""
    : sourceDraft.rule === "LIVE_COLLECTION"
      ? sourceDraft.collectionId
        ? `collection=${encodeURIComponent(sourceDraft.collectionId)}`
        : ""
      : sourceQuery
        ? `query=${encodeURIComponent(sourceQuery)}`
        : "";
  const [sourceAsked, setSourceAsked] = useState("");
  useEffect(() => {
    if (!sourceKey) return;
    const t = setTimeout(() => {
      setSourceAsked(sourceKey);
      sourceFetcher.load(`/app/product-search?${sourceKey}`);
    }, 400);
    return () => clearTimeout(t);
    // sourceFetcher.load is stable; look again only when the source changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);
  const sourceLoading =
    sourceAsked !== sourceKey || sourceFetcher.state !== "idle";

  // Upsell Products from Cart dialog: which bought product, and the strategy's texts.
  const [cartDraft, setCartDraft] = useState<
    | (MessageDraft & {
        pick: CartPick | null;
        products: { id: string; title: string }[];
      })
    | null
  >(null);
  function openCartSource() {
    const r = f.rules.find((x) => x.rule === "CART");
    setCartDraft({
      pick: r?.cartPick ?? null,
      products: r?.cartProducts ?? [],
      headline: f.headline,
      description: f.description,
      buttonText: f.buttonText,
    });
    open("cart-source-modal");
  }
  function saveCartSource() {
    const dr = cartDraft;
    if (!dr?.pick) return;
    addRule({
      rule: "CART",
      cartPick: dr.pick,
      ...(dr.pick === "PICKED" ? { cartProducts: dr.products } : {}),
    });
    setF((prev) => ({
      ...prev,
      headline: dr.headline,
      description: dr.description,
      buttonText: dr.buttonText,
    }));
    close("cart-source-modal");
  }
  // Recently Viewed dialog: the strategy's texts and quantity, plus the tracker's status.
  const [recentDraft, setRecentDraft] = useState<
    (MessageDraft & QuantityDraft) | null
  >(null);
  const trackerFetcher = useFetcher<{
    on: boolean | null;
    activateUrl: string;
  }>();
  const checkTracker = () => trackerFetcher.load("/app/recent-tracker");
  function openRecentSource() {
    setRecentDraft({
      headline: f.headline,
      description: f.description,
      buttonText: f.buttonText,
      quantityAdded: f.quantityAdded,
      canChange: f.display.quantity,
      quantityRule: f.quantityRule,
    });
    checkTracker();
    open("recent-source-modal");
  }
  function saveRecentSource() {
    const dr = recentDraft;
    if (!dr) return;
    if (!f.rules.some((r) => r.rule === "RECENT")) addRule({ rule: "RECENT" });
    setF((prev) => ({
      ...prev,
      headline: dr.headline,
      description: dr.description,
      buttonText: dr.buttonText,
      quantityAdded: dr.quantityAdded,
      quantityRule: dr.quantityRule,
      display: { ...prev.display, quantity: dr.canChange },
    }));
    close("recent-source-modal");
  }

  // Related / Complementary Products dialog: the strategy's texts and quantity.
  const [relatedDraft, setRelatedDraft] = useState<
    | (MessageDraft &
        QuantityDraft & { rule: "RELATED" | "COMPLEMENTARY" })
    | null
  >(null);
  function openRelatedSource(rule: "RELATED" | "COMPLEMENTARY") {
    setRelatedDraft({
      rule,
      headline: f.headline,
      description: f.description,
      buttonText: f.buttonText,
      quantityAdded: f.quantityAdded,
      canChange: f.display.quantity,
      quantityRule: f.quantityRule,
    });
    open("related-source-modal");
  }
  function saveRelatedSource() {
    const dr = relatedDraft;
    if (!dr) return;
    if (!f.rules.some((r) => r.rule === dr.rule)) addRule({ rule: dr.rule });
    setF((prev) => ({
      ...prev,
      headline: dr.headline,
      description: dr.description,
      buttonText: dr.buttonText,
      quantityAdded: dr.quantityAdded,
      quantityRule: dr.quantityRule,
      display: { ...prev.display, quantity: dr.canChange },
    }));
    close("related-source-modal");
  }

  // SKU Similarity / SKU Matches dialogs.
  const [skuDraft, setSkuDraft] = useState<
    | (MessageDraft &
        QuantityDraft & {
          rule: "SKU_SIMILAR" | "SKU_MATCH";
          limit: number;
          keywords: string[];
          narrow: SkuNarrow[];
          /** SKU Similarity → Test with a cart item. */
          testVariant: { id: string; title: string } | null;
        })
    | null
  >(null);
  const patchSku = (p: Partial<NonNullable<typeof skuDraft>>) =>
    setSkuDraft((dr) => (dr ? { ...dr, ...p } : dr));
  function openSkuSource(rule: "SKU_SIMILAR" | "SKU_MATCH") {
    const r = f.rules.find((x) => x.rule === rule);
    setSkuDraft({
      rule,
      limit: r?.limit ?? 10,
      keywords: r?.skuKeywords?.length ? r.skuKeywords : [""],
      narrow: r?.skuNarrow ?? [],
      testVariant: null,
      headline: f.headline,
      description: f.description,
      buttonText: f.buttonText,
      quantityAdded: f.quantityAdded,
      canChange: f.display.quantity,
      quantityRule: f.quantityRule,
    });
    open(rule === "SKU_SIMILAR" ? "sku-similar-modal" : "sku-match-modal");
  }
  function saveSkuSource() {
    const dr = skuDraft;
    if (!dr) return;
    addRule({
      rule: dr.rule,
      limit: dr.limit,
      ...(dr.rule === "SKU_MATCH"
        ? {
            skuKeywords: dr.keywords.map(skuValue).filter(Boolean),
            skuNarrow: dr.narrow
              .map((n) => ({ ...n, value: skuValue(n.value) }))
              .filter((n) => n.value),
          }
        : {}),
    });
    setF((prev) => ({
      ...prev,
      headline: dr.headline,
      description: dr.description,
      buttonText: dr.buttonText,
      quantityAdded: dr.quantityAdded,
      quantityRule: dr.quantityRule,
      display: { ...prev.display, quantity: dr.canChange },
    }));
    close(dr.rule === "SKU_SIMILAR" ? "sku-similar-modal" : "sku-match-modal");
  }
  /** Test with a cart item: Shopify's variant picker (the dialog closes meanwhile). */
  async function chooseSkuVariant() {
    close("sku-similar-modal");
    const selected = (await shopify.resourcePicker({
      type: "variant",
      multiple: false,
      action: "select",
    })) as unknown as
      | { id: string; title?: string; displayName?: string }[]
      | undefined;
    if (selected?.length)
      patchSku({
        testVariant: {
          id: selected[0].id,
          title: selected[0].displayName || selected[0].title || "Variant",
        },
      });
    open("sku-similar-modal");
  }
  // Preview: what the SKU source finds now (after a pause in typing).
  const skuFetcher = useFetcher<SourcePreviewData & { sku?: string }>();
  const skuKeywordsNow = (skuDraft?.keywords ?? []).map(skuValue).filter(Boolean);
  const skuKey = !skuDraft
    ? ""
    : skuDraft.rule === "SKU_SIMILAR"
      ? skuDraft.testVariant
        ? `skuSimilar=${encodeURIComponent(skuDraft.testVariant.id)}&limit=${skuDraft.limit}`
        : ""
      : skuKeywordsNow.length
        ? `skuMatch=${encodeURIComponent(
            JSON.stringify({
              keywords: skuKeywordsNow,
              narrow: skuDraft.narrow.filter((n) => skuValue(n.value)),
            }),
          )}`
        : "";
  const [skuAsked, setSkuAsked] = useState("");
  useEffect(() => {
    if (!skuKey) return;
    const t = setTimeout(() => {
      setSkuAsked(skuKey);
      skuFetcher.load(`/app/product-search?${skuKey}`);
    }, 400);
    return () => clearTimeout(t);
    // skuFetcher.load is stable; look again only when the source changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skuKey]);
  const skuLoading = skuAsked !== skuKey || skuFetcher.state !== "idle";

  // Metafields: which product metafield holds the products to offer.
  const [mfQuery, setMfQuery] = useState("");
  const [mfPicked, setMfPicked] = useState("");
  function openMetafieldPicker() {
    setMfQuery("");
    setMfPicked(f.rules.find((r) => r.rule === "METAFIELD")?.metafield ?? "");
    open("metafield-modal");
  }

  /** Products you pick: the app's picker (the dialog closes meanwhile). */
  function pickCartProducts() {
    close("cart-source-modal");
    pickerFor.current = "CART";
    showPicker(
      (cartDraft?.products ?? []).map((p) => ({
        id: p.id,
        title: p.title,
        image: null,
        price: 0,
        variantId: "",
      })),
    );
  }

  const [tagDraft, setTagDraft] = useState("");
  const [filterTab, setFilterTab] = useState<FilterTab | "All">("All");
  const [filterFind, setFilterFind] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const [tagHide, setTagHide] = useState("");
  const [ruleDraft, setRuleDraft] = useState<{
    rule: RuleKind;
    match: SameMatch;
    metafield: string;
  }>({ rule: "METAFIELD", match: "VENDOR", metafield: "" });
  useEffect(() => {
    if (globalFetcher.data?.message)
      shopify.toast.show(globalFetcher.data.message, {
        isError: !globalFetcher.data.ok,
      });
  }, [globalFetcher.data, shopify]);
  const saveGlobal = (intent: string, v: string) =>
    globalFetcher.submit({ intent, value: v }, { method: "post" });
  const [globalDraft, setGlobalDraft] = useState(
    d.globals.globalDiscount == null ? "" : String(d.globals.globalDiscount),
  );
  const [pdDraft, setPdDraft] = useState<ProductDiscount[]>(
    d.globals.productDiscounts,
  );

  async function hideProducts() {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: false },
      selectionIds: d.globals.hidden.map((p) => ({ id: p.id })),
    })) as unknown as PickedProduct[] | undefined;
    if (selected)
      saveGlobal(
        "hiddenProducts",
        JSON.stringify(
          selected.map((p) => ({
            id: p.id,
            title: p.title,
          })) satisfies ExcludedProduct[],
        ),
      );
  }
  async function addProductDiscounts() {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: false },
      selectionIds: pdDraft.map((p) => ({ id: p.id })),
    })) as unknown as PickedProduct[] | undefined;
    if (selected)
      setPdDraft(
        selected.map(
          (p) =>
            pdDraft.find((x) => x.id === p.id) ?? {
              id: p.id,
              title: p.title,
              percent: 10,
            },
        ),
      );
  }

  return (
    <s-page inlineSize="base">
      <s-link slot="breadcrumb-actions" href="/app/strategies">
        Strategies
      </s-link>
      {/* Publish / Unpublish (follows the saved status). Variant B of a split test stays a draft. */}
      {d.splitTest ? null : (
        <s-button
          slot="primary-action"
          variant="primary"
          loading={publishing}
          onClick={() => publish(live ? "DRAFT" : "ACTIVE")}
        >
          {live ? "Unpublish" : "Publish strategy"}
        </s-button>
      )}

      {/* Grey pill buttons (Use it, Products, Source, Content block, Add discount). */}
      <style>{PC_BTN_CSS}</style>
      <StateSaveBar
        id="strategy-save-bar"
        dirty={dirty}
        onSave={saveStrategy}
        onDiscard={discardStrategy}
      />
      <Form method="post" ref={formRef}>
        <input type="hidden" name="data" value={value} />
        <s-query-container>
          <s-grid
            gridTemplateColumns="@container (inline-size > 820px) 1fr 390px, 1fr"
            gap="large"
            alignItems="start"
          >
            <s-stack gap="base">
              {d.splitTest ? (
                <s-banner
                  tone="info"
                  heading={`Variant B of split test "${d.splitTest.name}"`}
                >
                  <s-stack gap="small-200">
                    <s-text>
                      {d.splitTest.status === "RUNNING"
                        ? "The test is running: changes here apply to the Variant B orders right away. Keep it as a draft - the test decides who sees it."
                        : "Change what you want to test, save, then go back to the test to launch it. Keep it as a draft - the test decides who sees it."}
                    </s-text>
                    <s-stack direction="inline">
                      <s-button href={`/app/split-tests/${d.splitTest.id}`}>
                        Back to the split test
                      </s-button>
                    </s-stack>
                  </s-stack>
                </s-banner>
              ) : null}
              {/* Header */}
              <s-stack direction="inline" gap="small" alignItems="start">
                <s-button
                  variant="tertiary"
                  icon="arrow-left"
                  href="/app/strategies"
                  accessibilityLabel="Back to strategies"
                />
                <s-stack gap="small-300">
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-heading>
                      <span
                        style={{
                          fontSize: 20,
                          lineHeight: "28px",
                          fontWeight: 650,
                        }}
                      >
                        {f.title || "Untitled Strategy"}
                      </span>
                    </s-heading>
                    <s-badge tone={STATUS_TONE[f.status]}>
                      {STATUS_LABEL[f.status]}
                    </s-badge>
                  </s-stack>
                  <s-text color="subdued">
                    Product recommendation strategy
                  </s-text>
                </s-stack>
              </s-stack>

              {/* First, and shown before a placement is chosen. Status lives in the Status block above the preview. */}
              <Card
                heading="Upsell Strategy Name"
                description="Not shown to customers. Use a descriptive name to identify this strategy."
                aside={<s-badge>Internal use only</s-badge>}
              >
                <s-text-field
                  label="Internal Name"
                  value={f.title}
                  onInput={(e) => set("title", e.currentTarget.value)}
                />
              </Card>

              <SectionCard
                icon="globe"
                heading="Markets"
                description="The countries this upsell shows in."
              >
                <s-choice-list
                  label="Markets"
                  labelAccessibilityVisibility="exclusive"
                  values={[marketMode]}
                  onChange={(e) => {
                    const v = (
                      e.currentTarget as unknown as { values: string[] }
                    ).values[0];
                    // The markets popup opens only from Edit.
                    if (v === "SPECIFIC") {
                      setMarketMode("SPECIFIC");
                    } else {
                      setMarketMode("ALL");
                      set("markets", []);
                    }
                  }}
                >
                  <s-choice value="ALL">
                    {allMarketChips.length > 1
                      ? `All ${allMarketChips.length} markets`
                      : "All markets"}{" "}
                    <s-badge>Recommended</s-badge>
                    <s-text slot="details">Every market you sell in today.</s-text>
                    {marketMode === "ALL" && allMarketChips.length ? (
                      <s-stack
                        slot="secondary-content"
                        direction="inline"
                        gap="small-200"
                      >
                        {allMarketChips.map(marketChip)}
                      </s-stack>
                    ) : null}
                  </s-choice>
                  <s-choice value="SPECIFIC">
                    {f.markets.length
                      ? `Specific markets (${chosenMarketChips.length})`
                      : "Specific markets"}
                    <s-text slot="details">
                      Only the markets you pick, like a launch country.
                    </s-text>
                    {marketMode === "SPECIFIC" ? (
                      <s-stack
                        slot="secondary-content"
                        direction="inline"
                        gap="small-200"
                        alignItems="center"
                      >
                        {chosenMarketChips.length ? (
                          chosenMarketChips.map(marketChip)
                        ) : (
                          <s-text color="subdued">No markets picked yet</s-text>
                        )}
                        {/* The only way into the markets popup (the radio itself opens nothing). */}
                        <s-button
                          variant="tertiary"
                          icon="edit"
                          onClick={editMarkets}
                        >
                          Edit
                        </s-button>
                      </s-stack>
                    ) : null}
                  </s-choice>
                </s-choice-list>
              </SectionCard>

              {/* Not for One-click Free Shipping / Checkout Offers / One-click upsell strategies (fixed placement). */}
              {fixedPlacement ? null : (
                <Card
                  heading="Placement"
                  description="Where should this offer be shown?"
                >
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-button
                      icon={f.placements.length ? "edit" : "plus"}
                      variant={f.placements.length ? "secondary" : "primary"}
                      onClick={() => {
                        setPlacementDraft(choiceOf(f.placements)?.key ?? null);
                        open("placements-modal");
                      }}
                    >
                      {f.placements.length ? "Edit placements" : "Add placements"}
                    </s-button>
                    {(() => {
                      // The picked card's title; placements no card covers (older strategies) by name.
                      const choice = choiceOf(f.placements);
                      return choice ? (
                        <s-chip>{choice.title}</s-chip>
                      ) : (
                        PLACEMENTS.filter((p) => f.placements.includes(p)).map(
                          (p) => <s-chip key={p}>{PLACEMENT_LABEL[p]}</s-chip>,
                        )
                      );
                    })()}
                  </s-stack>
                </Card>
              )}

              <SectionCard
                icon="person-segment"
                heading="Who sees it"
                description="Which customers in those markets see it."
                tipId="who-tip"
                tip="Filters check the order and the customer who placed it."
              >
                <s-stack gap="base">
                  {/* With 2+ filters: match all (AND, one group) or any (OR, a group each). */}
                  <s-choice-list
                    label="Who sees it"
                    labelAccessibilityVisibility="exclusive"
                    values={[
                      f.audience === "ALL"
                        ? "ALL"
                        : isAnyMode(f.conditions)
                          ? "ANY"
                          : "FILTER",
                    ]}
                    onChange={(e) => {
                      const v = (
                        e.currentTarget as unknown as { values: string[] }
                      ).values[0];
                      if (v === "FILTER" || v === "ANY")
                        setF((p) => ({
                          ...p,
                          audience: "FILTER",
                          conditions: p.conditions.map((c, i) => ({
                            ...c,
                            group: v === "ANY" ? Math.min(20, i + 1) : 1,
                          })),
                        }));
                      else set("audience", "ALL");
                    }}
                  >
                    <s-choice value="ALL">
                      All customers
                      <s-text slot="details">
                        Everyone who shops in these markets.
                      </s-text>
                    </s-choice>
                    {f.conditions.length > 1 ? (
                      <>
                        <s-choice value="FILTER">
                          {f.conditions.length === 2
                            ? "Customers who match both filters"
                            : "Customers who match all filters"}
                          <s-text slot="details">
                            AND: every filter must match
                          </s-text>
                        </s-choice>
                        <s-choice value="ANY">
                          Customers who match any filter
                          <s-text slot="details">
                            OR: one filter is enough
                          </s-text>
                        </s-choice>
                      </>
                    ) : (
                      <s-choice value="FILTER">
                        Customers who match this filter
                        <s-text slot="details">
                          Only customers with a tag, order count or spend you
                          pick.
                        </s-text>
                      </s-choice>
                    )}
                  </s-choice-list>
                  {f.audience === "FILTER" ? (
                    <s-stack gap="small">
                      {f.conditions.length ? null : (
                        <s-text color="subdued">
                          No filters yet, so everyone sees it.
                        </s-text>
                      )}
                      {/* All filters in one box (like the reference): If / AND / OR, name · summary, Edit, ×. */}
                      {f.conditions.length ? (
                        <s-box border="base" borderRadius="large">
                          {f.conditions.map((c, i) => {
                            const summary = conditionSummary(c, money);
                            const warning = filterWarning(c.type, f.placements);
                            const joiner =
                              i === 0
                                ? "If"
                                : isAnyMode(f.conditions)
                                  ? "OR"
                                  : "AND";
                            return (
                              <div
                                key={i}
                                style={{
                                  padding: "10px 12px",
                                  borderTop: i ? "1px solid #ebebeb" : undefined,
                                }}
                              >
                                <s-grid
                                  gridTemplateColumns="auto minmax(0, 1fr) auto auto"
                                  gap="small"
                                  alignItems="center"
                                >
                                  <span
                                    style={{
                                      display: "inline-block",
                                      minWidth: 22,
                                      padding: "2px 8px",
                                      borderRadius: 8,
                                      background: i ? "#ebebeb" : "#f1f1f1",
                                      color: "#616161",
                                      fontSize: 12,
                                      lineHeight: "16px",
                                      fontWeight: 600,
                                      textAlign: "center",
                                    }}
                                  >
                                    {joiner}
                                  </span>
                                  <div style={{ minWidth: 0 }}>
                                    <div
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: 6,
                                        minWidth: 0,
                                      }}
                                    >
                                      {/* One line, cut with "…" when too long. */}
                                      <span
                                        title={`${FILTER_LABEL[c.type]}${summary ? ` · ${summary}` : ""}`}
                                        style={{
                                          display: "block",
                                          flex: "0 1 auto",
                                          minWidth: 0,
                                          overflow: "hidden",
                                          textOverflow: "ellipsis",
                                          whiteSpace: "nowrap",
                                          fontSize: 13,
                                          lineHeight: "20px",
                                          color: "#303030",
                                        }}
                                      >
                                        <span style={{ fontWeight: 650 }}>
                                          {FILTER_LABEL[c.type]}
                                        </span>
                                        {summary ? (
                                          <span style={{ color: "#616161" }}>
                                            {` · ${summary}`}
                                          </span>
                                        ) : null}
                                      </span>
                                      {conditionIncomplete(c) ? (
                                        <s-badge tone="warning">
                                          Incomplete
                                        </s-badge>
                                      ) : null}
                                    </div>
                                    {warning ? (
                                      <s-text tone="caution">{warning}</s-text>
                                    ) : null}
                                  </div>
                                  <s-button
                                    variant="tertiary"
                                    onClick={() => editFilterDraft(c, i)}
                                  >
                                    Edit
                                  </s-button>
                                  <s-button
                                    variant="tertiary"
                                    icon="x"
                                    accessibilityLabel={`Remove ${FILTER_LABEL[c.type]}`}
                                    onClick={() =>
                                      set(
                                        "conditions",
                                        f.conditions.filter((_, j) => j !== i),
                                      )
                                    }
                                  />
                                </s-grid>
                              </div>
                            );
                          })}
                        </s-box>
                      ) : null}
                      <s-stack direction="inline">
                        <s-button
                          variant={
                            f.conditions.length ? "secondary" : "primary"
                          }
                          icon="plus"
                          onClick={() => {
                            setFilterTab("All");
                            setFilterFind(false);
                            setFilterQuery("");
                            open("filter-modal");
                          }}
                        >
                          Add filter
                        </s-button>
                      </s-stack>
                    </s-stack>
                  ) : null}

                  {/* Reach: recent orders these markets and filters would match (only with filters). */}
                  {f.audience !== "FILTER" ? null : f.conditions.some(
                      conditionIncomplete,
                    ) ? (
                    <s-box
                      background="subdued"
                      borderRadius="base"
                      padding="base"
                    >
                      <s-text color="subdued">
                        Finish setting up your filters to estimate Reach.
                      </s-text>
                    </s-box>
                  ) : (
                  <s-box background="subdued" borderRadius="base" padding="base">
                    <s-stack gap="small">
                      <s-stack
                        direction="inline"
                        gap="small-200"
                        alignItems="center"
                      >
                        <s-icon type="chart-vertical" />
                        <s-text type="strong">Reach</s-text>
                      </s-stack>
                      {reachFetcher.data === undefined ? (
                        <s-spinner accessibilityLabel="Working out reach" />
                      ) : reach ? (
                        <s-stack
                          direction="inline"
                          gap="small"
                          alignItems="center"
                        >
                          <ReachRing
                            pct={
                              reach.total
                                ? (reach.matched / reach.total) * 100
                                : null
                            }
                          />
                          <s-text color="subdued">
                            {reach.total
                              ? `${reach.matched} of ${reach.total} orders from ${shortDate(reach.since)} to ${shortDate(reach.until)} would see it`
                              : `No orders from ${shortDate(reach.since)} to ${shortDate(reach.until)} yet`}
                          </s-text>
                        </s-stack>
                      ) : (
                        <s-text color="subdued">
                          Reach isn&apos;t available right now.
                        </s-text>
                      )}
                    </s-stack>
                  </s-box>
                  )}
                </s-stack>
              </SectionCard>

              {/* The rest of the setup opens once a placement is chosen. */}
              {ready ? (
                <>
                    <>
                      {/* Products and content (like the reference) */}
                      <SectionCard
                        icon="product"
                        heading="Products and content"
                        description="Pick products yourself, or add a source that picks them automatically."
                        tipId="offer-tip"
                        tip="The first product that isn't already in the order is offered first. Drag products to reorder."
                      >
                        <s-stack gap="base">
                          {!f.rules.some((r) => r.rule === "RELATED") ? (
                            <s-box
                              border="base"
                              borderRadius="large"
                              padding="small base"
                            >
                              <s-grid
                                gridTemplateColumns="auto minmax(0, 1fr) auto"
                                gap="base"
                                alignItems="center"
                              >
                                <SourceTile icon="product-reference" auto />
                                <s-stack gap="none">
                                  <s-stack
                                    direction="inline"
                                    gap="small-200"
                                    alignItems="center"
                                  >
                                    <s-text type="strong">
                                      Related Products
                                    </s-text>
                                    <s-badge tone="success">Recommended</s-badge>
                                  </s-stack>
                                  <s-text color="subdued">
                                    Similar items, from Search &amp; Discovery
                                  </s-text>
                                </s-stack>
                                <button
                                  type="button"
                                  className="pc-btn"
                                  onClick={() => openRelatedSource("RELATED")}
                                >
                                  Use it
                                </button>
                              </s-grid>
                            </s-box>
                          ) : null}
                          <s-stack direction="inline" gap="small-200">
                            <button
                              type="button"
                              className="pc-btn"
                              onClick={startGroup}
                            >
                              <s-icon type="product" size="small" />
                              Products
                            </button>
                            <button
                              type="button"
                              className="pc-btn"
                              onClick={() => {
                                setSourceView("MAIN");
                                open("source-modal");
                              }}
                            >
                              <s-icon type="layout-section" size="small" />
                              Source
                            </button>
                            <button
                              type="button"
                              className="pc-btn"
                              disabled={f.content.length >= MAX_CONTENT_BLOCKS}
                              onClick={() => editContent(null)}
                            >
                              <s-icon type="layout-block" size="small" />
                              Content block
                            </button>
                          </s-stack>
                          {f.content.map((id, i) => {
                            const saved = blocksById.get(id);
                            if (!saved) return null;
                            const b = saved.block;
                            const title = saved.name || TEMPLATE_BY_TYPE[b.type].title;
                            return (
                              <s-box
                                key={`content-${i}`}
                                border="base"
                                borderRadius="base"
                                padding="small"
                              >
                                <s-grid
                                  gridTemplateColumns="auto minmax(0, 1fr) auto auto auto auto"
                                  gap="small"
                                  alignItems="center"
                                >
                                  <BlockTile type={b.type} />
                                  <s-stack gap="none">
                                    <s-stack
                                      direction="inline"
                                      gap="small-200"
                                      alignItems="center"
                                    >
                                      <s-text type="strong">{title}</s-text>
                                      {saved.status === "DRAFT" ? (
                                        <s-badge>Draft</s-badge>
                                      ) : null}
                                    </s-stack>
                                    <s-text color="subdued">
                                      {TEMPLATE_BY_TYPE[b.type].title}
                                      {saved.usedBy > 1
                                        ? ` · used by ${saved.usedBy} strategies`
                                        : ""}
                                      {" · "}
                                      {blockSummary(b)}
                                    </s-text>
                                  </s-stack>
                                  <s-button
                                    variant="tertiary"
                                    icon="arrow-up"
                                    accessibilityLabel={`Move ${title} up`}
                                    disabled={i === 0}
                                    onClick={() => moveContent(i, -1)}
                                  />
                                  <s-button
                                    variant="tertiary"
                                    icon="arrow-down"
                                    accessibilityLabel={`Move ${title} down`}
                                    disabled={i === f.content.length - 1}
                                    onClick={() => moveContent(i, 1)}
                                  />
                                  <s-button onClick={() => editContent(i)}>
                                    Edit
                                  </s-button>
                                  <s-button
                                    variant="tertiary"
                                    icon="delete"
                                    accessibilityLabel={`Remove ${title}`}
                                    onClick={() =>
                                      set(
                                        "content",
                                        f.content.filter((_, j) => j !== i),
                                      )
                                    }
                                  />
                                </s-grid>
                              </s-box>
                            );
                          })}
                          {f.modules.map((m, i) =>
                            m.kind === "GROUP" ? (
                              // The group's products show as one block, where its first product is.
                              i ===
                              f.modules.findIndex((x) => x.kind === "GROUP") ? (
                                <s-box
                                  key="group-block"
                                  border="base"
                                  borderRadius="base"
                                  padding="small"
                                >
                                  <s-grid
                                    gridTemplateColumns="auto minmax(0, 1fr) auto"
                                    gap="small"
                                    alignItems="center"
                                  >
                                    <span
                                      aria-hidden="true"
                                      style={{ display: "flex", alignItems: "center" }}
                                    >
                                      {[
                                        ...groupModules.slice(0, 3),
                                        ...(groupModules.length > 3 ? [null] : []),
                                      ].map((g, j) => (
                                        <span
                                          key={g?.productId ?? "more"}
                                          style={{
                                            position: "relative",
                                            zIndex: 4 - j,
                                            width: 32,
                                            height: 32,
                                            marginLeft: j ? -10 : 0,
                                            borderRadius: 8,
                                            border: "2px solid #fff",
                                            boxShadow: "0 0 0 1px #e3e3e3",
                                            background: "#f1f1f1",
                                            overflow: "hidden",
                                            display: "grid",
                                            placeItems: "center",
                                            fontSize: 12,
                                            fontWeight: 600,
                                            color: "#616161",
                                          }}
                                        >
                                          {g === null ? (
                                            `+${groupModules.length - 3}`
                                          ) : g.image ? (
                                            <img
                                              src={g.image}
                                              alt=""
                                              style={{
                                                width: "100%",
                                                height: "100%",
                                                objectFit: "cover",
                                              }}
                                            />
                                          ) : (
                                            <s-icon type="product" size="small" />
                                          )}
                                        </span>
                                      ))}
                                    </span>
                                    <s-stack gap="none">
                                      <s-text type="strong">
                                        Group of Products
                                      </s-text>
                                      <s-text color="subdued">
                                        {groupModules.length}{" "}
                                        {groupModules.length === 1
                                          ? "product"
                                          : "products"}
                                      </s-text>
                                    </s-stack>
                                    <s-stack direction="inline" gap="none">
                                      <s-button
                                        variant="tertiary"
                                        icon="menu-horizontal"
                                        accessibilityLabel="Group of Products actions"
                                        commandFor="group-menu"
                                      />
                                      <s-menu
                                        id="group-menu"
                                        accessibilityLabel="Group of Products actions"
                                      >
                                        <s-button
                                          icon="edit"
                                          onClick={() => openGroup(groupModules)}
                                        >
                                          Edit
                                        </s-button>
                                        <s-button
                                          icon="delete"
                                          tone="critical"
                                          onClick={() =>
                                            set(
                                              "modules",
                                              f.modules.filter(
                                                (x) => x.kind !== "GROUP",
                                              ),
                                            )
                                          }
                                        >
                                          Remove
                                        </s-button>
                                      </s-menu>
                                    </s-stack>
                                  </s-grid>
                                </s-box>
                              ) : null
                            ) : (
                            // Plain div: native drag and drop doesn't start on web components. Arrow keys move it too.
                            <div
                              key={m.productId}
                              draggable
                              role="button"
                              aria-roledescription="draggable item"
                              tabIndex={0}
                              aria-label={`${m.title}. Use the up and down arrow keys to move it.`}
                              style={{
                                cursor: dragModule === i ? "grabbing" : "grab",
                              }}
                              onKeyDown={(e) => {
                                if (
                                  e.target !== e.currentTarget ||
                                  (e.key !== "ArrowUp" && e.key !== "ArrowDown")
                                )
                                  return;
                                e.preventDefault();
                                moveModule(
                                  i,
                                  e.key === "ArrowUp" ? i - 1 : i + 1,
                                );
                              }}
                              onDragStart={(e) => {
                                e.dataTransfer.effectAllowed = "move";
                                e.dataTransfer.setData(
                                  "text/plain",
                                  m.productId,
                                );
                                setDragModule(i);
                              }}
                              onDragEnter={() => {
                                if (dragModule === null || dragModule === i)
                                  return;
                                moveModule(dragModule, i);
                                setDragModule(i);
                              }}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={(e) => e.preventDefault()}
                              onDragEnd={() => setDragModule(null)}
                            >
                              <s-box
                                border="base"
                                borderRadius="base"
                                padding="small"
                                background={
                                  dragModule === i ? "subdued" : undefined
                                }
                              >
                                <s-grid
                                  gridTemplateColumns="auto auto minmax(0, 1fr) auto auto"
                                  gap="small"
                                  alignItems="center"
                                >
                                  <s-icon type="drag-handle" tone="neutral" />
                                  {m.image ? (
                                    <s-thumbnail
                                      src={m.image}
                                      alt=""
                                      size="small"
                                    />
                                  ) : (
                                    <s-icon type="discount" />
                                  )}
                                  <s-stack gap="none">
                                    <s-stack
                                      direction="inline"
                                      gap="small-200"
                                      alignItems="center"
                                    >
                                      <s-text type="strong">
                                        {MODULE_LABEL[m.kind ?? "SINGLE"]}
                                      </s-text>
                                      <s-badge tone="success">Active</s-badge>
                                    </s-stack>
                                    <s-text color="subdued">
                                      {m.source
                                        ? `${m.title} · from ${m.source}`
                                        : m.title}
                                    </s-text>
                                  </s-stack>
                                  <s-button
                                    onClick={() => open(`configure-${i}`)}
                                  >
                                    Configure
                                  </s-button>
                                  <s-button
                                    variant="tertiary"
                                    icon="delete"
                                    accessibilityLabel={`Remove ${m.title}`}
                                    onClick={() =>
                                      set(
                                        "modules",
                                        f.modules.filter((_, j) => j !== i),
                                      )
                                    }
                                  />
                                  <AppDialog
                                    id={`configure-${i}`}
                                    heading={MODULE_LABEL[m.kind ?? "SINGLE"]}
                                    footer={
                                      <button
                                        type="button"
                                        className="ap-btn primary"
                                        onClick={() => close(`configure-${i}`)}
                                      >
                                        Done
                                      </button>
                                    }
                                  >
                                    <s-stack gap="base">
                                      <s-stack
                                        direction="inline"
                                        gap="base"
                                        alignItems="center"
                                      >
                                        {m.image ? (
                                          <s-thumbnail
                                            src={m.image}
                                            alt=""
                                            size="base"
                                          />
                                        ) : null}
                                        <s-stack gap="none">
                                          <s-text type="strong">
                                            {m.title}
                                          </s-text>
                                          {m.price ? (
                                            <s-text color="subdued">
                                              {money(m.price)}
                                            </s-text>
                                          ) : null}
                                        </s-stack>
                                      </s-stack>
                                      <s-stack direction="inline">
                                        <s-button
                                          onClick={() =>
                                            pickProducts(
                                              i,
                                              m.kind === "MIX_MATCH" ||
                                                m.kind === "GROUP"
                                                ? m.kind
                                                : "SINGLE",
                                            )
                                          }
                                        >
                                          Change product
                                        </s-button>
                                      </s-stack>
                                      <s-divider />
                                      <s-text color="subdued">
                                        Texts for this strategy
                                      </s-text>
                                      <s-text-field
                                        label="Headline"
                                        value={f.headline}
                                        maxLength={160}
                                        onInput={(e) =>
                                          set("headline", e.currentTarget.value)
                                        }
                                      />
                                      <s-text-area
                                        label="Description"
                                        rows={2}
                                        value={f.description}
                                        maxLength={300}
                                        onInput={(e) =>
                                          set(
                                            "description",
                                            e.currentTarget.value,
                                          )
                                        }
                                      />
                                      <s-text-field
                                        label="Button text"
                                        value={f.buttonText}
                                        maxLength={40}
                                        onInput={(e) =>
                                          set(
                                            "buttonText",
                                            e.currentTarget.value,
                                          )
                                        }
                                      />
                                    </s-stack>
                                  </AppDialog>
                                </s-grid>
                              </s-box>
                            </div>
                            ),
                          )}
                          {f.rules.map((r) => (
                            <s-box
                              key={r.rule}
                              border="base"
                              borderRadius="base"
                              padding="small"
                            >
                              <s-grid
                                gridTemplateColumns="auto minmax(0, 1fr) auto auto"
                                gap="small"
                                alignItems="center"
                              >
                                <s-icon type="wand" />
                                <s-stack gap="none">
                                  <s-stack
                                    direction="inline"
                                    gap="small-200"
                                    alignItems="center"
                                  >
                                    <s-text type="strong">
                                      {RULE_LABEL[r.rule]}
                                    </s-text>
                                    {kindWarning(r.rule, f.placements) ? (
                                      <s-badge tone="warning">
                                        Not on these placements
                                      </s-badge>
                                    ) : (
                                      <s-badge tone="success">Active</s-badge>
                                    )}
                                  </s-stack>
                                  <s-text color="subdued">
                                    {ruleSummary(r)} · picked for each order
                                  </s-text>
                                </s-stack>
                                {r.rule === "CART" ? (
                                  <s-button onClick={openCartSource}>Edit</s-button>
                                ) : r.rule === "RECENT" ? (
                                  <s-button onClick={openRecentSource}>Edit</s-button>
                                ) : r.rule === "RELATED" ||
                                  r.rule === "COMPLEMENTARY" ? (
                                  <s-button
                                    onClick={() =>
                                      openRelatedSource(
                                        r.rule as "RELATED" | "COMPLEMENTARY",
                                      )
                                    }
                                  >
                                    Edit
                                  </s-button>
                                ) : r.rule === "LIVE_COLLECTION" ||
                                  r.rule === "LIVE_SEARCH" ? (
                                  <s-button
                                    onClick={() =>
                                      openSource(r.rule as SourceDraft["rule"])
                                    }
                                  >
                                    Edit
                                  </s-button>
                                ) : r.rule === "SKU_SIMILAR" ||
                                  r.rule === "SKU_MATCH" ? (
                                  <s-button
                                    onClick={() =>
                                      openSkuSource(
                                        r.rule as "SKU_SIMILAR" | "SKU_MATCH",
                                      )
                                    }
                                  >
                                    Edit
                                  </s-button>
                                ) : r.rule === "METAFIELD" ? (
                                  <s-button onClick={openMetafieldPicker}>
                                    Edit
                                  </s-button>
                                ) : r.rule === "SAME" ? (
                                  <s-button
                                    onClick={() => {
                                      setRuleDraft({
                                        rule: r.rule,
                                        match: r.match ?? "VENDOR",
                                        metafield: r.metafield ?? "",
                                      });
                                      open("rule-modal");
                                    }}
                                  >
                                    Configure
                                  </s-button>
                                ) : (
                                  <span />
                                )}
                                <s-button
                                  variant="tertiary"
                                  icon="delete"
                                  accessibilityLabel={`Remove ${RULE_LABEL[r.rule]}`}
                                  onClick={() =>
                                    set(
                                      "rules",
                                      f.rules.filter((x) => x.rule !== r.rule),
                                    )
                                  }
                                />
                              </s-grid>
                            </s-box>
                          ))}
                          {!f.modules.length && !f.rules.length ? (
                            <s-box
                              border="base"
                              borderStyle="dashed"
                              borderRadius="base"
                              padding="large-300 large"
                            >
                              <s-stack gap="small" alignItems="center">
                                <span
                                  aria-hidden="true"
                                  style={{ fontSize: 56, lineHeight: 1 }}
                                >
                                  🎨
                                </span>
                                <s-text type="strong">
                                  No products yet
                                </s-text>
                                <div style={{ textAlign: "center" }}>
                                  <s-paragraph color="subdued">
                                    Pick products, or add a source that picks
                                    them for each order - a strategy with no
                                    products can&apos;t be published.
                                  </s-paragraph>
                                </div>
                              </s-stack>
                            </s-box>
                          ) : null}

                          {/* How products show: extra details on each product (all off = plain rows). */}
                          <s-divider />
                          <s-clickable
                            onClick={() => setShowHow((v) => !v)}
                            accessibilityLabel={`How products show: ${howSummary}`}
                          >
                            <s-grid
                              gridTemplateColumns="auto minmax(0, 1fr) auto auto"
                              gap="small"
                              alignItems="center"
                            >
                              <s-icon type="settings" />
                              <s-text>How products show</s-text>
                              <s-text color="subdued">{howSummary}</s-text>
                              <s-icon
                                type={showHow ? "chevron-up" : "chevron-down"}
                              />
                            </s-grid>
                          </s-clickable>
                          {showHow ? (
                            <s-stack gap="small">
                              <s-switch
                                label="Compare-at price"
                                details="Show the product's compare-at price struck through when it's higher."
                                checked={f.display.compareAt}
                                onChange={(e) =>
                                  set("display", {
                                    ...f.display,
                                    compareAt: e.currentTarget.checked,
                                  })
                                }
                              />
                              <s-switch
                                label="Product description"
                                details="One short line of the description under the title."
                                checked={f.display.description}
                                onChange={(e) =>
                                  set("display", {
                                    ...f.display,
                                    description: e.currentTarget.checked,
                                  })
                                }
                              />
                              <s-switch
                                label="Quantity selector"
                                details="Customers pick how many (1-10) before adding. The thank-you grid always has one."
                                checked={f.display.quantity}
                                onChange={(e) =>
                                  set("display", {
                                    ...f.display,
                                    quantity: e.currentTarget.checked,
                                  })
                                }
                              />
                            </s-stack>
                          ) : null}
                        </s-stack>
                      </SectionCard>

                      {/* Texts customers see */}
                      <Card
                        heading={
                          f.placements.some((p) =>
                            ["CHECKOUT", "CHECKBOX", "FREE_SHIPPING"].includes(
                              p,
                            ),
                          )
                            ? "Checkout Upsell text"
                            : "Upsell text"
                        }
                        description="The heading and subheading above the product list and the text on its Add buttons. Leave blank to use the default text."
                      >
                        <s-text-field
                          label="Heading"
                          placeholder="Don't miss out on our most loved"
                          maxLength={160}
                          suffix={`${f.headline.length}/160`}
                          details="One language: this text is shown to every customer as written."
                          value={f.headline}
                          onInput={(e) =>
                            set("headline", e.currentTarget.value)
                          }
                        />
                        <s-text-field
                          label="Subheading"
                          placeholder="Save up to 30% today!"
                          maxLength={160}
                          suffix={`${f.description.length}/160`}
                          details="Optional. One line under the heading. Leave blank for none."
                          value={f.description}
                          onInput={(e) =>
                            set("description", e.currentTarget.value)
                          }
                        />
                        <s-text-field
                          label="Button text"
                          placeholder="Add"
                          maxLength={40}
                          suffix={`${f.buttonText.length}/40`}
                          value={f.buttonText}
                          onInput={(e) =>
                            set("buttonText", e.currentTarget.value)
                          }
                        />
                      </Card>

                      {/* Discount (like the reference: summary pills, Edit, delete) */}
                      {(() => {
                        const has =
                          f.discountType === "BUY_X_GET_Y" ||
                          f.discountValue > 0;
                        const summary = discountSummary(f, money);
                        const capital = (s: string) =>
                          s.charAt(0).toUpperCase() + s.slice(1);
                        // The Discount pill: the amount without "off".
                        const value = !has
                          ? "None"
                          : f.discountType === "PERCENTAGE"
                            ? `${f.discountValue}%`
                            : f.discountType === "FIXED_AMOUNT"
                              ? money(f.discountValue)
                              : capital(summary);
                        // Only these become a checkout discount code that can combine.
                        const combines =
                          has &&
                          (f.discountType === "PERCENTAGE" ||
                            f.discountType === "FIXED_AMOUNT");
                        const kinds = [
                          f.combineProduct ? "product" : "",
                          f.combineOrder ? "order" : "",
                          f.combineShipping ? "shipping" : "",
                        ].filter(Boolean);
                        const combinesText = !kinds.length
                          ? "Doesn't combine with other discounts"
                          : `Combines with ${
                              kinds.length === 1
                                ? kinds[0]
                                : `${kinds.slice(0, -1).join(", ")} and ${kinds[kinds.length - 1]}`
                            } discounts`;
                        return (
                          <SectionCard
                            icon="discount"
                            heading="Strategy discount"
                            description="Offer a unique discount if customers add products from this strategy."
                            inset
                            badge={
                              has ? (
                                <s-badge tone="success">
                                  {capital(summary)}
                                </s-badge>
                              ) : null
                            }
                          >
                            {/* No discount yet: just "Add discount" (like the reference). */}
                            {!has && !f.discountCode ? (
                              <s-stack direction="inline">
                                <button
                                  type="button"
                                  className="pc-btn"
                                  onClick={openDiscount}
                                >
                                  <s-icon type="discount" size="small" />
                                  Add discount
                                </button>
                              </s-stack>
                            ) : (
                            <s-stack gap="small">
                              <s-grid
                                gridTemplateColumns="minmax(0, 1fr) minmax(0, 1fr) auto"
                                gap="base"
                                alignItems="center"
                              >
                                <s-stack gap="small-300">
                                  <s-text color="subdued">Discount</s-text>
                                  <s-stack direction="inline">
                                    <s-badge>{value}</s-badge>
                                  </s-stack>
                                </s-stack>
                                <s-stack gap="small-300">
                                  <s-text color="subdued">Code</s-text>
                                  <s-stack direction="inline">
                                    <s-badge>{f.discountCode || "No code"}</s-badge>
                                  </s-stack>
                                </s-stack>
                                <s-stack
                                  direction="inline"
                                  gap="small-200"
                                  alignItems="center"
                                >
                                  <s-button
                                    onClick={openDiscount}
                                  >
                                    Edit
                                  </s-button>
                                  <s-button
                                    variant="tertiary"
                                    icon="delete"
                                    accessibilityLabel="Remove discount"
                                    onClick={() =>
                                      setF((p) => ({
                                        ...p,
                                        discountType: "PERCENTAGE",
                                        discountValue: 0,
                                        discountCode: "",
                                      }))
                                    }
                                  />
                                </s-stack>
                              </s-grid>
                              {combines ? (
                                <s-stack direction="inline">
                                  <s-badge>{combinesText}</s-badge>
                                </s-stack>
                              ) : null}
                            </s-stack>
                            )}
                          </SectionCard>
                        );
                      })()}

                      <Card
                        heading="Quantity Limits"
                        description="Limit how many discounted products customers can add from this strategy."
                      >
                        <s-number-field
                          label="Maximum quantity per order"
                          min={1}
                          max={99}
                          value={
                            f.maxQuantity == null ? "" : String(f.maxQuantity)
                          }
                          placeholder="No limit"
                          onInput={(e) => {
                            const n = Math.round(Number(e.currentTarget.value));
                            set("maxQuantity", n > 0 ? n : null);
                          }}
                        />
                        <s-text color="subdued">
                          {f.maxQuantity
                            ? `Customers can add up to ${f.maxQuantity} ${f.maxQuantity === 1 ? "product" : "products"} from this strategy${pct ? ` with the ${pct}% discount` : ""}.`
                            : "No limit."}
                        </s-text>
                        {f.maxQuantity != null ? (
                          <s-stack direction="inline">
                            <s-button
                              variant="tertiary"
                              onClick={() => set("maxQuantity", null)}
                            >
                              Remove quantity limit
                            </s-button>
                          </s-stack>
                        ) : null}
                      </Card>

                      <Card
                        heading="Product Offer Behavior"
                        tip="What a customer sees once every product here has been offered."
                        tipId="behavior-tip"
                        description="Define what happens after showing all products in this strategy."
                      >
                        <s-choice-list
                          label="Behavior"
                          labelAccessibilityVisibility="exclusive"
                          values={[f.offerBehavior]}
                          onChange={(e) =>
                            set(
                              "offerBehavior",
                              ((
                                e.currentTarget as unknown as {
                                  values: string[];
                                }
                              ).values[0] ??
                                "RESHOW") as StrategyForm["offerBehavior"],
                            )
                          }
                        >
                          <s-choice value="RESHOW">
                            Re-show products <s-badge>Recommended</s-badge>
                            <s-text slot="details">
                              Continue showing products after all products have
                              been shown once.
                            </s-text>
                          </s-choice>
                          <s-choice value="FALLBACK">
                            Use fallback strategy
                            <s-text slot="details">
                              Use fallback strategy products after all products
                              have been shown once.
                            </s-text>
                          </s-choice>
                          <s-choice value="NONE">
                            Don&apos;t show any
                            <s-text slot="details">
                              After all products have been shown once,
                              don&apos;t show any offers.
                            </s-text>
                          </s-choice>
                        </s-choice-list>
                        {f.offerBehavior === "FALLBACK" ? (
                          <s-select
                            label="Fallback strategy"
                            value={f.fallbackOfferId}
                            onChange={(e) =>
                              set("fallbackOfferId", e.currentTarget.value)
                            }
                          >
                            <s-option value="">Choose a strategy</s-option>
                            {d.others.map((o) => (
                              <s-option key={o.id} value={o.id}>
                                {`${o.title} (${(STATUS_LABEL[o.status as Status] ?? o.status).toLowerCase()})`}
                              </s-option>
                            ))}
                          </s-select>
                        ) : null}
                      </Card>
                    </>

                    <>
                      {/* Before you publish */}
                      <s-section>
                        <s-stack gap="small">
                          <s-text type="strong">Before you publish</s-text>
                          {issues.length ? (
                            issues.map((i) => (
                              <s-stack
                                direction="inline"
                                gap="small"
                                alignItems="center"
                                key={i}
                              >
                                <s-badge tone="critical">Fix</s-badge>
                                <s-text>{i}</s-text>
                              </s-stack>
                            ))
                          ) : (
                            <s-stack
                              direction="inline"
                              gap="small"
                              alignItems="center"
                            >
                              <s-badge tone="success">Ready</s-badge>
                              <s-text>
                                {onCheckout
                                  ? "This strategy will show on your selected placements. For checkout placements, add the Amplio checkout blocks (upsell, checkbox, free shipping) in the checkout editor (checkout steps need Shopify Plus)."
                                  : "This strategy will show on your selected placements."}
                              </s-text>
                            </s-stack>
                          )}
                        </s-stack>
                      </s-section>

                      {/* Schedule ("Set start date" in the Status block scrolls here) */}
                      <div id="strategy-schedule" />
                      <Card
                        heading="Schedule"
                        description="Leave these empty to go live as soon as you save."
                      >
                        {(
                          [
                            {
                              label: "Goes live",
                              date: "startDate",
                              time: "startTime",
                              required: f.status === "SCHEDULED",
                            },
                            {
                              label: "Turns off",
                              date: "endDate",
                              time: "endTime",
                              required: false,
                            },
                          ] as const
                        ).map((row) => (
                          <s-stack gap="small-300" key={row.label}>
                            <s-text type="strong">
                              {row.label}
                              {row.required ? (
                                <s-text tone="critical"> *</s-text>
                              ) : null}
                            </s-text>
                            <s-query-container>
                              <s-grid
                                gridTemplateColumns="@container (inline-size > 560px) 1fr 140px 1.3fr auto, 1fr auto"
                                gap="small"
                                alignItems="center"
                              >
                                <DateField
                                  id={`schedule-${row.date}`}
                                  label={`${row.label} date`}
                                  labelHidden
                                  value={f[row.date]}
                                  onChange={(v) => set(row.date, v)}
                                />
                                <s-select
                                  label={`${row.label} time`}
                                  labelAccessibilityVisibility="exclusive"
                                  icon="clock"
                                  value={f[row.time]}
                                  onChange={(e) =>
                                    set(row.time, e.currentTarget.value)
                                  }
                                >
                                  <s-option value="">--:--</s-option>
                                  {(TIMES.includes(f[row.time]) || !f[row.time]
                                    ? TIMES
                                    : [...TIMES, f[row.time]].sort()
                                  ).map((t) => (
                                    <s-option key={t} value={t}>
                                      {time12(t)}
                                    </s-option>
                                  ))}
                                </s-select>
                                <s-select
                                  label="Time zone"
                                  labelAccessibilityVisibility="exclusive"
                                  value={f.tz}
                                  onChange={(e) =>
                                    set("tz", e.currentTarget.value)
                                  }
                                >
                                  {zones.map((z) => (
                                    <s-option key={z} value={z}>
                                      {z === f.tz || z === d.shopTz
                                        ? zoneLabel(z)
                                        : z}
                                    </s-option>
                                  ))}
                                </s-select>
                                <s-button
                                  variant="tertiary"
                                  icon="x"
                                  accessibilityLabel={`Clear ${row.label}`}
                                  onClick={() =>
                                    setF((p) => ({
                                      ...p,
                                      [row.date]: "",
                                      [row.time]: "",
                                    }))
                                  }
                                />
                              </s-grid>
                            </s-query-container>
                          </s-stack>
                        ))}
                        <s-text color="subdued">
                          Saving with a future go-live time sets the strategy to
                          Scheduled - it won&apos;t show offers until then. When
                          the end time passes, it&apos;s paused automatically
                          (reactivate or reschedule any time).
                        </s-text>
                      </Card>

                      <s-stack alignItems="center" gap="small-300">
                        <s-button
                          variant="tertiary"
                          icon={showAdvanced ? "chevron-up" : "chevron-down"}
                          onClick={() => setShowAdvanced((v) => !v)}
                        >
                          {showAdvanced ? "Hide" : "Show"} Advanced Strategy
                          Settings
                        </s-button>
                        <s-text color="subdued">
                          These advanced settings let you further customize the
                          strategy.
                        </s-text>
                      </s-stack>

                      {showAdvanced ? (
                        <Card
                          heading="One-Click Upsell Settings"
                          description="Customize the appearance and behavior of your one-click upsell offers"
                        >
                          <s-divider />
                          <s-number-field
                            label="Countdown Timer: limited time offer duration (minutes)"
                            min={0}
                            max={120}
                            value={
                              f.countdownMinutes == null
                                ? ""
                                : String(f.countdownMinutes)
                            }
                            placeholder="No timer"
                            onInput={(e) => {
                              const n = Math.round(
                                Number(e.currentTarget.value),
                              );
                              set("countdownMinutes", n > 0 ? n : null);
                            }}
                          />
                          <s-choice-list
                            label="Product Selection"
                            values={[f.productSelection]}
                            onChange={(e) =>
                              set(
                                "productSelection",
                                (
                                  e.currentTarget as unknown as {
                                    values: string[];
                                  }
                                ).values[0] === "GRID"
                                  ? "GRID"
                                  : "FIRST",
                              )
                            }
                          >
                            <s-choice value="FIRST">
                              Highlight the first offer (Recommended)
                              <s-text slot="details">
                                Customers can only add one product at a time
                              </s-text>
                            </s-choice>
                            <s-choice value="GRID">
                              Show all products in a grid
                              <s-text slot="details">
                                Customers can add multiple products and adjust
                                quantities
                              </s-text>
                            </s-choice>
                          </s-choice-list>
                          <s-divider />
                          <s-choice-list
                            label="Free Shipping Product Selection"
                            values={[f.freeShippingPick]}
                            onChange={(e) =>
                              set(
                                "freeShippingPick",
                                (
                                  e.currentTarget as unknown as {
                                    values: string[];
                                  }
                                ).values[0] === "SELECTED"
                                  ? "SELECTED"
                                  : "ANY",
                              )
                            }
                          >
                            <s-choice value="SELECTED">
                              Only selected products
                              <s-text slot="details">
                                Only show products you have explicitly
                                configured in modules
                              </s-text>
                            </s-choice>
                            <s-choice value="ANY">
                              Any product (Recommended)
                              <s-text slot="details">
                                Automatically find the best product to fill the
                                remaining amount for free shipping
                              </s-text>
                            </s-choice>
                          </s-choice-list>
                        </Card>
                      ) : null}
                    </>
                </>
              ) : (
                <s-box padding="base" background="subdued" borderRadius="base">
                  <s-text color="subdued">
                    Choose a placement above to set
                    up the rest of this strategy.
                  </s-text>
                </s-box>
              )}

              <s-stack alignItems="center" gap="small-300">
                <s-button
                  variant="tertiary"
                  icon={showGlobal ? "chevron-up" : "chevron-down"}
                  onClick={() => setShowGlobal((v) => !v)}
                >
                  {showGlobal ? "Hide" : "Show"} Global Settings
                </s-button>
                <s-text color="subdued">
                  These settings apply across all strategies. You only need to
                  configure them once.
                </s-text>
              </s-stack>

              {showGlobal ? (
                <>
                  <Card
                    heading="Post-Purchase Discounts"
                    description="Set up discounts that will be applied to products when customers add them to their orders."
                  >
                    <s-stack direction="inline" gap="small">
                      <s-button
                        variant="primary"
                        icon="discount"
                        onClick={() => open("global-discount-modal")}
                      >
                        Set global discount
                      </s-button>
                      <s-button
                        variant="tertiary"
                        onClick={() => open("product-discounts-modal")}
                      >
                        Manage specific products
                      </s-button>
                    </s-stack>
                    <s-text color="subdued">
                      {d.globals.productDiscounts.length
                        ? `${d.globals.productDiscounts.length} product-specific ${d.globals.productDiscounts.length === 1 ? "discount" : "discounts"} configured`
                        : "No product-specific discounts configured"}
                    </s-text>
                    <s-text color="subdued">
                      Current global discount:{" "}
                      {d.globals.globalDiscount
                        ? `${d.globals.globalDiscount}%`
                        : "-"}
                    </s-text>
                  </Card>

                  <Card
                    heading="Hidden Products"
                    description="Identify any products that should never be available for upselling."
                  >
                    <s-stack direction="inline">
                      <s-button
                        variant="primary"
                        icon="hide"
                        onClick={hideProducts}
                      >
                        Hide products
                      </s-button>
                    </s-stack>
                    <s-text color="subdued">
                      {d.globals.hidden.length}{" "}
                      {d.globals.hidden.length === 1 ? "product" : "products"}{" "}
                      currently hidden from being upsold
                    </s-text>
                  </Card>
                </>
              ) : null}
            </s-stack>

            {/* Right column: Status, then the preview. Stretches to the row so the preview can stick. */}
            <div
              style={{
                alignSelf: "stretch",
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              {/* Status (like the reference) */}
              <s-stack gap="small">
                <s-stack
                  direction="inline"
                  justifyContent="space-between"
                  alignItems="start"
                  gap="small"
                >
                  <s-stack gap="small-400">
                    <s-heading>Status</s-heading>
                    <s-text color="subdued">
                      Whether customers can see this strategy.
                    </s-text>
                  </s-stack>
                  <s-badge tone={STATUS_TONE[f.status]}>
                    {STATUS_LABEL[f.status]}
                  </s-badge>
                </s-stack>
                <s-section>
                  <s-stack gap="small">
                    <s-select
                      label="Status"
                      labelAccessibilityVisibility="exclusive"
                      value={f.status}
                      onChange={(e) =>
                        set("status", e.currentTarget.value as Status)
                      }
                    >
                      {STATUSES.map((s) => (
                        <s-option key={s} value={s}>
                          {STATUS_LABEL[s]}
                        </s-option>
                      ))}
                    </s-select>
                    <s-text color="subdued">{STATUS_HELP[f.status]}</s-text>
                    {ready ? (
                      <s-stack direction="inline">
                        <s-button
                          variant="tertiary"
                          icon="calendar"
                          onClick={() =>
                            document
                              .getElementById("strategy-schedule")
                              ?.scrollIntoView({
                                behavior: "smooth",
                                block: "start",
                              })
                          }
                        >
                          {f.startDate
                            ? `Starts ${new Date(`${f.startDate}T00:00:00`).toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" })}`
                            : "Set start date"}
                        </s-button>
                      </s-stack>
                    ) : null}
                  </s-stack>
                </s-section>
              </s-stack>

              {ready ? (
                // Stays in view while the settings scroll.
                <div style={{ position: "sticky", top: 16 }}>
                  <Preview
                    f={f}
                    blocks={contentBlocks
                      .filter((b) => b.status === "ACTIVE")
                      .map((b) => b.block)}
                    currency={d.currency}
                    samples={d.previewSamples}
                    variantTitles={d.variantTitles}
                    tab={tab}
                    setTab={setTab}
                    onCustomize={() => open("texts-modal")}
                  />
                </div>
              ) : (
                <s-box
                  padding="large-100"
                  background="subdued"
                  borderRadius="base"
                >
                  <s-paragraph color="subdued">
                    <span style={{ display: "block", textAlign: "center" }}>
                      Upsell preview will be available after selecting a
                      placement.
                    </span>
                  </s-paragraph>
                </s-box>
              )}
            </div>
          </s-grid>
        </s-query-container>
      </Form>

      {/* Preview → Customize: the texts customers see */}
      <AppDialog
        id="texts-modal"
        heading="Customize"
        footer={
          <button type="button" className="ap-btn primary" onClick={() => close("texts-modal")}>
            Done
          </button>
        }
      >
        <s-stack gap="base">
          <s-text-field
            label="Headline"
            value={f.headline}
            maxLength={160}
            onInput={(e) => set("headline", e.currentTarget.value)}
          />
          <s-text-area
            label="Description"
            rows={2}
            value={f.description}
            maxLength={300}
            onInput={(e) => set("description", e.currentTarget.value)}
          />
          <s-text-field
            label="Button text"
            value={f.buttonText}
            maxLength={40}
            onInput={(e) => set("buttonText", e.currentTarget.value)}
          />
        </s-stack>
      </AppDialog>

      {/* Strategy discount (Edit discount / guided "at"): the app's own popup, like the reference.
          A click on the backdrop or Esc cancels, like the ✕. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog
        id="strategy-discount-modal"
        className="ap-dialog"
        aria-labelledby="sd-heading"
        onCancel={(e) => {
          e.preventDefault();
          cancelDiscount();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) cancelDiscount();
        }}
      >
        <div className="ap-head">
          <h2 id="sd-heading" className="ap-heading">
            Strategy Discount
          </h2>
          <button
            type="button"
            className="ap-close"
            aria-label="Close"
            onClick={cancelDiscount}
          >
            <s-icon type="x" />
          </button>
        </div>
        <div className="ap-body">
          <div className="ap-pad">
            <s-stack gap="base">
              <s-choice-list
                label="Discount type"
                labelAccessibilityVisibility="exclusive"
                values={[f.discountType]}
                onChange={(e) => {
                  const t =
                    (e.currentTarget as unknown as { values: string[] })
                      .values[0] ?? "PERCENTAGE";
                  setF((p) => ({
                    ...p,
                    discountType: t,
                    discountValue: t === p.discountType ? p.discountValue : 0,
                  }));
                }}
              >
                <s-choice value="PERCENTAGE">Percentage off</s-choice>
                <s-choice value="FIXED_AMOUNT">Fixed amount off</s-choice>
                <s-choice value="SET_PRICE">Set price</s-choice>
                <s-choice value="BUY_X_GET_Y">Buy X, get Y</s-choice>
              </s-choice-list>

              {f.discountType === "PERCENTAGE" ? (
                <s-number-field
                  label="Discount percentage"
                  prefix="%"
                  min={0}
                  max={100}
                  value={String(f.discountValue)}
                  onInput={(e) =>
                    set(
                      "discountValue",
                      Math.max(
                        0,
                        Math.min(100, Number(e.currentTarget.value) || 0),
                      ),
                    )
                  }
                />
              ) : null}
              {f.discountType === "FIXED_AMOUNT" ? (
                <s-money-field
                  label={`Amount off (${d.currency})`}
                  min={0}
                  value={String(f.discountValue)}
                  onInput={(e) =>
                    set(
                      "discountValue",
                      Math.max(0, Number(e.currentTarget.value) || 0),
                    )
                  }
                />
              ) : null}
              {f.discountType === "SET_PRICE" ? (
                <s-money-field
                  label={`Price customers pay (${d.currency})`}
                  min={0}
                  value={String(f.discountValue)}
                  details="If the product already costs less, the lower price is used."
                  onInput={(e) =>
                    set(
                      "discountValue",
                      Math.max(0, Number(e.currentTarget.value) || 0),
                    )
                  }
                />
              ) : null}
              {f.discountType === "BUY_X_GET_Y" ? (
                <s-grid
                  gridTemplateColumns="minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)"
                  gap="small"
                >
                  <s-number-field
                    label="Buy"
                    min={1}
                    max={10}
                    value={String(f.buyQty)}
                    onInput={(e) =>
                      set(
                        "buyQty",
                        Math.max(1, Math.round(Number(e.currentTarget.value) || 1)),
                      )
                    }
                  />
                  <s-number-field
                    label="Get"
                    min={1}
                    max={10}
                    value={String(f.getQty)}
                    onInput={(e) =>
                      set(
                        "getQty",
                        Math.max(1, Math.round(Number(e.currentTarget.value) || 1)),
                      )
                    }
                  />
                  <s-number-field
                    label="At % off"
                    min={0}
                    max={100}
                    suffix="%"
                    value={String(f.getPercent)}
                    onInput={(e) =>
                      set(
                        "getPercent",
                        Math.max(
                          0,
                          Math.min(100, Number(e.currentTarget.value) || 0),
                        ),
                      )
                    }
                  />
                </s-grid>
              ) : null}

              {f.discountType === "PERCENTAGE" ||
              f.discountType === "FIXED_AMOUNT" ? (
                <>
                  <s-choice-list
                    label="If the product is already on sale"
                    values={[f.stackWithSale ? "STACK" : "ONCE"]}
                    onChange={(e) =>
                      set(
                        "stackWithSale",
                        (e.currentTarget as unknown as { values: string[] })
                          .values[0] === "STACK",
                      )
                    }
                  >
                    <s-choice value="STACK">
                      Give my discount on top of the sale
                    </s-choice>
                    <s-choice value="ONCE">Don&apos;t discount it twice</s-choice>
                  </s-choice-list>
                  <s-box padding="base" background="subdued" borderRadius="base">
                    <s-stack gap="small-200">
                      <s-text color="subdued">
                        Say a {money(100)} product is on sale for {money(60)}:
                      </s-text>
                      <s-stack direction="inline" justifyContent="space-between">
                        <s-text>On top of the sale</s-text>
                        <s-text type="strong">
                          {money(
                            discountedPrice(60, { ...f, stackWithSale: true }, 100),
                          )}
                        </s-text>
                      </s-stack>
                      <s-stack direction="inline" justifyContent="space-between">
                        <s-text>Not twice</s-text>
                        <s-text type="strong">
                          {money(
                            discountedPrice(
                              60,
                              { ...f, stackWithSale: false },
                              100,
                            ),
                          )}
                        </s-text>
                      </s-stack>
                    </s-stack>
                  </s-box>
                  {/* Only these two become a Shopify discount code (at checkout). */}
                  <s-choice-list
                    label="Combines with"
                    multiple
                    details="Applies to the discount code used at checkout."
                    values={[
                      ...(f.combineProduct ? ["PRODUCT"] : []),
                      ...(f.combineOrder ? ["ORDER"] : []),
                      ...(f.combineShipping ? ["SHIPPING"] : []),
                    ]}
                    onChange={(e) => {
                      const v = (e.currentTarget as unknown as { values: string[] })
                        .values;
                      setF((p) => ({
                        ...p,
                        combineProduct: v.includes("PRODUCT"),
                        combineOrder: v.includes("ORDER"),
                        combineShipping: v.includes("SHIPPING"),
                      }));
                    }}
                  >
                    <s-choice value="PRODUCT">Product discounts</s-choice>
                    <s-choice value="ORDER">Order discounts</s-choice>
                    <s-choice value="SHIPPING">Shipping discounts</s-choice>
                  </s-choice-list>
                </>
              ) : null}
              {f.discountType === "BUY_X_GET_Y" ? (
                <s-text color="subdued">
                  Customers pick the quantity on the one-click upsell. For every{" "}
                  {f.buyQty + f.getQty} they add, {f.getQty}{" "}
                  {f.getPercent >= 100 ? "are free" : `get ${f.getPercent}% off`}.
                </s-text>
              ) : null}

              <s-text-field
                label="Discount code"
                icon="discount"
                value={f.discountCode}
                details="The discount name customers will see in their cart"
                onInput={(e) =>
                  set(
                    "discountCode",
                    e.currentTarget.value.toUpperCase().replace(/\s+/g, ""),
                  )
                }
              />
              <s-stack direction="inline">
                <s-button
                  tone="critical"
                  onClick={() => {
                    setF((p) => ({
                      ...p,
                      discountType: "PERCENTAGE",
                      discountValue: 0,
                      discountCode: "",
                    }));
                    close("strategy-discount-modal");
                  }}
                >
                  Remove discount
                </s-button>
              </s-stack>
            </s-stack>
          </div>
        </div>
        <div className="ap-foot ap-ruled">
          <button type="button" className="ap-btn" onClick={cancelDiscount}>
            Cancel
          </button>
          <button
            type="button"
            className="ap-btn primary"
            onClick={() => close("strategy-discount-modal")}
          >
            Save
          </button>
        </div>
      </dialog>

      {/* Products → "Select products": the app's own picker (like the reference) */}
      <style>{DIALOG_CSS + MARKET_CSS + PICKER_CSS}</style>
      {/* A click on the backdrop closes it; Esc is the keyboard way (built into <dialog>). */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog
        id="product-picker-modal"
        className="ap-dialog pk-dialog"
        aria-labelledby="pk-heading"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        // Closed without Select (Cancel, X, Esc, a click outside): back to the group
        // popup when it came from there; a filter gets no change.
        onClose={(e) => {
          if (e.target !== e.currentTarget) return;
          setPickerOpen(false);
          if (pickerDone.current) return;
          if (pickerFor.current === "ADD") open("group-modal");
          if (pickerFor.current === "CART") open("cart-source-modal");
          if (pickerFor.current === "FILTER") {
            pickerResolve.current?.(null);
            pickerResolve.current = null;
          }
        }}
      >
        <div className="ap-head">
          <h2 id="pk-heading" className="ap-heading">
            {pickerSingle ? "Select product" : "Select products"}
          </h2>
          <button
            type="button"
            className="ap-close"
            aria-label="Close"
            onClick={() => close("product-picker-modal")}
          >
            <s-icon type="x" />
          </button>
        </div>
        {(() => {
          const results = pickerFetcher.data?.products ?? [];
          const loading = pickerFetcher.state === "loading";
          const failed = !!pickerFetcher.data?.error;
          // Selected tab: every ticked product, with fresh details when the search has them.
          const base: PickerItem[] =
            pickerTab === "SELECTED"
              ? [...pickerSel.values()].map(
                  (s) => results.find((r) => r.id === s.id) ?? s,
                )
              : results;
          const shown = base.filter(
            (p) => !pickerInStock || p.stock == null || p.stock > 0,
          );
          const ticked = shown.filter((p) => pickerSel.has(p.id)).length;
          const headState =
            ticked === 0 ? "false" : ticked === shown.length ? "true" : "mixed";
          const statusLabel = {
            ACTIVE: "Active",
            DRAFT: "Draft",
            ARCHIVED: "Archived",
            ANY: "Any",
          }[pickerStatus];
          // Exact prices, cents included (like the reference: AED 2,629.95).
          const price = (n: number) => formatMoney(n, d.currency, true);
          return (
            <div className="pk-body">
              <div className="pk-top">
                <label className="pk-search">
                  <s-icon type="search" />
                  <input
                    type="text"
                    data-autofocus
                    aria-label="Search products"
                    placeholder="Search products"
                    autoComplete="off"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="pk-filter"
                  aria-pressed={pickerFilterOpen}
                  onClick={() => setPickerFilterOpen((v) => !v)}
                >
                  <s-icon type="filter" />
                  Filter
                </button>
              </div>
              {pickerFilterOpen ? (
                <div className="pk-filters">
                  <s-box
                    padding="small"
                    background="subdued"
                    borderRadius="base"
                  >
                    <s-select
                      label="Status"
                      value={pickerStatus}
                      onChange={(e) =>
                        setPickerStatus(
                          e.currentTarget.value as typeof pickerStatus,
                        )
                      }
                    >
                      <s-option value="ACTIVE">Active</s-option>
                      <s-option value="DRAFT">Draft</s-option>
                      <s-option value="ARCHIVED">Archived</s-option>
                      <s-option value="ANY">Any status</s-option>
                    </s-select>
                  </s-box>
                </div>
              ) : null}
              <div className="pk-bar">
                <button
                  type="button"
                  className="pk-chip"
                  aria-pressed={pickerTab === "ALL"}
                  onClick={() => setPickerTab("ALL")}
                >
                  {pickerTab === "ALL" ? "✓ " : ""}All
                </button>
                <button
                  type="button"
                  className="pk-chip"
                  aria-pressed={pickerTab === "SELECTED"}
                  // Nothing to show until something is ticked (like the reference).
                  disabled={!pickerSel.size && pickerTab !== "SELECTED"}
                  onClick={() => setPickerTab("SELECTED")}
                >
                  {pickerTab === "SELECTED" ? "✓ " : ""}Selected
                  {pickerSel.size ? ` · ${pickerSel.size}` : ""}
                </button>
                <button
                  type="button"
                  className="pk-chip"
                  aria-pressed={pickerInStock}
                  onClick={() => setPickerInStock((v) => !v)}
                >
                  {pickerInStock ? "✓ " : ""}In stock
                </button>
                {pickerStatus !== "ANY" ? (
                  <>
                    <span className="pk-sep" aria-hidden="true" />
                    <span className="pk-tag">
                      Status: {statusLabel}
                      <button
                        type="button"
                        className="pk-x"
                        aria-label="Remove the status filter"
                        onClick={() => setPickerStatus("ANY")}
                      >
                        <s-icon type="x" size="small" />
                      </button>
                    </span>
                  </>
                ) : null}
              </div>
              <div className="mk-list pk-list">
                <div className="mk-head">
                  {pickerSingle ? (
                    // One product only, so no select-all.
                    <span className="mk-all">
                      {pickerSel.size ? "1 product selected" : "Pick one product"}
                    </span>
                  ) : (
                    <button
                      type="button"
                      role="checkbox"
                      className="mk-all"
                      aria-checked={headState}
                      disabled={!shown.length}
                      onClick={() =>
                        togglePicked(shown, ticked !== shown.length)
                      }
                    >
                      <span className="mk-box" aria-hidden="true" />
                      {ticked === 0
                        ? `Select all ${shown.length}`
                        : `${ticked} of ${shown.length} selected`}
                    </button>
                  )}
                  {pickerSel.size ? (
                    <button
                      type="button"
                      className="mk-clear"
                      onClick={() => {
                        setPickerSel(new Map());
                        setPickerVariantSel(new Map());
                      }}
                    >
                      Clear selection
                    </button>
                  ) : null}
                </div>
                {loading && !shown.length ? (
                  <div className="mk-empty">
                    <s-spinner
                      size="base"
                      accessibilityLabel="Loading products"
                    />
                  </div>
                ) : failed ? (
                  <div className="mk-empty">
                    Products couldn&apos;t be loaded. Try again.
                  </div>
                ) : !shown.length ? (
                  <div className="mk-empty">
                    {pickerTab === "SELECTED"
                      ? "No products selected yet."
                      : "No products match your search."}
                  </div>
                ) : (
                  shown.map((p) => {
                    const on = pickerSel.has(p.id);
                    // Only some of its variants picked (Products in / not in cart).
                    const partial = on && pickerVariantSel.has(p.id);
                    const variants =
                      p.variants == null
                        ? ""
                        : `${p.variants} ${p.variants === 1 ? "variant" : "variants"}`;
                    const canExpand =
                      pickerVariants && (p.variants ?? 0) > 1;
                    const expanded = canExpand && pickerExpanded.has(p.id);
                    const priced =
                      p.minPrice != null &&
                      p.maxPrice != null &&
                      p.maxPrice > p.minPrice
                        ? `${price(p.minPrice)} - ${price(p.maxPrice)}`
                        : price(p.minPrice ?? p.price);
                    const toggle = () => togglePicked([p], !on || partial);
                    const list = variantCache[p.id];
                    return (
                      <div key={p.id}>
                        {/* A div (not a button) so "4 variants ⌄" can be its own button. */}
                        <div
                          role="checkbox"
                          tabIndex={0}
                          className="mk-row"
                          aria-checked={partial ? "mixed" : on}
                          onClick={toggle}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === " " || e.key === "Enter") {
                              e.preventDefault();
                              toggle();
                            }
                          }}
                        >
                          <span className="mk-box" aria-hidden="true" />
                          <span className="pk-thumb" aria-hidden="true">
                            {p.image ? (
                              <img src={p.image} alt="" />
                            ) : (
                              <s-icon type="image" size="small" />
                            )}
                          </span>
                          <span className="pk-main">
                            <span className="pk-title">{p.title}</span>
                            {variants || p.stock != null ? (
                              <span className="pk-sub">
                                {canExpand ? (
                                  <button
                                    type="button"
                                    className="pk-vt"
                                    aria-expanded={expanded}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleExpanded(p.id);
                                    }}
                                  >
                                    {variants}
                                    <s-icon
                                      type={expanded ? "chevron-up" : "chevron-down"}
                                      size="small"
                                    />
                                  </button>
                                ) : (
                                  variants
                                )}
                                {variants && p.stock != null ? " · " : ""}
                                {p.stock == null ? null : p.stock > 0 ? (
                                  `${p.stock} in stock`
                                ) : (
                                  <span className="pk-out">Out of stock</span>
                                )}
                              </span>
                            ) : null}
                          </span>
                          <span className="pk-price">{priced}</span>
                        </div>
                        {expanded ? (
                          list === "loading" || list === undefined ? (
                            <div className="mk-row pk-vrow">
                              Loading variants…
                            </div>
                          ) : list === "error" ? (
                            <div className="mk-row pk-vrow">
                              Variants couldn&apos;t be loaded.
                            </div>
                          ) : (
                            list.map((v) => {
                              const vOn =
                                on &&
                                (!partial ||
                                  !!pickerVariantSel.get(p.id)?.has(v.id));
                              const vToggle = () =>
                                toggleVariant(p, list, v, !vOn);
                              return (
                                <div
                                  key={v.id}
                                  role="checkbox"
                                  tabIndex={0}
                                  className="mk-row pk-vrow"
                                  aria-checked={vOn}
                                  onClick={vToggle}
                                  onKeyDown={(e) => {
                                    if (e.key === " " || e.key === "Enter") {
                                      e.preventDefault();
                                      vToggle();
                                    }
                                  }}
                                >
                                  <span className="mk-box" aria-hidden="true" />
                                  <span className="pk-main">
                                    <span className="pk-title">
                                      {v.title || p.title}
                                    </span>
                                    {v.stock != null ? (
                                      <span className="pk-sub">
                                        {v.stock > 0 ? (
                                          `${v.stock} in stock`
                                        ) : (
                                          <span className="pk-out">
                                            Out of stock
                                          </span>
                                        )}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="pk-price">
                                    {price(v.price)}
                                  </span>
                                </div>
                              );
                            })
                          )
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
              <div className="pk-count">
                {pickerSel.size} of {results.length}
                {pickerFetcher.data?.more ? "+" : ""} selected
              </div>
            </div>
          );
        })()}
        <div className="ap-foot">
          <button
            type="button"
            className="ap-btn"
            onClick={() => close("product-picker-modal")}
          >
            Cancel
          </button>
          <button
            type="button"
            className="ap-btn primary"
            disabled={!pickerSel.size}
            onClick={pickerSelect}
          >
            {pickerSel.size && !pickerSingle
              ? `Select ${pickerSel.size}`
              : "Select"}
          </button>
        </div>
      </dialog>

      {/* Products → Group of Products (like the reference): the products, message and quantity */}
      <AppDialog
        id="group-modal"
        heading="Group of Products"
        footer={
          <>
            <button type="button" className="ap-btn" onClick={() => close("group-modal")}>
              Cancel
            </button>
            <button
              type="button"
              className="ap-btn primary"
              disabled={!groupDraft.products.length && !groupModules.length}
              onClick={saveGroup}
            >
              Save
            </button>
          </>
        }
      >
        <s-stack gap="base">
          <s-stack direction="inline" gap="small" alignItems="center">
            <SourceTile icon="product-list" />
            <s-text color="subdued">A few products you pick, in your order.</s-text>
            <s-tooltip id="group-tip">
              Shoppers are offered them in this order; one already in their
              order is skipped.
            </s-tooltip>
            <s-icon type="info" tone="neutral" interestFor="group-tip" />
          </s-stack>
          <s-divider />
          <s-stack
            direction="inline"
            justifyContent="space-between"
            alignItems="center"
            gap="small"
          >
            <s-text type="strong">
              Products · {groupDraft.products.length} of {MAX_MODULES}
            </s-text>
            <s-button
              icon="plus"
              onClick={() => {
                // One popup at a time: the picker, then back to this one.
                close("group-modal");
                openPicker("ADD", groupDraft.products);
              }}
            >
              Add products
            </s-button>
          </s-stack>
          {groupDraft.products.length ? (
            <s-stack gap="none">
              {groupDraft.products.map((m, i) => (
                // Plain div: native drag and drop doesn't start on web components. Arrow keys move it too.
                <div
                  key={m.productId}
                  draggable
                  role="button"
                  aria-roledescription="draggable item"
                  tabIndex={0}
                  aria-label={`${m.title}. Use the up and down arrow keys to move it.`}
                  style={{
                    cursor: dragGroup === i ? "grabbing" : "grab",
                    borderBottom:
                      i < groupDraft.products.length - 1
                        ? "1px solid #ebebeb"
                        : undefined,
                    background: dragGroup === i ? "#f7f7f7" : undefined,
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.target !== e.currentTarget ||
                      (e.key !== "ArrowUp" && e.key !== "ArrowDown")
                    )
                      return;
                    e.preventDefault();
                    moveGroupProduct(i, e.key === "ArrowUp" ? i - 1 : i + 1);
                  }}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", m.productId);
                    setDragGroup(i);
                  }}
                  onDragEnter={() => {
                    if (dragGroup === null || dragGroup === i) return;
                    moveGroupProduct(dragGroup, i);
                    setDragGroup(i);
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => e.preventDefault()}
                  onDragEnd={() => setDragGroup(null)}
                >
                  <s-box padding="small-200 none">
                    <s-grid
                      gridTemplateColumns="auto auto minmax(0, 1fr) auto"
                      gap="small"
                      alignItems="center"
                    >
                      <s-icon type="drag-handle" tone="neutral" />
                      {m.image ? (
                        <s-thumbnail src={m.image} alt="" size="small" />
                      ) : (
                        <s-icon type="product" />
                      )}
                      <s-stack gap="none">
                        <s-text>{m.title}</s-text>
                        <s-text color="subdued">{money(m.price)}</s-text>
                      </s-stack>
                      <s-button
                        variant="tertiary"
                        icon="delete"
                        accessibilityLabel={`Remove ${m.title}`}
                        onClick={() =>
                          setGroupDraft((g) => ({
                            ...g,
                            products: g.products.filter((_, j) => j !== i),
                          }))
                        }
                      />
                    </s-grid>
                  </s-box>
                </div>
              ))}
            </s-stack>
          ) : (
            <s-text color="subdued">
              No products yet. Use Add products to pick some.
            </s-text>
          )}
          <s-divider />

          {/* Message: the strategy's heading and subheading */}
          <s-stack gap="small">
            <s-grid
              gridTemplateColumns="minmax(0, 1fr) auto"
              gap="small"
              alignItems="center"
            >
              <s-stack gap="none">
                <s-text type="strong">Message</s-text>
                <s-text color="subdued">
                  {groupDraft.headline || "No headline yet"}
                </s-text>
              </s-stack>
              <s-button
                onClick={() =>
                  setGroupEdit((v) => (v === "MESSAGE" ? "" : "MESSAGE"))
                }
              >
                {groupEdit === "MESSAGE" ? "Done" : "Edit"}
              </s-button>
            </s-grid>
            {groupEdit === "MESSAGE" ? (
              <>
                <s-text-field
                  label="Heading"
                  placeholder="Don't miss out on our most loved"
                  maxLength={160}
                  value={groupDraft.headline}
                  onInput={(e) => {
                    const headline = e.currentTarget.value;
                    setGroupDraft((g) => ({ ...g, headline }));
                  }}
                />
                <s-text-field
                  label="Subheading"
                  placeholder="Save up to 30% today!"
                  maxLength={160}
                  details="Optional. One line under the heading."
                  value={groupDraft.description}
                  onInput={(e) => {
                    const description = e.currentTarget.value;
                    setGroupDraft((g) => ({ ...g, description }));
                  }}
                />
              </>
            ) : null}
          </s-stack>

          {/* Quantity: the quantity selector and the per-order limit */}
          <s-stack gap="small">
            <s-grid
              gridTemplateColumns="minmax(0, 1fr) auto"
              gap="small"
              alignItems="center"
            >
              <s-stack gap="none">
                <s-text type="strong">Quantity</s-text>
                <s-text color="subdued">
                  {`1 · ${groupDraft.quantity ? "shoppers can change it" : "fixed"}${
                    groupDraft.maxQuantity
                      ? ` · up to ${groupDraft.maxQuantity}`
                      : ""
                  }`}
                </s-text>
              </s-stack>
              <s-button
                onClick={() =>
                  setGroupEdit((v) => (v === "QUANTITY" ? "" : "QUANTITY"))
                }
              >
                {groupEdit === "QUANTITY" ? "Done" : "Edit"}
              </s-button>
            </s-grid>
            {groupEdit === "QUANTITY" ? (
              <>
                <s-switch
                  label="Shoppers can change the quantity"
                  details="They pick how many (1-10) before adding."
                  checked={groupDraft.quantity}
                  onChange={(e) => {
                    const quantity = e.currentTarget.checked;
                    setGroupDraft((g) => ({ ...g, quantity }));
                  }}
                />
                <s-number-field
                  label="Maximum per order"
                  min={1}
                  max={99}
                  placeholder="No limit"
                  value={
                    groupDraft.maxQuantity == null
                      ? ""
                      : String(groupDraft.maxQuantity)
                  }
                  onInput={(e) => {
                    const n = Math.round(Number(e.currentTarget.value));
                    setGroupDraft((g) => ({
                      ...g,
                      maxQuantity: n > 0 ? Math.min(99, n) : null,
                    }));
                  }}
                />
              </>
            ) : null}
          </s-stack>

          {/* Separate offers: one offer per value of an option (e.g. each Color) */}
          <s-stack gap="small">
            <s-grid
              gridTemplateColumns="minmax(0, 1fr) auto"
              gap="small"
              alignItems="center"
            >
              <s-stack gap="none">
                <s-text type="strong">Separate offers</s-text>
                <s-text color="subdued">
                  {groupDraft.splitOption.trim()
                    ? `Each ${groupDraft.splitOption.trim()}`
                    : "Off"}
                </s-text>
              </s-stack>
              <s-button
                onClick={() =>
                  setGroupEdit((v) => (v === "SPLIT" ? "" : "SPLIT"))
                }
              >
                {groupEdit === "SPLIT" ? "Done" : "Edit"}
              </s-button>
            </s-grid>
            {groupEdit === "SPLIT"
              ? (() => {
                  const names = optionNamesOf(groupDraft.products);
                  const value = groupDraft.splitCustom
                    ? "__OTHER__"
                    : groupDraft.splitOption;
                  return (
                    <>
                      <s-select
                        label="Show a separate offer for each"
                        details="On the Thank you and Order status pages, each value (e.g. each colour) shows as its own offer."
                        value={value}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setGroupDraft((g) =>
                            v === "__OTHER__"
                              ? { ...g, splitCustom: true, splitOption: "" }
                              : { ...g, splitCustom: false, splitOption: v },
                          );
                        }}
                      >
                        <s-option value="">Product (don&apos;t split)</s-option>
                        {names.map((n) => (
                          <s-option key={n} value={n}>
                            {n}
                          </s-option>
                        ))}
                        {/* A saved name these products don't have yet. */}
                        {!groupDraft.splitCustom &&
                        groupDraft.splitOption &&
                        !names.includes(groupDraft.splitOption) ? (
                          <s-option value={groupDraft.splitOption}>
                            {groupDraft.splitOption}
                          </s-option>
                        ) : null}
                        <s-option value="__OTHER__">Other…</s-option>
                      </s-select>
                      {groupDraft.splitCustom ? (
                        <s-text-field
                          label="Option name"
                          placeholder="e.g. Size"
                          details="Must match the option name on your products."
                          maxLength={40}
                          value={groupDraft.splitOption}
                          onInput={(e) => {
                            const splitOption = e.currentTarget.value;
                            setGroupDraft((g) => ({ ...g, splitOption }));
                          }}
                        />
                      ) : null}
                    </>
                  );
                })()
              : null}
          </s-stack>
        </s-stack>
      </AppDialog>

      {/* Markets */}
      <AppDialog
        id="markets-modal"
        heading="Choose markets"
        // Closed with nothing picked (Cancel, ✕, Esc): back to All markets. Done sets its own mode.
        onClose={() => {
          if (!marketsDone.current && !marketsRef.current.length) setMarketMode("ALL");
          marketsDone.current = false;
        }}
        footer={
          <>
            <button type="button" className="ap-btn" onClick={() => close("markets-modal")}>
              Cancel
            </button>
            <button
              type="button"
              className="ap-btn primary"
              onClick={() => {
                set("markets", marketDraft);
                setMarketMode(marketDraft.length ? "SPECIFIC" : "ALL");
                marketsDone.current = true;
                close("markets-modal");
              }}
            >
              Done
            </button>
          </>
        }
      >
        <style>{MARKET_CSS}</style>
        <s-stack gap="base">
          <s-search-field
            label="Search markets or countries"
            labelAccessibilityVisibility="exclusive"
            placeholder="Search markets or countries"
            value={marketSearch}
            onInput={(e) => setMarketSearch(e.currentTarget.value)}
          />
          {(() => {
            // Shopify markets, then countries you sell to outside them.
            const rows = [
              ...d.markets.map((m) => ({
                key: `m:${m.name}`,
                name: m.name,
                countries: m.countries,
                code: m.countries.length === 1 ? m.countries[0] : null,
              })),
              ...d.countries.map((c) => ({
                key: `c:${c}`,
                name: region(c),
                countries: [c],
                code: c,
              })),
            ];
            const rowOn = (row: (typeof rows)[number]) =>
              row.countries.every((c) => marketDraft.includes(c));
            const q = marketSearch.trim().toLowerCase();
            const shown = rows.filter(
              (row) =>
                !q ||
                `${row.name} ${row.countries.map((c) => `${region(c)} ${c}`).join(" ")}`
                  .toLowerCase()
                  .includes(q),
            );
            const selected = rows.filter(rowOn).length;
            const shownCountries = shown.flatMap((row) => row.countries);
            const shownAllOn = shown.length > 0 && shown.every(rowOn);
            const headState =
              selected === 0
                ? "false"
                : selected === rows.length
                  ? "true"
                  : "mixed";
            return (
              <div className="mk-list">
                <div className="mk-head">
                  <button
                    type="button"
                    role="checkbox"
                    className="mk-all"
                    aria-checked={headState}
                    disabled={!shown.length}
                    onClick={() =>
                      // Ticks (or unticks) the rows the search shows.
                      setMarketDraft((cur) =>
                        shownAllOn
                          ? cur.filter((c) => !shownCountries.includes(c))
                          : [...new Set([...cur, ...shownCountries])],
                      )
                    }
                  >
                    <span className="mk-box" aria-hidden="true" />
                    {selected === 0
                      ? "Select all"
                      : selected === rows.length
                        ? `All ${rows.length} selected`
                        : `${selected} selected`}
                  </button>
                  {marketDraft.length ? (
                    <button
                      type="button"
                      className="mk-clear"
                      onClick={() => setMarketDraft([])}
                    >
                      Clear selection
                    </button>
                  ) : null}
                </div>
                {shown.length ? (
                  shown.map((row) => {
                    const on = rowOn(row);
                    const names = row.countries.map((c) => region(c));
                    return (
                      <button
                        key={row.key}
                        type="button"
                        role="checkbox"
                        className="mk-row"
                        aria-checked={on}
                        onClick={() =>
                          setMarketDraft((cur) =>
                            on
                              ? cur.filter((c) => !row.countries.includes(c))
                              : [...new Set([...cur, ...row.countries])],
                          )
                        }
                      >
                        <span className="mk-box" aria-hidden="true" />
                        {row.code ? (
                          <Flag code={row.code} />
                        ) : (
                          <s-icon type="globe" size="small" />
                        )}
                        <span className="mk-name">
                          {row.name}
                          {names.length > 1 ? (
                            <span className="mk-sub">
                              {names.length > 4
                                ? `${names.slice(0, 4).join(", ")} +${names.length - 4} more`
                                : names.join(", ")}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })
                ) : (
                  <div className="mk-empty">No markets match your search.</div>
                )}
              </div>
            );
          })()}
        </s-stack>
      </AppDialog>

      {/* Products and content → Add source (like the reference: Manual / Automatic / More sources) */}
      <style>{SRC_CSS}</style>
      {/* A click on the backdrop closes it; Esc is the keyboard way (built into <dialog>). */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog
        id="source-modal"
        className="ap-dialog"
        aria-labelledby="src-heading"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="ap-head">
          <h2 id="src-heading" className="ap-heading">
            {sourceView === "ADVANCED"
              ? "Advanced"
              : sourceView === "INTEGRATIONS"
                ? "Integrations"
                : "Add source"}
          </h2>
          <button
            type="button"
            className="ap-close"
            aria-label="Close"
            onClick={() => close("source-modal")}
          >
            <s-icon type="x" />
          </button>
        </div>
        {/* Keyed by view, so switching views starts at the top. */}
        <div className="ap-body" key={sourceView}>
          {sourceView === "MAIN" ? (
            <div className="src-body">
              {SOURCE_SECTIONS.map((s) => (
                <div key={s.key} className="src-section">
                  <div className="src-head">
                    {s.auto ? <SparkleIcon /> : <s-icon type={s.icon} />}
                    {s.label}
                  </div>
                  <div className="src-list">
                    {s.rows.map((r) => {
                      const warning =
                        r.key === "ADVANCED" || r.key === "INTEGRATIONS"
                          ? ""
                          : kindWarning(r.key, f.placements);
                      return (
                        <button
                          key={r.key}
                          type="button"
                          className="src-row"
                          aria-disabled={!!warning}
                          onClick={() => {
                            if (warning) return;
                            if (r.key === "ADVANCED" || r.key === "INTEGRATIONS")
                              setSourceView(r.key);
                            else addOfferModule(r.key);
                          }}
                        >
                          <SourceTile icon={r.icon} auto={s.auto} size={40} />
                          <span>
                            <span className="src-title">
                              {r.label}
                              {r.badge ? (
                                <span className="src-badge">{r.badge}</span>
                              ) : null}
                            </span>
                            <span className="src-text">{r.text}</span>
                            {warning ? (
                              <span className="src-warn">{warning}</span>
                            ) : null}
                          </span>
                          <s-icon type="chevron-right" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="src-body">
              <div className="src-back">
                <s-button
                  variant="tertiary"
                  icon="arrow-left"
                  onClick={() => setSourceView("MAIN")}
                >
                  All sources
                </s-button>
              </div>
              {sourceView === "ADVANCED" ? (
                <div className="src-section">
                  <div className="src-head">
                    <s-icon type="adjust" />
                    Advanced
                  </div>
                  <div className="src-list">
                    {ADVANCED_ROWS.map((r) => {
                      const warning = kindWarning(r.key, f.placements);
                      return (
                        <button
                          key={r.key}
                          type="button"
                          className="src-row"
                          aria-disabled={!!warning}
                          onClick={() => !warning && addOfferModule(r.key)}
                        >
                          <SourceTile icon={r.icon} auto={r.auto} size={40} />
                          <span>
                            <span className="src-title">{r.label}</span>
                            <span className="src-text">{r.text}</span>
                            {warning ? (
                              <span className="src-warn">{warning}</span>
                            ) : null}
                          </span>
                          <s-icon type="chevron-right" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              <div
                className="src-list"
                style={sourceView === "ADVANCED" ? { display: "none" } : undefined}
              >
                {SOURCE_SUBLISTS[sourceView].map((key) => {
                  const k = OFFER_KINDS.find((x) => x.key === key);
                  if (!k) return null;
                  const warning =
                    k.integration && !d.connected.includes(k.integration)
                      ? "Connect it under Integrations first."
                      : kindWarning(key, f.placements);
                  return (
                    <button
                      key={key}
                      type="button"
                      className="src-row plain"
                      aria-disabled={!!warning}
                      onClick={() => !warning && addOfferModule(key)}
                    >
                      <span>
                        <span className="src-title">{k.label}</span>
                        <span className="src-text">{k.text}</span>
                        {warning ? (
                          <span className="src-warn">{warning}</span>
                        ) : null}
                      </span>
                      <s-icon type="chevron-right" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div className="ap-foot">
          <button
            type="button"
            className="ap-btn"
            onClick={() => close("source-modal")}
          >
            Cancel
          </button>
        </div>
      </dialog>

      {/* Products and content → Content block: "Add content block" (templates and saved
          blocks, like the reference), then the block editor; Edit opens the editor. */}
      <style>{CONTENT_CSS}</style>
      <ContentBlockDialog
        id="content-modal"
        nonce={contentNonce}
        saved={d.savedBlocks}
        currency={d.currency}
        dirty={dirty}
        onOpenPage={(type) =>
          openBlockPage(`/app/blocks/new?type=${type}&strategy=${d.id}`)
        }
        onPickSaved={linkBlock}
        onDeleteSaved={(id) => {
          blockFetcher.submit(
            { intent: "deleteSavedBlock", id },
            { method: "post" },
          );
          setF((cur) => ({
            ...cur,
            content: cur.content.filter((x) => x !== id),
          }));
        }}
      />

      {/* Who sees it → Add filter (like the reference: the app's own dialog with tabs and grouped rows;
          a click adds the filter). Esc or a click outside closes it. */}
      <style>{FILTER_CSS}</style>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog
        id="filter-modal"
        className="ap-dialog"
        aria-labelledby="af-heading"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="ap-head">
          <h2 id="af-heading" className="ap-heading">
            Add filter
          </h2>
          <button
            type="button"
            className="ap-close"
            aria-label="Close"
            onClick={() => close("filter-modal")}
          >
            <s-icon type="x" />
          </button>
        </div>
        <div className="af-bar" role="tablist" aria-label="Filter types">
          <button
            type="button"
            role="tab"
            className="af-tab"
            aria-selected={filterTab === "All"}
            onClick={() => setFilterTab("All")}
          >
            All
          </button>
          {FILTER_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              className="af-tab af-tab-ic"
              aria-selected={filterTab === t.key}
              onClick={() => setFilterTab(t.key)}
            >
              <s-icon type={t.icon} />
              {t.key}
            </button>
          ))}
          <button
            type="button"
            className="af-find"
            aria-label="Search filters"
            aria-pressed={filterFind}
            onClick={() => {
              setFilterFind((v) => !v);
              setFilterQuery("");
            }}
          >
            <s-icon type="search" />
          </button>
        </div>
        {filterFind ? (
          <div className="af-search">
            <s-search-field
              label="Search filters"
              labelAccessibilityVisibility="exclusive"
              placeholder="Search filters"
              value={filterQuery}
              onInput={(e) => setFilterQuery(e.currentTarget.value)}
            />
          </div>
        ) : null}
        {(() => {
          const q = filterQuery.trim().toLowerCase();
          const shown = FILTER_KINDS.filter(
            (k) =>
              !k.hidden &&
              (filterTab === "All" || k.tab === filterTab) &&
              (!q ||
                k.label.toLowerCase().includes(q) ||
                k.text.toLowerCase().includes(q)),
          );
          const tabs = FILTER_TABS.filter((t) =>
            shown.some((k) => k.tab === t.key),
          );
          return (
            <div className="af-list">
              {shown.length ? (
                tabs.map((t) => (
                  <div key={t.key}>
                    <div className="af-group">
                      <s-icon type={t.icon} size="small" />
                      {t.key}
                    </div>
                    {shown
                      .filter((k) => k.tab === t.key)
                      .map((k) => {
                        const warning = filterWarning(k.key, f.placements);
                        return (
                          <button
                            key={k.key}
                            type="button"
                            className="af-row"
                            onClick={() => {
                              const c = newCondition(k.key);
                              close("filter-modal");
                              // Products / collections: Shopify's picker straight away; picking adds the filter.
                              if (
                                (PICK_FILTERS as readonly string[]).includes(
                                  k.key,
                                )
                              ) {
                                void pickConditionItems(c).then((x) => {
                                  if (x && "ids" in x && x.ids.length)
                                    addFilter(x);
                                });
                                return;
                              }
                              // Product quantity: pick the product, then set the count.
                              if (k.key === "PRODUCT_QTY") {
                                void pickConditionItems(c).then((x) => {
                                  if (x && "ids" in x && x.ids.length)
                                    editFilterDraft(x);
                                });
                                return;
                              }
                              // Everything else: its own settings popup; added there.
                              editFilterDraft(c);
                            }}
                          >
                            <span
                              className={`af-ico${k.not ? " not" : ""}`}
                              aria-hidden="true"
                            >
                              <s-icon type={k.icon} />
                            </span>
                            <span>
                              <span className="af-title">{k.label}</span>
                              <span className="af-text">{k.text}</span>
                              {warning ? (
                                <span className="af-warn">{warning}</span>
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                ))
              ) : (
                <div className="af-empty">No filters match your search.</div>
              )}
            </div>
          );
        })()}
      </dialog>

      {/* Add filter → the picked filter's settings (e.g. Products in cart → Select products) */}
      <AppDialog
        id="filter-edit-modal"
        heading={filterDraft ? FILTER_LABEL[filterDraft.type] : "Add filter"}
        footer={
          <>
            <button type="button" className="ap-btn" onClick={() => close("filter-edit-modal")}>
              Cancel
            </button>
            <button
              type="button"
              className="ap-btn primary"
              disabled={!filterDraft}
              onClick={() => {
                if (!filterDraft) return;
                if (filterEditIndex === null) addFilter(filterDraft);
                else setCondition(filterEditIndex, filterDraft);
                close("filter-edit-modal");
              }}
            >
              {filterEditIndex === null ? "Add filter" : "Save"}
            </button>
          </>
        }
      >
        {filterDraft ? (
          <s-stack gap="base">
            {filterWarning(filterDraft.type, f.placements) ? (
              <s-text tone="caution">
                {filterWarning(filterDraft.type, f.placements)}
              </s-text>
            ) : null}
            <ConditionFields
              key={filterDraftKey}
              c={filterDraft}
              segments={d.segments}
              productTags={d.productTags}
              productTypes={d.productTypes}
              currency={d.currency}
              onChange={setFilterDraft}
              onPick={() => {
                // One popup at a time: the picker, then back to this one.
                const c = filterDraft;
                close("filter-edit-modal");
                void pickConditionItems(c).then((x) => {
                  if (x) setFilterDraft(x);
                  open("filter-edit-modal");
                });
              }}
            />
          </s-stack>
        ) : null}
      </AppDialog>

      {/* Product Tags: which tag */}
      <AppDialog
        id="tag-modal"
        heading="Product Tags"
        footer={
          <>
            <button type="button" className="ap-btn" onClick={() => close("tag-modal")}>
              Cancel
            </button>
            <button
              type="button"
              className="ap-btn primary"
              disabled={!tagDraft.trim() || collectionFetcher.state !== "idle"}
              onClick={() => {
                collectionFetcher.submit(
                  { intent: "tagProducts", tags: tagDraft, excludeTags: tagHide },
                  { method: "post" },
                );
                close("tag-modal");
              }}
            >
              Add products
            </button>
          </>
        }
      >
        <s-stack gap="base">
          <s-text-field
            label="Show products with these tags"
            placeholder="e.g. accessories, summer"
            details={`Separate tags with commas. Active products with any of them are added (up to ${COLLECTION_LIMIT}).`}
            value={tagDraft}
            onInput={(e) => setTagDraft(e.currentTarget.value)}
          />
          <s-text-field
            label="Hide products with these tags (optional)"
            placeholder="e.g. no-upsell"
            value={tagHide}
            onInput={(e) => setTagHide(e.currentTarget.value)}
          />
        </s-stack>
      </AppDialog>

      {/* Add source → Collection (like the reference): one collection, its products looked up live */}
      <s-modal id="collection-source-modal" accessibilityLabel="Collection">
        <style>{SOURCE_CSS}</style>
        {sourceDraft?.rule === "LIVE_COLLECTION" ? (
          <s-stack gap="base">
            <SourceHeader
              id="collection-source"
              icon="collection"
              title="Collection"
              text="Products from one collection, fetched live."
              tip="Shoppers are offered the collection's active products when the offer shows, so products you add to it later show up too."
            />
            <s-divider />
            <s-stack gap="small">
              <s-text color="subdued">Collection</s-text>
              <s-grid
                gridTemplateColumns="auto minmax(0, 1fr) auto"
                gap="small"
                alignItems="center"
              >
                <SourceTile icon="collection" />
                <s-stack gap="none">
                  <s-text type="strong">
                    {sourceDraft.collectionTitle ||
                      (sourceDraft.collectionId
                        ? "Collection"
                        : "No collection yet")}
                  </s-text>
                  <s-text color="subdued">
                    {!sourceDraft.collectionId
                      ? "Pick one to choose which products show."
                      : sourceLoading || !sourceFetcher.data
                        ? "Counting products…"
                        : sourceFetcher.data.more
                          ? `${sourceFetcher.data.count}+ active products`
                          : plural(sourceFetcher.data.count, "active product")}
                  </s-text>
                </s-stack>
                <s-button
                  variant={sourceDraft.collectionId ? "secondary" : "primary"}
                  onClick={() => void pickSourceCollection()}
                >
                  {sourceDraft.collectionId ? "Change" : "Select collection"}
                </s-button>
              </s-grid>
            </s-stack>
            {sourceDraft.collectionId ? (
              <>
                <SourcePreview
                  empty={null}
                  loading={sourceLoading}
                  data={sourceFetcher.data ?? null}
                  money={money}
                />
                <s-divider />
                <SourceMessageRow
                  id="collection-source"
                  draft={sourceDraft}
                  set={patchSource}
                  saved={{
                    headline: f.headline,
                    description: f.description,
                    buttonText: f.buttonText,
                  }}
                />
                <SourceQuantityRow
                  id="collection-source"
                  draft={sourceDraft}
                  set={patchSource}
                />
              </>
            ) : null}
          </s-stack>
        ) : null}
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={!sourceDraft?.collectionId}
          onClick={saveSource}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="collection-source-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Add source → Advanced → SKU Similarity (like the reference) */}
      <s-modal id="sku-similar-modal" accessibilityLabel="SKU Similarity">
        <style>{SOURCE_CSS}</style>
        {skuDraft?.rule === "SKU_SIMILAR" ? (
          <s-stack gap="base">
            <SourceHeader
              id="sku-similar"
              icon="barcode"
              auto
              title="SKU Similarity"
              text="Products that share parts of the cart item's SKU."
            />
            <s-divider />
            <s-stack gap="small">
              <s-text type="strong">Test with a cart item</s-text>
              <s-grid
                gridTemplateColumns="minmax(0, 1fr) auto"
                gap="small"
                alignItems="center"
              >
                <s-text color="subdued">
                  {skuDraft.testVariant
                    ? `${skuDraft.testVariant.title}${
                        skuFetcher.data?.sku ? ` · SKU ${skuFetcher.data.sku}` : ""
                      }`
                    : "Pick one variant with a SKU to see what this finds for it."}
                </s-text>
                <s-button
                  variant={skuDraft.testVariant ? "secondary" : "primary"}
                  onClick={() => void chooseSkuVariant()}
                >
                  {skuDraft.testVariant ? "Change variant" : "Choose variant"}
                </s-button>
              </s-grid>
              {skuDraft.testVariant ? (
                <SourcePreview
                  empty={
                    !skuLoading && skuFetcher.data?.sku === ""
                      ? "This variant has no SKU. Pick one that has a SKU."
                      : null
                  }
                  loading={skuLoading}
                  data={skuFetcher.data ?? null}
                  money={money}
                />
              ) : null}
            </s-stack>
            <ShowUpToRow
              id="sku-similar"
              value={skuDraft.limit}
              onChange={(limit) => patchSku({ limit })}
            />
            <s-divider />
            <SourceMessageRow
              id="sku-similar"
              draft={skuDraft}
              set={patchSku}
              saved={{
                headline: f.headline,
                description: f.description,
                buttonText: f.buttonText,
              }}
            />
            <SourceQuantityRow id="sku-similar" draft={skuDraft} set={patchSku} />
          </s-stack>
        ) : null}
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={!skuDraft}
          onClick={saveSkuSource}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="sku-similar-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Add source → Advanced → SKU Matches (like the reference) */}
      <s-modal id="sku-match-modal" accessibilityLabel="SKU Matches">
        <style>{SOURCE_CSS}</style>
        {skuDraft?.rule === "SKU_MATCH" ? (
          <s-stack gap="base">
            <SourceHeader
              id="sku-match"
              icon="filter"
              title="SKU Matches"
              text="Find by SKU keyword, then narrow by prefix or suffix."
            />
            <s-divider />
            <s-stack gap="small">
              <s-text type="strong">Find by SKU keyword</s-text>
              <s-text color="subdued">
                Variants whose SKU contains any of these words.
              </s-text>
              <s-text>SKU contains</s-text>
              {skuDraft.keywords.map((k, i) => (
                <div key={i} className="ks-kw">
                  <s-text-field
                    label={`SKU keyword ${i + 1}`}
                    labelAccessibilityVisibility="exclusive"
                    placeholder="SAMPLE"
                    value={k}
                    onInput={(e) => {
                      const v = e.currentTarget.value;
                      patchSku({
                        keywords: skuDraft.keywords.map((x, j) => (j === i ? v : x)),
                      });
                    }}
                  />
                  <s-button
                    variant="tertiary"
                    icon="delete"
                    accessibilityLabel="Remove keyword"
                    disabled={skuDraft.keywords.length === 1 && !k}
                    onClick={() =>
                      patchSku({
                        keywords:
                          skuDraft.keywords.length === 1
                            ? [""]
                            : skuDraft.keywords.filter((_, j) => j !== i),
                      })
                    }
                  />
                </div>
              ))}
              <s-stack direction="inline">
                <s-button
                  icon="plus"
                  disabled={skuDraft.keywords.length >= 10}
                  onClick={() => patchSku({ keywords: [...skuDraft.keywords, ""] })}
                >
                  Add keyword
                </s-button>
              </s-stack>
            </s-stack>
            <s-divider />
            <s-stack gap="small">
              <s-text type="strong">Narrow by SKU</s-text>
              <s-text color="subdued">
                Keep only the SKUs you mean, for example not containing
                &quot;branded&quot;.
              </s-text>
              {skuDraft.narrow.map((n, i) => (
                <div key={i} className="ks-narrow">
                  <s-select
                    label="Condition"
                    labelAccessibilityVisibility="exclusive"
                    value={n.op}
                    onChange={(e) => {
                      const op = e.currentTarget.value as SkuNarrowOp;
                      patchSku({
                        narrow: skuDraft.narrow.map((x, j) => (j === i ? { ...x, op } : x)),
                      });
                    }}
                  >
                    {SKU_NARROW_OPS.map((o) => (
                      <s-option key={o} value={o}>
                        {SKU_NARROW_LABEL[o]}
                      </s-option>
                    ))}
                  </s-select>
                  <s-text-field
                    label="Text"
                    labelAccessibilityVisibility="exclusive"
                    placeholder="branded"
                    value={n.value}
                    onInput={(e) => {
                      const value = e.currentTarget.value;
                      patchSku({
                        narrow: skuDraft.narrow.map((x, j) => (j === i ? { ...x, value } : x)),
                      });
                    }}
                  />
                  <s-button
                    variant="tertiary"
                    icon="delete"
                    accessibilityLabel="Remove rule"
                    onClick={() =>
                      patchSku({ narrow: skuDraft.narrow.filter((_, j) => j !== i) })
                    }
                  />
                </div>
              ))}
              <s-stack direction="inline">
                <s-button
                  icon="plus"
                  disabled={skuDraft.narrow.length >= 10}
                  onClick={() =>
                    patchSku({
                      narrow: [...skuDraft.narrow, { op: "NOT_CONTAINS", value: "" }],
                    })
                  }
                >
                  Add rule
                </s-button>
              </s-stack>
            </s-stack>
            <SourcePreview
              empty={skuKey ? null : "Add a SKU keyword to see matching variants."}
              loading={skuLoading}
              data={skuFetcher.data ?? null}
              money={money}
              noun="variant"
            />
            <ShowUpToRow
              id="sku-match"
              value={skuDraft.limit}
              onChange={(limit) => patchSku({ limit })}
            />
            <s-divider />
            <SourceMessageRow
              id="sku-match"
              draft={skuDraft}
              set={patchSku}
              saved={{
                headline: f.headline,
                description: f.description,
                buttonText: f.buttonText,
              }}
            />
            <SourceQuantityRow id="sku-match" draft={skuDraft} set={patchSku} />
          </s-stack>
        ) : null}
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={!skuKeywordsNow.length}
          onClick={saveSkuSource}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="sku-match-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Add source → Advanced → Metafields: which product metafield holds the products */}
      <s-modal id="metafield-modal" accessibilityLabel="Select metafields">
        <style>{SOURCE_CSS}</style>
        <s-stack gap="base">
          <div className="ks-head">
            <s-button
              variant="tertiary"
              icon="arrow-left"
              accessibilityLabel="Back to Advanced"
              onClick={() => {
                close("metafield-modal");
                setSourceView("ADVANCED");
                open("source-modal");
              }}
            />
            <s-stack gap="none">
              <s-text color="subdued">Metafields</s-text>
              <s-text type="strong">Select metafields</s-text>
            </s-stack>
          </div>
          <s-divider />
          <s-search-field
            label="Search metafields"
            labelAccessibilityVisibility="exclusive"
            placeholder="Search metafields"
            value={mfQuery}
            onInput={(e) => setMfQuery(e.currentTarget.value)}
          />
          {(() => {
            const q = mfQuery.trim().toLowerCase();
            const shown = d.metafieldRefs.filter(
              (m) =>
                !q ||
                m.name.toLowerCase().includes(q) ||
                m.key.toLowerCase().includes(q),
            );
            return shown.length ? (
              <s-choice-list
                label="Metafield"
                labelAccessibilityVisibility="exclusive"
                values={mfPicked ? [mfPicked] : []}
                onChange={(e) =>
                  setMfPicked(
                    (e.currentTarget as unknown as { values: string[] }).values[0] ?? "",
                  )
                }
              >
                {shown.map((m) => (
                  <s-choice key={m.key} value={m.key}>
                    {m.name}
                    <s-text slot="details">
                      {m.key} · {m.list ? "list of products" : "one product"}
                    </s-text>
                  </s-choice>
                ))}
              </s-choice-list>
            ) : (
              <s-text color="subdued">
                {d.metafieldRefs.length
                  ? "No metafields match your search."
                  : "No metafields available."}
              </s-text>
            );
          })()}
          <s-text color="subdued">
            Product metafields read the products in the order. Only metafields
            that hold products are listed.
          </s-text>
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={!mfPicked}
          onClick={() => {
            addRule({ rule: "METAFIELD", metafield: mfPicked });
            close("metafield-modal");
          }}
        >
          Select
        </s-button>
      </s-modal>


      {/* Add source → Related Products (like the reference): message and quantity */}
      <s-modal
        id="related-source-modal"
        accessibilityLabel={
          relatedDraft?.rule === "COMPLEMENTARY"
            ? "Complementary Products"
            : "Related Products"
        }
      >
        <style>{SOURCE_CSS}</style>
        {relatedDraft ? (
          <s-stack gap="base">
            {relatedDraft.rule === "COMPLEMENTARY" ? (
              <SourceHeader
                id="related-source"
                icon="link"
                auto
                title="Complementary Products"
                text="Goes with what they bought, picked by Shopify."
                tip="The products you paired with the ones in the order in Shopify's Search & Discovery app (complementary products)."
              />
            ) : (
              <SourceHeader
                id="related-source"
                icon="product-reference"
                auto
                title="Related Products"
                text="Similar to what they bought, picked by Shopify."
                tip="Shopify's Search & Discovery app recommends products similar to the ones in the order. Adjust them in the Search & Discovery app."
              />
            )}
            <s-divider />
            <SourceMessageRow
              id="related-source"
              draft={relatedDraft}
              set={(p) => setRelatedDraft((dr) => (dr ? { ...dr, ...p } : dr))}
              saved={{
                headline: f.headline,
                description: f.description,
                buttonText: f.buttonText,
              }}
            />
            <SourceQuantityRow
              id="related-source"
              draft={relatedDraft}
              set={(p) => setRelatedDraft((dr) => (dr ? { ...dr, ...p } : dr))}
            />
          </s-stack>
        ) : null}
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={!relatedDraft}
          onClick={saveRelatedSource}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="related-source-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Add source → Recently Viewed (like the reference): tracker status, message and quantity */}
      <s-modal id="recent-source-modal" accessibilityLabel="Recently Viewed">
        <style>{SOURCE_CSS}</style>
        {recentDraft ? (
          <s-stack gap="base">
            <SourceHeader
              id="recent-source"
              icon="view"
              auto
              title="Recently Viewed"
              text="Products they looked at before they bought."
              tip="Shows the products this shopper viewed in your store before buying, saved on the order by the Recently Viewed Tracker app embed. Works on the Thank you and Order status pages."
            />
            <s-divider />
            {(() => {
              const t = trackerFetcher.data;
              if (trackerFetcher.state !== "idle" || !t)
                return (
                  <div className="rv-box unknown">
                    <s-stack direction="inline" gap="small" alignItems="center">
                      <s-spinner accessibilityLabel="Checking the tracker" />
                      <s-text color="subdued">Checking the tracker…</s-text>
                    </s-stack>
                  </div>
                );
              if (t.on)
                return (
                  <div className="rv-box ok">
                    <s-stack gap="none">
                      <span className="rv-title">
                        <s-icon type="check-circle" tone="success" />
                        Tracker is on
                      </span>
                      <s-text color="subdued">
                        Viewed products are saved with each order.
                      </s-text>
                    </s-stack>
                    <s-button onClick={checkTracker}>Check again</s-button>
                  </div>
                );
              return (
                <div className={`rv-box ${t.on === false ? "warn" : "unknown"}`}>
                  <s-stack gap="none">
                    <span className="rv-title">
                      <s-icon
                        type="alert-circle"
                        tone={t.on === false ? "caution" : "neutral"}
                      />
                      {t.on === false
                        ? "Tracker is off"
                        : "Couldn't check the tracker"}
                    </span>
                    <s-text color="subdued">
                      {t.on === false
                        ? "Recently viewed products can't show until it's on."
                        : "Approve the app's new permission, or check App embeds in your theme."}
                    </s-text>
                  </s-stack>
                  <s-stack direction="inline" gap="small-200">
                    <s-button href={t.activateUrl} target="_blank">
                      Turn on tracker
                    </s-button>
                    <s-button onClick={checkTracker}>Check again</s-button>
                  </s-stack>
                </div>
              );
            })()}
            <s-divider />
            <SourceMessageRow
              id="recent-source"
              draft={recentDraft}
              set={(p) => setRecentDraft((dr) => (dr ? { ...dr, ...p } : dr))}
              saved={{
                headline: f.headline,
                description: f.description,
                buttonText: f.buttonText,
              }}
            />
            <SourceQuantityRow
              id="recent-source"
              draft={recentDraft}
              set={(p) => setRecentDraft((dr) => (dr ? { ...dr, ...p } : dr))}
            />
          </s-stack>
        ) : null}
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={!recentDraft}
          onClick={saveRecentSource}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="recent-source-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Add source → Upsell Products from Cart (like the reference): which bought product to offer more of */}
      <s-modal id="cart-source-modal" accessibilityLabel="Upsell Products from Cart">
        <style>{SOURCE_CSS}</style>
        {cartDraft ? (
          <s-stack gap="base">
            <SourceHeader
              id="cart-source"
              icon="cart-up"
              auto
              title="Upsell Products from Cart"
              text="More of what they already bought."
            />
            <s-divider />
            <s-grid
              gridTemplateColumns="minmax(0, 1fr) auto"
              gap="small"
              alignItems="center"
            >
              <s-stack gap="none">
                <s-text color="subdued">Offer more of</s-text>
                <s-text>
                  {cartDraft.pick ? CART_PICK_LABEL[cartDraft.pick] : "Not chosen"}
                </s-text>
              </s-stack>
              <s-button commandFor="cart-pick-popover">Choose</s-button>
            </s-grid>
            <s-popover id="cart-pick-popover" minInlineSize="280px">
              <s-box padding="base">
                <s-stack gap="base">
                  <s-choice-list
                    label="Offer more of"
                    values={cartDraft.pick ? [cartDraft.pick] : []}
                    onChange={(e) => {
                      const pick = (
                        e.currentTarget as unknown as { values: string[] }
                      ).values[0] as CartPick | undefined;
                      if (pick)
                        setCartDraft((dr) => (dr ? { ...dr, pick } : dr));
                    }}
                  >
                    {CART_PICKS.map((k) => (
                      <s-choice key={k} value={k}>
                        {CART_PICK_LABEL[k]}
                        <s-text slot="details">{CART_PICK_HINT[k]}</s-text>
                      </s-choice>
                    ))}
                  </s-choice-list>
                  <s-stack direction="inline" justifyContent="end">
                    <s-button
                      variant="primary"
                      commandFor="cart-pick-popover"
                      command="--hide"
                    >
                      Done
                    </s-button>
                  </s-stack>
                </s-stack>
              </s-box>
            </s-popover>
            {cartDraft.pick === "PICKED" ? (
              <s-stack gap="small">
                {cartDraft.products.length ? (
                  <s-stack direction="inline" gap="small-200">
                    {cartDraft.products.map((p) => (
                      <s-clickable-chip
                        key={p.id}
                        removable
                        accessibilityLabel={`Remove ${p.title}`}
                        onRemove={() =>
                          setCartDraft((dr) =>
                            dr
                              ? {
                                  ...dr,
                                  products: dr.products.filter((x) => x.id !== p.id),
                                }
                              : dr,
                          )
                        }
                      >
                        {p.title}
                      </s-clickable-chip>
                    ))}
                  </s-stack>
                ) : (
                  <s-text color="subdued">No products picked yet.</s-text>
                )}
                <s-stack direction="inline">
                  <s-button onClick={pickCartProducts}>
                    {cartDraft.products.length ? "Edit products" : "Select products"}
                  </s-button>
                </s-stack>
              </s-stack>
            ) : null}
            <s-divider />
            <SourceMessageRow
              id="cart-source"
              draft={cartDraft}
              set={(p) => setCartDraft((dr) => (dr ? { ...dr, ...p } : dr))}
              saved={{
                headline: f.headline,
                description: f.description,
                buttonText: f.buttonText,
              }}
            />
          </s-stack>
        ) : null}
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={
            !cartDraft?.pick ||
            (cartDraft.pick === "PICKED" && !cartDraft.products.length)
          }
          onClick={saveCartSource}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="cart-source-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Add source → Keyword Search (like the reference): rules or a query, products looked up live */}
      <s-modal id="search-source-modal" accessibilityLabel="Keyword Search">
        <style>{SOURCE_CSS}</style>
        {sourceDraft?.rule === "LIVE_SEARCH" ? (
          <s-stack gap="base">
            <SourceHeader
              id="search-source"
              icon="search"
              title="Keyword Search"
              text="Products that match a storefront search."
              tip="Shoppers are offered the active products that match when the offer shows, so new matching products show up too."
            />
            <s-divider />
            <div className="ks-bar">
              <s-text type="strong">Products to offer</s-text>
              <Pills
                label="How to choose products"
                value={sourceDraft.search.mode}
                options={[
                  { key: "RULES", label: "Build with rules" },
                  { key: "QUERY", label: "Write query" },
                ]}
                onChange={(mode) =>
                  setSearch({
                    mode,
                    // Write query starts from the rules built so far.
                    ...(mode === "QUERY" && !sourceDraft.search.query.trim()
                      ? {
                          query: buildSearchQuery({
                            ...sourceDraft.search,
                            mode: "RULES",
                          }),
                        }
                      : {}),
                  })
                }
              />
            </div>
            {sourceDraft.search.mode === "RULES" ? (
              <>
                {sourceDraft.search.rules.length > 1 ? (
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-text color="subdued">Products must match</s-text>
                    <Pills
                      label="Products must match"
                      value={sourceDraft.search.match}
                      options={[
                        { key: "ALL", label: "All rules" },
                        { key: "ANY", label: "Any rule" },
                      ]}
                      onChange={(match) => setSearch({ match })}
                    />
                  </s-stack>
                ) : null}
                {sourceDraft.search.rules.map((r, i) => (
                  <SearchRuleCard
                    key={i}
                    r={r}
                    tags={d.productTags}
                    types={d.productTypes}
                    currency={d.currency}
                    onChange={(next) =>
                      setSearch({
                        rules: sourceDraft.search.rules.map((x, j) =>
                          j === i ? next : x,
                        ),
                      })
                    }
                    onRemove={() =>
                      setSearch({
                        rules: sourceDraft.search.rules.filter(
                          (_, j) => j !== i,
                        ),
                      })
                    }
                  />
                ))}
                <s-stack direction="inline">
                  <s-button
                    icon="plus"
                    disabled={sourceDraft.search.rules.length >= 10}
                    onClick={() =>
                      setSearch({
                        rules: [
                          ...sourceDraft.search.rules,
                          { field: "TAG", op: "ANY", values: [] },
                        ],
                      })
                    }
                  >
                    Add rule
                  </s-button>
                </s-stack>
              </>
            ) : (
              <s-text-area
                label="Search query"
                placeholder="tag:summer -tag:sale product_type:Snowboard"
                details="Shopify's product search. Only active products are offered."
                rows={3}
                value={sourceDraft.search.query}
                onInput={(e) => setSearch({ query: e.currentTarget.value })}
              />
            )}
            <SourcePreview
              empty={
                sourceKey
                  ? null
                  : sourceDraft.search.mode === "RULES"
                    ? "Add a rule to see which products match."
                    : "Write a query to see which products match."
              }
              loading={sourceLoading}
              data={sourceFetcher.data ?? null}
              money={money}
            />
            <s-divider />
            <SourceMessageRow
              id="search-source"
              draft={sourceDraft}
              set={patchSource}
              saved={{
                headline: f.headline,
                description: f.description,
                buttonText: f.buttonText,
              }}
            />
            <SourceQuantityRow
              id="search-source"
              draft={sourceDraft}
              set={patchSource}
            />
          </s-stack>
        ) : null}
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={!sourceKey}
          onClick={saveSource}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="search-source-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Metafields Upsell / More From the Same: their settings */}
      <AppDialog
        id="rule-modal"
        heading={RULE_LABEL[ruleDraft.rule]}
        footer={
          <>
            <button type="button" className="ap-btn" onClick={() => close("rule-modal")}>
              Cancel
            </button>
            <button
              type="button"
              className="ap-btn primary"
              disabled={
                (ruleDraft.rule === "METAFIELD" ||
                  ruleDraft.match === "METAFIELD") &&
                !isMetafieldKey(ruleDraft.metafield.trim())
              }
              onClick={() => {
                const needsKey =
                  ruleDraft.rule === "METAFIELD" || ruleDraft.match === "METAFIELD";
                addRule({
                  rule: ruleDraft.rule,
                  ...(needsKey ? { metafield: ruleDraft.metafield.trim() } : {}),
                  ...(ruleDraft.rule === "SAME" ? { match: ruleDraft.match } : {}),
                });
                close("rule-modal");
              }}
            >
              Save
            </button>
          </>
        }
      >
        <s-stack gap="base">
          {ruleDraft.rule === "SAME" ? (
            <s-select
              label="Products must share"
              value={ruleDraft.match}
              onChange={(e) =>
                setRuleDraft({
                  ...ruleDraft,
                  match: e.currentTarget.value as SameMatch,
                })
              }
            >
              <s-option value="VENDOR">Vendor (brand)</s-option>
              <s-option value="TYPE">Product type</s-option>
              <s-option value="METAFIELD">
                A metafield (author, series …)
              </s-option>
            </s-select>
          ) : null}
          {ruleDraft.rule === "METAFIELD" || ruleDraft.match === "METAFIELD" ? (
            <s-text-field
              label="Metafield"
              placeholder={
                ruleDraft.rule === "METAFIELD"
                  ? "e.g. custom.related_products"
                  : "e.g. custom.author"
              }
              details={
                ruleDraft.rule === "METAFIELD"
                  ? "namespace.key of a product reference (or list of product references) metafield."
                  : "namespace.key of a product metafield. Turn on filtering for it in Settings → Custom data so products can be found by it."
              }
              value={ruleDraft.metafield}
              error={
                ruleDraft.metafield &&
                !isMetafieldKey(ruleDraft.metafield.trim())
                  ? "Use namespace.key, e.g. custom.author"
                  : undefined
              }
              onInput={(e) =>
                setRuleDraft({ ...ruleDraft, metafield: e.currentTarget.value })
              }
            />
          ) : null}
        </s-stack>
      </AppDialog>

      {/* Placements: same cards and popup as Templates → Create custom.
          A click on the backdrop closes it; Esc is the keyboard way (built into <dialog>). */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog
        id="placements-modal"
        className="ap-dialog st-dialog"
        aria-labelledby="placements-heading"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="ap-head">
          <h2 id="placements-heading" className="ap-heading">
            Select placements
          </h2>
          <button
            type="button"
            className="ap-close"
            aria-label="Close"
            onClick={() => close("placements-modal")}
          >
            <s-icon type="x" />
          </button>
        </div>
        <div className="ap-body">
          <PlacementCards
            question="Where should this offer be shown?"
            choices={PLACEMENT_CHOICES}
            value={placementDraft}
            onChange={setPlacementDraft}
          />
          {f.placements.length && !choiceOf(f.placements) ? (
            <p className="st-note-line">
              Currently on:{" "}
              {PLACEMENTS.filter((p) => f.placements.includes(p))
                .map((p) => PLACEMENT_LABEL[p])
                .join(", ")}
              . Pick one to change it.
            </p>
          ) : null}
        </div>
        <div className="ap-foot">
          <button
            type="button"
            className="ap-btn"
            onClick={() => close("placements-modal")}
          >
            Cancel
          </button>
          <button
            type="button"
            className="ap-btn primary"
            disabled={!placementDraft}
            onClick={() => {
              const choice = PLACEMENT_CHOICES.find(
                (c) => c.key === placementDraft,
              );
              if (!choice) return;
              set("placements", [...choice.placements]);
              close("placements-modal");
            }}
          >
            Select
          </button>
        </div>
      </dialog>

      {/* Global discount */}
      <AppDialog
        id="global-discount-modal"
        heading="Global discount"
        footer={
          <>
            <button type="button" className="ap-btn" onClick={() => close("global-discount-modal")}>
              Cancel
            </button>
            <button
              type="button"
              className="ap-btn primary"
              onClick={() => {
                saveGlobal("globalDiscount", globalDraft);
                close("global-discount-modal");
              }}
            >
              Save
            </button>
          </>
        }
      >
        <s-stack gap="base">
          <s-text>
            Used for every strategy that has no discount of its own. Leave empty
            for none.
          </s-text>
          <s-number-field
            label="Discount"
            suffix="%"
            min={0}
            max={100}
            value={globalDraft}
            onInput={(e) => setGlobalDraft(e.currentTarget.value)}
          />
        </s-stack>
      </AppDialog>

      {/* Product-specific discounts */}
      <AppDialog
        id="product-discounts-modal"
        heading="Product-specific discounts"
        footer={
          <>
            <button type="button" className="ap-btn" onClick={() => close("product-discounts-modal")}>
              Cancel
            </button>
            <button
              type="button"
              className="ap-btn primary"
              onClick={() => {
                saveGlobal("productDiscounts", JSON.stringify(pdDraft));
                close("product-discounts-modal");
              }}
            >
              Save
            </button>
          </>
        }
      >
        <s-stack gap="base">
          <s-text>
            These win over the global discount for strategies without their own
            discount.
          </s-text>
          {pdDraft.map((p, i) => (
            <s-grid
              key={p.id}
              gridTemplateColumns="minmax(0, 1fr) 110px auto"
              gap="small"
              alignItems="center"
            >
              <s-text>{p.title}</s-text>
              <s-number-field
                label={`Discount for ${p.title}`}
                labelAccessibilityVisibility="exclusive"
                suffix="%"
                min={0}
                max={100}
                value={String(p.percent)}
                onInput={(e) =>
                  setPdDraft(
                    pdDraft.map((x, j) =>
                      j === i
                        ? {
                            ...x,
                            percent: Math.max(
                              0,
                              Math.min(100, Number(e.currentTarget.value) || 0),
                            ),
                          }
                        : x,
                    ),
                  )
                }
              />
              <s-button
                variant="tertiary"
                icon="delete"
                accessibilityLabel={`Remove ${p.title}`}
                onClick={() => setPdDraft(pdDraft.filter((_, j) => j !== i))}
              />
            </s-grid>
          ))}
          <s-stack direction="inline">
            <s-button icon="plus" onClick={addProductDiscounts}>
              Choose products
            </s-button>
          </s-stack>
        </s-stack>
      </AppDialog>

      {navigation.state === "submitting" ? (
        <s-spinner accessibilityLabel="Saving" />
      ) : null}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
