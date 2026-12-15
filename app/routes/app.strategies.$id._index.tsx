import { useEffect, useRef, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { StateSaveBar, useResyncOnLoad } from "../components/state-save-bar";
import {
  Form,
  redirect,
  useActionData,
  useFetcher,
  useLoaderData,
  useNavigation,
  useSubmit,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { endTestsFor } from "../models/split-tests.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { discountedPrice } from "../lib/shared";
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
  parseMarkets,
  parseModules,
  parseRules,
  isMetafieldKey,
  RULE_PLACEMENTS,
  FILTER_UNAVAILABLE,
  PICK_FILTERS,
  VALUE_FILTERS,
  utcToZoned,
  zoneLabel,
  zonedToUtc,
  type CompareOp,
  type Condition,
  type ConditionType,
  type ModuleKind,
  type OfferModule,
  type OfferRule,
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
import { DateField } from "../components/date-range-picker";

/* ------------------------------------------------------------------ form */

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
  headline: string;
  description: string;
  buttonText: string;
  discountType: string;
  discountValue: number;
  discountCode: string;
  stackWithSale: boolean;
  buyQty: number;
  getQty: number;
  getPercent: number;
  maxQuantity: number | null;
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

/** Placement groups as shown in the editor (thank-you + order status go together). */
const PLACEMENT_GROUPS: {
  key: string;
  section: "Post-purchase" | "Checkout" | "Tracking";
  label: string;
  values: Placement[];
  text: string;
}[] = [
  {
    key: "pp",
    section: "Post-purchase",
    label: "One-Click Upsell",
    values: ["POST_PURCHASE"],
    text: "A one-click add-on offer shown right after checkout, before the thank-you page.",
  },
  {
    key: "ty",
    section: "Post-purchase",
    label: "Thank You Page + Order Status Page",
    values: ["THANK_YOU", "ORDER_STATUS"],
    text: "A recommended-products card on the thank-you page and on the order-status page customers return to.",
  },
  {
    key: "co",
    section: "Checkout",
    label: "Checkout Upsell",
    values: ["CHECKOUT"],
    text: "Recommended products in the checkout order summary.",
  },
  {
    key: "cb",
    section: "Checkout",
    label: "Checkbox Upsell",
    values: ["CHECKBOX"],
    text: "A single tick-to-add offer inside checkout - shoppers tick a checkbox to add the product and untick to remove it, with no page reload. Shows the strategy's first product, so give it its own strategy.",
  },
  {
    key: "fs",
    section: "Checkout",
    label: "Free Shipping Upsell",
    values: ["FREE_SHIPPING"],
    text: "A one-click add-on that helps customers reach the free-shipping threshold at checkout.",
  },
  {
    key: "tr",
    section: "Tracking",
    label: "Tracking Page",
    values: ["TRACKING"],
    text: "Recommended products on your branded shipment-tracking page.",
  },
];
const PLACEMENT_SECTIONS = ["Post-purchase", "Checkout", "Tracking"] as const;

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

const MODULE_LABEL: Record<ModuleKind, string> = {
  SINGLE: "Single Product Upsell",
  GROUP: "Group of Products",
  COLLECTION: "Collection Upsell",
  TAGS: "Product Tags",
  SEARCH: "Search Query Upsell",
  ON_SALE: "On-Sale Products",
};

const RULE_LABEL: Record<RuleKind, string> = {
  BEST_PRODUCT: "Best Product",
  RECENT: "Recently Viewed Products",
  CART: "Upsell Products from Cart",
  METAFIELD: "Metafields Upsell",
  SAME: "More From the Same",
  CLERK: "Clerk.io Recommendations",
  RELEWISE: "Relewise Recommendations",
  STORE_WIDE: "Store-Wide Discount",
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
  if (r.rule === "CART") return "More of what the customer just bought";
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

/** "Select a filter" - the customer filters, grouped like the reference. */
const FILTER_KINDS: {
  key: ConditionType;
  group: string;
  label: string;
  text: string;
}[] = [
  {
    key: "ORDER_TOTAL",
    group: "Order",
    label: "Order Total",
    text: "Show the offer to customers whose order total is over or under a specific amount.",
  },
  {
    key: "ORDER_QTY",
    group: "Order",
    label: "Order Quantity",
    text: "Show the offer to customers who bought a certain number of items in their order.",
  },
  {
    key: "DISCOUNT_CODE",
    group: "Order",
    label: "Discount Code Used",
    text: "Show the offer only when the customer used one of the discount codes you specify.",
  },
  {
    key: "ORDER_TAGS",
    group: "Order",
    label: "Order Tags",
    text: "Show the offer when the order contains products carrying specific tags.",
  },
  {
    key: "NO_TAGS",
    group: "Order",
    label: "Order Does Not Contain Tags",
    text: "Hide the offer when the order contains products carrying any of these product tags (tags on the products, not on the order) — e.g. don't upsell to orders with gift cards.",
  },
  {
    key: "PRODUCTS",
    group: "Product",
    label: "Products in Cart",
    text: "Show the offer only when specific products — or specific sizes and colours of them — are in the customer's order.",
  },
  {
    key: "NOT_PRODUCTS",
    group: "Product",
    label: "Products not in Cart",
    text: "Show the offer only when specific products — or specific sizes and colours of them — are NOT in the customer's order.",
  },
  {
    key: "PRODUCT_QTY",
    group: "Product",
    label: "Product Quantity",
    text: "Show the offer based on how many of a specific product (all variants) the customer ordered (e.g. bought exactly one).",
  },
  {
    key: "TYPE",
    group: "Product",
    label: "Products in Type",
    text: "Show the offer when the order contains a product of a specific product type.",
  },
  {
    key: "NOT_TYPE",
    group: "Product",
    label: "Products not in Type",
    text: "Show the offer when the order contains no product of a specific product type.",
  },
  {
    key: "COLLECTION",
    group: "Collection",
    label: "Products in Collection",
    text: "Show the offer when the order contains any product from a specific collection.",
  },
  {
    key: "NOT_COLLECTION",
    group: "Collection",
    label: "Products not in Collection",
    text: "Show the offer when the order contains no products from a specific collection.",
  },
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

/** Strategy Discount slider: thin grey track, red fill up to the value. */
const RANGE_CSS = `
.sd-range{-webkit-appearance:none;appearance:none;width:100%;height:20px;margin:0;background:transparent;cursor:pointer}
.sd-range::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:linear-gradient(to right,#e51c00 var(--sd-fill),#e3e3e3 var(--sd-fill))}
.sd-range::-moz-range-track{height:4px;border-radius:2px;background:#e3e3e3}
.sd-range::-moz-range-progress{height:4px;border-radius:2px;background:#e51c00}
.sd-range::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;margin-top:-6px;border-radius:50%;background:#fff;border:1px solid #8a8a8a;box-shadow:0 1px 2px rgba(0,0,0,.15);opacity:0;transition:opacity .1s}
.sd-range::-moz-range-thumb{width:16px;height:16px;border-radius:50%;background:#fff;border:1px solid #8a8a8a;opacity:0}
.sd-range:hover::-webkit-slider-thumb,.sd-range:focus-visible::-webkit-slider-thumb{opacity:1}
.sd-range:hover::-moz-range-thumb,.sd-range:focus-visible::-moz-range-thumb{opacity:1}
.sd-range:focus-visible{outline:2px solid #005bd3;outline-offset:2px;border-radius:4px}
`;

/** Scoped styles for the offer modal list (like the reference). */
const OFFER_CSS = `
.om-list{border:1px solid #e3e3e3;border-radius:8px;max-height:316px;overflow:auto}
.om-group{position:sticky;top:0;z-index:1;padding:6px 16px;background:#f7f7f7;border-bottom:1px solid #e3e3e3;font-size:12px;line-height:16px;font-weight:600;color:#616161}
.om-row{all:unset;box-sizing:border-box;width:100%;display:grid;grid-template-columns:20px minmax(0,1fr);gap:10px;align-items:start;padding:10px 16px;border-bottom:1px solid #ebebeb;cursor:pointer;font-size:13px;line-height:20px;color:#303030}
.om-list > div:last-child .om-row:last-child{border-bottom:0}
.om-row:hover:not([aria-disabled="true"]){background:#f7f7f7}
.om-row:focus-visible{outline:2px solid #005bd3;outline-offset:-2px}
.om-row[aria-disabled="true"]{cursor:default;color:#b5b5b5}
.om-row[aria-checked="true"]{background:#f1f1f1}
.om-box{width:16px;height:16px;margin-top:2px;border:1px solid #8a8a8a;border-radius:4px;background:#fff;display:grid;place-items:center;box-sizing:border-box;color:#fff}
.om-row[aria-checked="true"] .om-box{background:#303030;border-color:#303030}
.om-row[aria-disabled="true"] .om-box{border-color:#d4d4d4;background:#fafafa}
.om-title,.om-text,.om-warn{display:block}
.om-title{font-weight:550}
.om-text{color:#616161}
.om-row[aria-disabled="true"] .om-text{color:#b5b5b5}
.om-warn{color:#b28400;font-size:12px;line-height:16px;margin-top:2px}
.om-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;border-top:1px solid #e3e3e3;padding-top:12px}
.om-count{color:#616161;font-size:13px}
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

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const offer = await db.offer.findFirst({ where: { id: params.id, shop } });
  if (!offer) throw redirect("/app/strategies");

  const [settings, others, res] = await Promise.all([
    getSettings(shop),
    db.offer.findMany({
      where: { shop, id: { not: offer.id } },
      select: { id: true, title: true },
      orderBy: { updatedAt: "desc" },
    }),
    admin.graphql(`#graphql
      query StrategyEditorShop { shop { currencyCode shipsToCountries ianaTimezone } }`),
  ]);
  const shopData = (await res.json()).data?.shop;
  const shopTz = (shopData?.ianaTimezone as string) || "UTC";
  const tz = offer.scheduleTz || shopTz;
  const start = utcToZoned(offer.startsAt, tz);
  const end = utcToZoned(offer.endsAt, tz);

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
  // Live prices for the preview.
  if (modules.length) {
    const pr = await admin.graphql(
      `#graphql
      query StrategyModulePrices($ids: [ID!]!) { nodes(ids: $ids) { ... on ProductVariant { id price } } }`,
      { variables: { ids: modules.map((m) => m.variantId).filter(Boolean) } },
    );
    const nodes = ((await pr.json()).data?.nodes ?? []) as ({
      id?: string;
      price?: string;
    } | null)[];
    const price = new Map(
      nodes.filter((n) => n?.id).map((n) => [n!.id!, Number(n!.price)]),
    );
    modules = modules.map((m) => ({
      ...m,
      price: price.get(m.variantId) ?? m.price,
    }));
  }
  const conditions = parseConditions(offer.conditions);
  const connected = await connectedIntegrations(shop).catch(
    () => [] as string[],
  );
  const shopMarkets = await shopMarketCountries(admin);
  const inMarkets = new Set(shopMarkets.flatMap((m) => m.countries));
  // Variant B of a split test: link back to the test.
  const splitTest = await db.splitTest.findFirst({
    where: { shop, variantId: offer.id, status: { in: ["DRAFT", "RUNNING"] } },
    select: { id: true, name: true, status: true },
  });

  return {
    splitTest,
    connected,
    id: offer.id,
    currency: (shopData?.currencyCode as string) || "USD",
    // Shopify Markets (each with its currency), then countries it ships to outside them.
    markets: shopMarkets,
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
      buildMode: offer.buildMode === "GUIDED" ? "GUIDED" : "ADVANCED",
      markets: parseMarkets(offer.market),
      placements: parsePlacements(offer.placements),
      audience: conditions.length ? "FILTER" : "ALL",
      conditions,
      modules,
      rules: parseRules(offer.modules),
      headline: offer.headline,
      description: offer.description,
      buttonText: offer.buttonText,
      discountType: offer.discountType,
      discountValue: offer.discountValue,
      discountCode: offer.discountCode,
      stackWithSale: offer.stackWithSale,
      buyQty: offer.buyQty,
      getQty: offer.getQty,
      getPercent: offer.getPercent,
      maxQuantity: offer.maxQuantity,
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

  if (intent === "delete") {
    await endTestsFor(shop, [String(params.id)]);
    await db.offer.deleteMany({ where: { id: params.id, shop } });
    return redirect("/app/strategies");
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

  const first = modules[0];
  await db.offer.updateMany({
    where: { id: params.id, shop },
    data: {
      title: str(f.title, 120) || "Untitled Strategy",
      status,
      active: status === "ACTIVE",
      buildMode: f.buildMode === "GUIDED" ? "GUIDED" : "ADVANCED",
      market: markets.length ? [...new Set(markets)].join(",") : "ALL",
      placements: JSON.stringify(placements),
      conditions: JSON.stringify(conditions),
      modules: JSON.stringify([...modules, ...rules]),
      // First module mirrors into the old single-product fields.
      productId: first?.productId ?? "",
      variantId: first?.variantId ?? "",
      productTitle: first?.title ?? "",
      productImage: first?.image ?? null,
      triggerType: "ALL",
      headline: str(f.headline, 160),
      description: str(f.description, 300),
      buttonText: str(f.buttonText, 40) || "Add to order",
      discountType: DISCOUNT_TYPES.includes(f.discountType)
        ? f.discountType
        : "PERCENTAGE",
      discountValue,
      discountCode: str(f.discountCode, 40).toUpperCase(),
      stackWithSale: !!f.stackWithSale,
      buyQty: Math.max(1, Math.min(10, Math.round(Number(f.buyQty) || 1))),
      getQty: Math.max(1, Math.min(10, Math.round(Number(f.getQty) || 1))),
      getPercent: Math.max(0, Math.min(100, Number(f.getPercent) || 0)),
      maxQuantity:
        f.maxQuantity == null || !(Number(f.maxQuantity) > 0)
          ? null
          : Math.min(99, Math.round(Number(f.maxQuantity))),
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
    },
  });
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
/** Chosen countries as chips: a whole Shopify Market by its name and currency, other countries one by one. */
function marketChips(
  chosen: string[],
  markets: Array<{
    name: string;
    currency: string | null;
    countries: string[];
  }>,
) {
  const left = new Set(chosen);
  const chips: string[] = [];
  for (const m of markets) {
    if (m.countries.every((c) => left.has(c))) {
      chips.push(
        `${m.countries.length === 1 ? `${flag(m.countries[0])} ` : ""}${m.name}${m.currency ? ` · ${m.currency}` : ""}`,
      );
      m.countries.forEach((c) => left.delete(c));
    }
  }
  return [...chips, ...[...left].map((c) => `${flag(c)} ${region(c)}`)];
}

const flag = (code: string) =>
  code.length === 2
    ? String.fromCodePoint(
        ...[...code.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)),
      )
    : "";

function Card({
  heading,
  description,
  aside,
  children,
}: {
  heading: React.ReactNode;
  description?: React.ReactNode;
  aside?: React.ReactNode;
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
            <s-heading>{heading}</s-heading>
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

function SentenceChip({
  text,
  onClick,
  empty = false,
}: {
  text: string;
  onClick: () => void;
  empty?: boolean;
}) {
  return (
    <s-stack direction="inline">
      <s-button
        variant={empty ? "tertiary" : "secondary"}
        icon="edit"
        onClick={onClick}
      >
        {text}
      </s-button>
    </s-stack>
  );
}

type PickedProduct = {
  id: string;
  title: string;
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

/** Phone frame around the preview (the screen scrolls on its own). */
const PHONE_CSS = `
.pv-phone{width:264px;border:1px solid #d4d4d4;border-radius:28px;background:#f3f3f3;padding:8px 6px 6px;box-sizing:border-box}
.pv-notch{width:40px;height:4px;border-radius:2px;background:#c9c9c9;margin:0 auto 7px}
.pv-screen{background:#fff;border-radius:20px;max-height:min(520px,calc(100vh - 220px));overflow-x:hidden;overflow-y:auto;scrollbar-width:thin}
.pv-title{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pv-row{display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:10px;align-items:center}
.pv-row.pv-stacked{grid-template-columns:40px minmax(0,1fr)}
.pv-row.pv-stacked .pv-act{grid-column:1/-1}
.pv-info{min-width:0;font-size:13px;line-height:18px;color:#303030}
.pv-was,.pv-now,.pv-note{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pv-was{font-size:12px;line-height:16px;color:#8a8a8a;text-decoration:line-through}
.pv-now{font-weight:600}
.pv-note{font-size:12px;line-height:16px;color:#8a8a8a;white-space:normal}
`;

function Preview({
  f,
  currency,
  tab,
  setTab,
  onCustomize,
}: {
  f: StrategyForm;
  currency: string;
  tab: PreviewTab;
  setTab: (t: PreviewTab) => void;
  onCustomize: () => void;
}) {
  const money = (n: number) => formatMoney(n, currency);
  const tabs = PREVIEW_TABS.filter((t) =>
    t.placements.some((p) => f.placements.includes(p)),
  );
  const current = tabs.find((t) => t.key === tab) ?? tabs[0] ?? PREVIEW_TABS[0];
  const placement =
    current.placements.find((p) => f.placements.includes(p)) ??
    current.placements[0];
  // Products first, then the modules that pick products per order (a stand-in
  // row, as their products depend on the order).
  const all = [
    ...f.modules.map((m) => ({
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
  const buttonText = f.buttonText || "Add to order";

  const price = (m: (typeof all)[number]) =>
    m.note ? (
      <s-text color="subdued">{m.note}</s-text>
    ) : m.price > 0 ? (
      <s-stack direction="inline" gap="small-200">
        {m.final < m.price ? (
          <s-text type="redundant" color="subdued">
            {money(m.price)}
          </s-text>
        ) : null}
        <s-text type="strong">{money(m.final)}</s-text>
      </s-stack>
    ) : null;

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

  /** The big card of the one-click page. */
  const card = (m: (typeof all)[number], small = false) => (
    <s-box key={m.productId} border="base" borderRadius="base" padding="small">
      <s-stack gap="small-200">
        {pct > 0 && !m.note ? (
          <s-stack direction="inline">
            <s-badge tone="success">-{Math.round(pct)}%</s-badge>
          </s-stack>
        ) : null}
        {m.image ? (
          <s-image
            src={m.image}
            alt=""
            aspectRatio="1"
            objectFit="contain"
            borderRadius="base"
          />
        ) : (
          <s-box
            blockSize={small ? "72px" : "140px"}
            background="subdued"
            borderRadius="base"
          />
        )}
        <s-text type="strong">{m.title}</s-text>
        {!small && f.description ? (
          <s-text color="subdued">{f.description}</s-text>
        ) : null}
        {price(m)}
        <s-button variant="primary" icon="plus">
          {buttonText}
        </s-button>
      </s-stack>
    </s-box>
  );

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
            ? "These modules don't show on this placement."
            : "Add a product module to preview the offer."}
        </span>
      </s-paragraph>
    </s-box>
  );

  const store = (
    <s-stack direction="inline" gap="small-200" alignItems="center">
      <span
        aria-hidden="true"
        style={{
          width: 16,
          height: 16,
          borderRadius: 3,
          background: "#1a1a1a",
          display: "inline-block",
        }}
      />
      <s-text type="strong">My Store</s-text>
    </s-stack>
  );

  let screen;
  if (current.key === "co") {
    const sum = (label: string, value: string, strong = false) => (
      <s-grid gridTemplateColumns="1fr auto" gap="small">
        <s-text
          type={strong ? "strong" : undefined}
          color={strong ? undefined : "subdued"}
        >
          {label}
        </s-text>
        <s-text
          type={strong ? "strong" : undefined}
          color={strong ? undefined : "subdued"}
        >
          {value}
        </s-text>
      </s-grid>
    );
    screen = (
      <s-stack gap="base">
        {store}
        <s-stack gap="small-200">
          <s-text type="strong">Order summary</s-text>
          {sum("Subtotal", money(499))}
          {sum("Shipping", money(39))}
          <s-divider />
          {sum("Total", money(538), true)}
        </s-stack>
        <s-box background="subdued" borderRadius="base" padding="small">
          <s-stack gap="small">
            <s-heading>
              {f.headline || "Don't miss out on our most loved"}
            </s-heading>
            {all.length ? all.slice(0, 5).map((m) => row(m)) : empty}
          </s-stack>
        </s-box>
      </s-stack>
    );
  } else {
    const items = all.slice(
      0,
      current.key === "pp" ? (f.productSelection === "GRID" ? 4 : 1) : 4,
    );
    screen = (
      <s-stack gap="small">
        {store}
        <s-divider />
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-icon type="check-circle-filled" tone="success" />
          <s-text type="strong">Thank you, Taylor!</s-text>
        </s-stack>
        <s-stack gap="none">
          <s-text type="strong">{f.headline || "Before you go..."}</s-text>
          <s-text color="subdued">
            {current.key === "pp"
              ? "Add these items to your order"
              : "Add more to the order you just placed"}
          </s-text>
        </s-stack>
        {f.countdownMinutes && current.key === "pp" ? (
          <s-stack alignItems="center">
            <s-text color="subdued">
              Offer ends in {f.countdownMinutes}:00
            </s-text>
          </s-stack>
        ) : null}
        {!items.length ? (
          empty
        ) : current.key === "ty" ? (
          <s-stack gap="small">{items.map((m) => row(m, buttonText))}</s-stack>
        ) : items.length > 1 ? (
          <s-grid
            gridTemplateColumns="minmax(0, 1fr) minmax(0, 1fr)"
            gap="small-200"
          >
            {items.map((m) => card(m, true))}
          </s-grid>
        ) : (
          card(items[0])
        )}
      </s-stack>
    );
  }

  return (
    <s-stack gap="small" alignItems="center">
      <style>{PHONE_CSS}</style>
      {tabs.length > 1 ? (
        <s-stack gap="small-300" alignItems="center">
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
      <div
        className="pv-phone"
        role="group"
        aria-label={`Preview of the ${current.caption}`}
      >
        <div className="pv-notch" />
        <div className="pv-screen">
          <s-box padding="base">{screen}</s-box>
        </div>
      </div>
      <s-button icon="edit" onClick={onCustomize}>
        Customize
      </s-button>
      <s-text color="subdued">Preview - {current.caption}</s-text>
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
  const [whoOpen, setWhoOpen] = useState(true);
  const [collapsed, setCollapsed] = useState<number[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(true);
  // Guided sentence hides everything below the sentence until "Advanced settings" is opened (like the reference).
  const [guidedMore, setGuidedMore] = useState(false);
  const [showGlobal, setShowGlobal] = useState(true);
  const [marketDraft, setMarketDraft] = useState<string[]>([]);
  const [placementDraft, setPlacementDraft] = useState<Placement[]>([]);
  const [marketSearch, setMarketSearch] = useState("");
  // Markets "chosen" yet ([] means all markets once chosen). Existing setups count as chosen.
  const [marketsChosen, setMarketsChosen] = useState(
    () => d.form.markets.length > 0 || d.form.placements.length > 0,
  );
  const [audienceDraft, setAudienceDraft] = useState<"ALL" | "SPEND">("ALL");
  const [spendDraft, setSpendDraft] = useState("");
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
  const open = (id: string) =>
    (
      document.getElementById(id) as
        (HTMLElement & { showOverlay?: () => void }) | null
    )?.showOverlay?.();
  const close = (id: string) =>
    (
      document.getElementById(id) as
        (HTMLElement & { hideOverlay?: () => void }) | null
    )?.hideOverlay?.();
  const groupOn = (g: (typeof PLACEMENT_GROUPS)[number], list: Placement[]) =>
    g.values.every((v) => list.includes(v));
  const ready = marketsChosen && f.placements.length > 0;

  async function pickProducts(
    replaceIndex?: number,
    kind: ModuleKind = "SINGLE",
  ) {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: replaceIndex === undefined && kind !== "SINGLE",
      filter: { variants: false },
      action: "select",
    })) as unknown as PickedProduct[] | undefined;
    if (!selected?.length) return;
    const picked: OfferModule[] = selected.map((p) => ({
      productId: p.id,
      variantId: p.variants?.[0]?.id ?? "",
      title: p.title,
      image: p.images?.[0]?.originalSrc || p.images?.[0]?.url || null,
      price: Number(p.variants?.[0]?.price ?? 0),
      kind,
    }));
    addModules(picked, replaceIndex);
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

  async function pickCollection() {
    const selected = (await shopify.resourcePicker({
      type: "collection",
      multiple: false,
      action: "select",
    })) as unknown as { id: string }[] | undefined;
    if (!selected?.length) return;
    collectionFetcher.submit(
      { intent: "collectionProducts", collectionId: selected[0].id },
      { method: "post" },
    );
  }

  // "What do you want to offer?": add the chosen kind of module.
  function addOfferModule(kind: OfferKindKey) {
    close("offer-modal");
    if (kind === "SINGLE" || kind === "GROUP")
      void pickProducts(undefined, kind);
    if (kind === "COLLECTION") void pickCollection();
    if (kind === "TAGS") {
      setTagDraft("");
      setTagHide("");
      open("tag-modal");
    }
    if (kind === "SEARCH") {
      setSearchDraft("");
      open("search-modal");
    }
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
    if (f.rules.some((r) => r.rule === rule)) {
      shopify.toast.show(`${RULE_LABEL[rule]} is already added`);
      return;
    }
    if (rule === "METAFIELD" || rule === "SAME") {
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

  function addCondition(type: ConditionType) {
    const group = 1;
    const c: Condition =
      type === "ORDER_TOTAL"
        ? { type, op: "GTE", amount: 0, group }
        : type === "ORDER_QTY"
          ? { type, op: "GTE", qty: 1, group }
          : type === "PRODUCT_QTY"
            ? { type, ids: [], titles: [], op: "EQ", qty: 1, group }
            : (VALUE_FILTERS as readonly string[]).includes(type)
              ? {
                  type: type as (typeof VALUE_FILTERS)[number],
                  values: [],
                  group,
                }
              : {
                  type: type as (typeof PICK_FILTERS)[number],
                  ids: [],
                  titles: [],
                  group,
                };
    setF((p) => ({
      ...p,
      audience: "FILTER",
      conditions: [...p.conditions, c],
    }));
  }
  const setCondition = (i: number, c: Condition) =>
    set(
      "conditions",
      f.conditions.map((x, j) => (j === i ? c : x)),
    );

  /** Products (with sizes/colours) or collections for a filter. */
  async function pickConditionProducts(i: number) {
    const c = f.conditions[i];
    if (!("ids" in c)) return;
    if (c.type === "COLLECTION" || c.type === "NOT_COLLECTION") {
      const selected = (await shopify.resourcePicker({
        type: "collection",
        multiple: true,
        action: "select",
        selectionIds: c.ids.map((id) => ({ id })),
      })) as unknown as { id: string; title: string }[] | undefined;
      if (selected)
        setCondition(i, {
          ...c,
          ids: selected.map((x) => x.id),
          titles: selected.map((x) => x.title),
        });
      return;
    }
    const single = c.type === "PRODUCT_QTY";
    const withVariants = c.type === "PRODUCTS" || c.type === "NOT_PRODUCTS";
    const chosen = new Set(("variantIds" in c && c.variantIds) || []);
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: !single,
      action: "select",
      filter: { variants: withVariants },
      selectionIds: c.ids.map((id) => ({
        id,
        ...(chosen.size
          ? { variants: [...chosen].map((v) => ({ id: v })) }
          : {}),
      })),
    })) as unknown as
      (PickedProduct & { totalVariants?: number })[] | undefined;
    if (!selected) return;
    // Only some variants of a product chosen = only those count.
    const variantIds: string[] = [];
    const titles = selected.map((x) => {
      const picked = (x.variants ?? [])
        .map((v) => v.id)
        .filter((v): v is string => !!v);
      const partial =
        withVariants &&
        !!x.totalVariants &&
        picked.length > 0 &&
        picked.length < x.totalVariants;
      if (partial) variantIds.push(...picked);
      return partial
        ? `${x.title} (${picked.length} ${picked.length === 1 ? "variant" : "variants"})`
        : x.title;
    });
    setCondition(i, {
      ...c,
      ids: selected.map((x) => x.id),
      titles,
      ...(withVariants ? { variantIds } : {}),
    } as Condition);
  }

  // "Before you publish" checks.
  const issues: string[] = [];
  if (!f.modules.length && !f.rules.length)
    issues.push("Add a module under What to offer.");
  if (!f.placements.length) issues.push("Pick at least one placement.");
  if (f.audience === "FILTER" && !f.conditions.length)
    issues.push("Add a filter, or show it to all customers.");
  if (f.status === "SCHEDULED" && !f.startDate)
    issues.push("Set when the strategy goes live.");
  // Checkout needs its block placed in the checkout editor.
  const onCheckout = f.placements.some(
    (p) => p === "CHECKOUT" || p === "CHECKBOX" || p === "FREE_SHIPPING",
  );

  const pct = f.discountType === "PERCENTAGE" ? f.discountValue : 0;
  const placementWords: Record<Placement, string> = {
    POST_PURCHASE: "the one-click upsell",
    THANK_YOU: "the thank-you page",
    ORDER_STATUS: "the order-status page",
    CHECKOUT: "the checkout",
    CHECKBOX: "a checkout checkbox",
    FREE_SHIPPING: "the free-shipping upsell",
    TRACKING: "the tracking page",
  };
  const placementList = PLACEMENTS.filter((p) => f.placements.includes(p)).map(
    (p) => placementWords[p],
  );
  const sentencePlacements = !placementList.length
    ? "choose where"
    : placementList.length === 1
      ? placementList[0]
      : `${placementList.slice(0, -1).join(", ")} and ${placementList[placementList.length - 1]}`;
  // One "order total at least" filter can be edited right in the sentence.
  const simpleSpend =
    f.audience === "FILTER" &&
    f.conditions.length === 1 &&
    f.conditions[0].type === "ORDER_TOTAL"
      ? f.conditions[0]
      : null;
  const audienceText =
    f.audience === "ALL" || !f.conditions.length
      ? "all customers"
      : simpleSpend
        ? `customers who spend ${simpleSpend.op === "GTE" ? "over" : "under"} ${simpleSpend.amount}`
        : f.conditions.length === 1 && f.conditions[0].type === "PRODUCTS"
          ? "customers who bought selected products"
          : `customers matching ${f.conditions.length} filters`;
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
  const [offerKind, setOfferKind] = useState<OfferKindKey | null>(null);
  const [offerQuery, setOfferQuery] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const [filterKind, setFilterKind] = useState<ConditionType | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [tagHide, setTagHide] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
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
      <s-button
        slot="secondary-actions"
        tone="critical"
        onClick={() => submit({ intent: "delete" }, { method: "post" })}
      >
        Delete strategy
      </s-button>

      <StateSaveBar
        id="strategy-save-bar"
        dirty={dirty}
        onSave={() => formRef.current?.requestSubmit()}
        onDiscard={() => setF(d.form)}
      />
      <Form method="post" ref={formRef}>
        <input type="hidden" name="data" value={value} />
        <s-query-container>
          <s-grid
            gridTemplateColumns="@container (inline-size > 820px) 1fr 300px, 1fr"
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
                    <s-badge
                      tone={
                        f.status === "ACTIVE"
                          ? "success"
                          : f.status === "SCHEDULED"
                            ? "info"
                            : undefined
                      }
                    >
                      {STATUS_LABEL[f.status]}
                    </s-badge>
                  </s-stack>
                  <s-text color="subdued">
                    Product recommendation strategy
                  </s-text>
                </s-stack>
              </s-stack>

              <Card
                heading="Markets"
                description="Which markets should see this offer?"
              >
                <s-stack direction="inline" gap="small" alignItems="center">
                  <s-button
                    icon={marketsChosen ? "edit" : "plus"}
                    variant={marketsChosen ? "secondary" : "primary"}
                    onClick={() => {
                      setMarketDraft(f.markets);
                      setMarketSearch("");
                      open("markets-modal");
                    }}
                  >
                    {marketsChosen ? "Edit markets" : "Add markets"}
                  </s-button>
                  {!marketsChosen ? (
                    <s-button
                      onClick={() => {
                        set("markets", []);
                        setMarketsChosen(true);
                      }}
                    >
                      All markets
                    </s-button>
                  ) : f.markets.length ? (
                    <>
                      {marketChips(f.markets, d.markets).map((c) => (
                        <s-chip key={c}>{c}</s-chip>
                      ))}
                      <s-button
                        variant="tertiary"
                        onClick={() => set("markets", [])}
                      >
                        Clear
                      </s-button>
                    </>
                  ) : (
                    <s-chip>All markets</s-chip>
                  )}
                </s-stack>
              </Card>

              <Card
                heading="Placement"
                description="Where should this offer be shown?"
              >
                <s-stack direction="inline" gap="small" alignItems="center">
                  <s-button
                    icon={f.placements.length ? "edit" : "plus"}
                    variant={f.placements.length ? "secondary" : "primary"}
                    onClick={() => {
                      setPlacementDraft(f.placements);
                      open("placements-modal");
                    }}
                  >
                    {f.placements.length ? "Edit placements" : "Add placements"}
                  </s-button>
                  {PLACEMENT_GROUPS.filter((g) => groupOn(g, f.placements)).map(
                    (g) => (
                      <s-chip key={g.key}>{g.label}</s-chip>
                    ),
                  )}
                </s-stack>
              </Card>

              {/* The rest of the setup opens once markets and a placement are chosen. */}
              {ready ? (
                <>
                  <Card
                    heading="How do you want to build this?"
                    description="Switch anytime - your setup is kept."
                    aside={
                      <s-stack direction="inline" gap="small-200">
                        <s-button
                          variant={
                            f.buildMode === "ADVANCED" ? "primary" : "secondary"
                          }
                          onClick={() => set("buildMode", "ADVANCED")}
                        >
                          Advanced builder
                        </s-button>
                        <s-button
                          variant={
                            f.buildMode === "GUIDED" ? "primary" : "secondary"
                          }
                          onClick={() => set("buildMode", "GUIDED")}
                        >
                          Guided sentence
                        </s-button>
                      </s-stack>
                    }
                  />

                  {f.buildMode === "GUIDED" && !guidedMore ? null : (
                    <Card
                      heading="Upsell Strategy Name"
                      description="Not shown to customers. Use a descriptive name to identify this strategy."
                      aside={<s-badge>Internal use only</s-badge>}
                    >
                      <s-grid
                        gridTemplateColumns="minmax(0, 1fr) 150px"
                        gap="small"
                        alignItems="end"
                      >
                        <s-text-field
                          label="Internal Name"
                          value={f.title}
                          onInput={(e) => set("title", e.currentTarget.value)}
                        />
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
                      </s-grid>
                    </Card>
                  )}

                  {f.buildMode === "GUIDED" ? (
                    <s-section>
                      <s-stack gap="base">
                        <s-grid
                          gridTemplateColumns="auto minmax(0, 1fr)"
                          gap="small large"
                          alignItems="center"
                        >
                          <s-text>On</s-text>
                          <SentenceChip
                            text={sentencePlacements}
                            empty={!f.placements.length}
                            onClick={() => {
                              setPlacementDraft(f.placements);
                              open("placements-modal");
                            }}
                          />
                          <s-text>offer</s-text>
                          <SentenceChip
                            text={
                              f.modules[0]?.title ??
                              (f.rules[0]
                                ? RULE_LABEL[f.rules[0].rule]
                                : "choose an offer")
                            }
                            empty={!f.modules.length && !f.rules.length}
                            onClick={() =>
                              f.modules.length
                                ? pickProducts(0)
                                : f.rules.length
                                  ? undefined
                                  : pickProducts()
                            }
                          />
                          <s-text>to</s-text>
                          <SentenceChip
                            text={audienceText}
                            onClick={() => {
                              setSpendDraft(
                                simpleSpend ? String(simpleSpend.amount) : "",
                              );
                              setAudienceDraft(
                                f.audience === "FILTER" && f.conditions.length
                                  ? "SPEND"
                                  : "ALL",
                              );
                              open("audience-modal");
                            }}
                          />
                          <s-text>at</s-text>
                          <SentenceChip
                            text={discountSummary(f, money)}
                            empty={
                              f.discountType !== "BUY_X_GET_Y" &&
                              !(f.discountValue > 0)
                            }
                            onClick={() => open("strategy-discount-modal")}
                          />
                        </s-grid>
                        <s-text color="subdued">
                          Click any highlighted field to set it up - the
                          sentence updates as you build.
                        </s-text>
                      </s-stack>
                    </s-section>
                  ) : (
                    <>
                      {/* Who should see this upsell */}
                      <s-section>
                        <s-stack gap="base">
                          <s-stack
                            direction="inline"
                            justifyContent="space-between"
                            alignItems="center"
                          >
                            <s-stack
                              direction="inline"
                              gap="small-200"
                              alignItems="center"
                            >
                              <s-heading>Who should see this upsell?</s-heading>
                              <s-tooltip id="who-tip">
                                Filters use the order the customer just placed.
                              </s-tooltip>
                              <s-icon type="info" interestFor="who-tip" />
                            </s-stack>
                            <s-button
                              variant="tertiary"
                              icon={whoOpen ? "chevron-up" : "chevron-down"}
                              accessibilityLabel={
                                whoOpen ? "Collapse" : "Expand"
                              }
                              onClick={() => setWhoOpen((v) => !v)}
                            />
                          </s-stack>
                          {whoOpen ? (
                            <>
                              <s-text color="subdued">
                                Set conditions to control which customers are
                                eligible for this upsell.
                              </s-text>
                              <s-choice-list
                                label="Audience"
                                labelAccessibilityVisibility="exclusive"
                                values={[f.audience]}
                                onChange={(e) =>
                                  set(
                                    "audience",
                                    ((
                                      e.currentTarget as unknown as {
                                        values: string[];
                                      }
                                    ).values[0] ?? "ALL") as "ALL" | "FILTER",
                                  )
                                }
                              >
                                <s-choice value="ALL">
                                  Show to all customers{" "}
                                  <s-badge>Recommended</s-badge>
                                  <s-text slot="details">
                                    Every customer who reaches this surface will
                                    see the offer.
                                  </s-text>
                                </s-choice>
                                <s-choice value="FILTER">
                                  Filter to specific customers
                                  <s-text slot="details">
                                    Only customers who match the filters below
                                    will see this offer.
                                  </s-text>
                                </s-choice>
                              </s-choice-list>
                              {f.audience === "FILTER" ? (
                                <s-stack gap="small">
                                  <s-stack direction="inline">
                                    <s-button
                                      variant="primary"
                                      icon="plus"
                                      onClick={() => {
                                        setFilterKind(null);
                                        setFilterQuery("");
                                        open("filter-modal");
                                      }}
                                    >
                                      Add filter
                                    </s-button>
                                  </s-stack>
                                  {f.conditions.map((c, i) => {
                                    const isOpen = !collapsed.includes(i);
                                    return (
                                      <s-box
                                        key={i}
                                        border="base"
                                        borderRadius="base"
                                        padding="small base"
                                      >
                                        <s-stack gap="small">
                                          <s-grid
                                            gridTemplateColumns="auto minmax(0, 1fr) auto auto"
                                            gap="small"
                                            alignItems="center"
                                          >
                                            <s-button
                                              variant="tertiary"
                                              icon={
                                                isOpen
                                                  ? "chevron-up"
                                                  : "chevron-down"
                                              }
                                              accessibilityLabel={
                                                isOpen
                                                  ? "Collapse filter"
                                                  : "Expand filter"
                                              }
                                              onClick={() =>
                                                setCollapsed((x) =>
                                                  isOpen
                                                    ? [...x, i]
                                                    : x.filter((y) => y !== i),
                                                )
                                              }
                                            />
                                            <s-stack gap="none">
                                              <s-text type="strong">
                                                {FILTER_LABEL[c.type]}
                                              </s-text>
                                              {filterWarning(
                                                c.type,
                                                f.placements,
                                              ) ? (
                                                <s-text tone="caution">
                                                  {filterWarning(
                                                    c.type,
                                                    f.placements,
                                                  )}
                                                </s-text>
                                              ) : null}
                                            </s-stack>
                                            <s-select
                                              label="Group"
                                              labelAccessibilityVisibility="exclusive"
                                              value={String(c.group)}
                                              onChange={(e) =>
                                                setCondition(i, {
                                                  ...c,
                                                  group: Number(
                                                    e.currentTarget.value,
                                                  ),
                                                })
                                              }
                                            >
                                              {[1, 2, 3].map((g) => (
                                                <s-option
                                                  key={g}
                                                  value={String(g)}
                                                >
                                                  Group {g}
                                                </s-option>
                                              ))}
                                            </s-select>
                                            <s-button
                                              variant="tertiary"
                                              icon="delete"
                                              accessibilityLabel="Remove filter"
                                              onClick={() =>
                                                set(
                                                  "conditions",
                                                  f.conditions.filter(
                                                    (_, j) => j !== i,
                                                  ),
                                                )
                                              }
                                            />
                                          </s-grid>
                                          {isOpen &&
                                          c.type === "ORDER_TOTAL" ? (
                                            <>
                                              <s-text color="subdued">
                                                Rule is met when the order total
                                                matches the condition.
                                              </s-text>
                                              <s-select
                                                label="Condition"
                                                labelAccessibilityVisibility="exclusive"
                                                value={c.op}
                                                onChange={(e) =>
                                                  setCondition(i, {
                                                    ...c,
                                                    op:
                                                      e.currentTarget.value ===
                                                      "LTE"
                                                        ? "LTE"
                                                        : "GTE",
                                                  })
                                                }
                                              >
                                                <s-option value="GTE">
                                                  at least (≥)
                                                </s-option>
                                                <s-option value="LTE">
                                                  at most (≤)
                                                </s-option>
                                              </s-select>
                                              <s-number-field
                                                label="Amount (shop currency)"
                                                min={0}
                                                value={String(c.amount)}
                                                onInput={(e) =>
                                                  setCondition(i, {
                                                    ...c,
                                                    amount: Math.max(
                                                      0,
                                                      Number(
                                                        e.currentTarget.value,
                                                      ) || 0,
                                                    ),
                                                  })
                                                }
                                              />
                                            </>
                                          ) : null}
                                          {isOpen &&
                                          (c.type === "ORDER_QTY" ||
                                            c.type === "PRODUCT_QTY") ? (
                                            <>
                                              <s-text color="subdued">
                                                {c.type === "ORDER_QTY"
                                                  ? "Rule is met when the number of items in the order matches."
                                                  : "Rule is met when the number of this product (all variants) in the order matches."}
                                              </s-text>
                                              {c.type === "PRODUCT_QTY" ? (
                                                <s-stack
                                                  direction="inline"
                                                  gap="small"
                                                  alignItems="center"
                                                >
                                                  {c.titles[0] ? (
                                                    <s-chip>
                                                      {c.titles[0]}
                                                    </s-chip>
                                                  ) : null}
                                                  <s-button
                                                    onClick={() =>
                                                      pickConditionProducts(i)
                                                    }
                                                  >
                                                    {c.ids.length
                                                      ? "Change product"
                                                      : "Choose product"}
                                                  </s-button>
                                                </s-stack>
                                              ) : null}
                                              <s-grid
                                                gridTemplateColumns="minmax(0, 1fr) minmax(0, 1fr)"
                                                gap="small"
                                              >
                                                <s-select
                                                  label="Condition"
                                                  value={c.op}
                                                  onChange={(e) =>
                                                    setCondition(i, {
                                                      ...c,
                                                      op: e.currentTarget
                                                        .value as CompareOp,
                                                    })
                                                  }
                                                >
                                                  {(
                                                    [
                                                      "GTE",
                                                      "LTE",
                                                      "EQ",
                                                    ] as const
                                                  ).map((o) => (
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
                                                    setCondition(i, {
                                                      ...c,
                                                      qty: Math.max(
                                                        0,
                                                        Math.round(
                                                          Number(
                                                            e.currentTarget
                                                              .value,
                                                          ) || 0,
                                                        ),
                                                      ),
                                                    })
                                                  }
                                                />
                                              </s-grid>
                                            </>
                                          ) : null}
                                          {isOpen && "values" in c ? (
                                            <>
                                              <s-text color="subdued">
                                                {VALUE_FIELD[c.type].text}
                                              </s-text>
                                              <s-text-field
                                                label={
                                                  VALUE_FIELD[c.type].label
                                                }
                                                placeholder={
                                                  VALUE_FIELD[c.type]
                                                    .placeholder
                                                }
                                                details="Separate several with commas. Not case-sensitive."
                                                value={c.values.join(", ")}
                                                onChange={(e) =>
                                                  setCondition(i, {
                                                    ...c,
                                                    values: splitValues(
                                                      e.currentTarget.value,
                                                    ),
                                                  })
                                                }
                                              />
                                            </>
                                          ) : null}
                                          {isOpen &&
                                          (
                                            PICK_FILTERS as readonly string[]
                                          ).includes(c.type) &&
                                          "ids" in c ? (
                                            <>
                                              <s-text color="subdued">
                                                {
                                                  PICK_TEXT[
                                                    c.type as (typeof PICK_FILTERS)[number]
                                                  ]
                                                }
                                              </s-text>
                                              {c.titles.length ? (
                                                <s-stack
                                                  direction="inline"
                                                  gap="small-200"
                                                >
                                                  {c.titles.map((t, j) => (
                                                    <s-chip key={c.ids[j] ?? t}>
                                                      {t}
                                                    </s-chip>
                                                  ))}
                                                </s-stack>
                                              ) : null}
                                              <s-stack direction="inline">
                                                <s-button
                                                  onClick={() =>
                                                    pickConditionProducts(i)
                                                  }
                                                >
                                                  {c.type === "COLLECTION" ||
                                                  c.type === "NOT_COLLECTION"
                                                    ? c.ids.length
                                                      ? "Edit collections"
                                                      : "Choose collections"
                                                    : c.ids.length
                                                      ? "Edit products"
                                                      : "Choose products"}
                                                </s-button>
                                              </s-stack>
                                            </>
                                          ) : null}
                                        </s-stack>
                                      </s-box>
                                    );
                                  })}
                                  {f.conditions.length > 1 ? (
                                    <s-text color="subdued">
                                      Filters in the same group must all match;
                                      any one group matching is enough.
                                    </s-text>
                                  ) : null}
                                </s-stack>
                              ) : null}
                            </>
                          ) : null}
                        </s-stack>
                      </s-section>

                      {/* What to offer */}
                      <s-section>
                        <s-stack gap="base">
                          <s-stack gap="small-300">
                            <s-stack
                              direction="inline"
                              gap="small-200"
                              alignItems="center"
                            >
                              <s-heading>What to offer</s-heading>
                              <s-tooltip id="offer-tip">
                                The first product that isn&apos;t already in the
                                order is offered.
                              </s-tooltip>
                              <s-icon type="info" interestFor="offer-tip" />
                            </s-stack>
                            <s-text color="subdued">
                              Select which products will be recommended to
                              customers when this strategy applies. The order
                              here determines which product is shown first in
                              checkout - drag to reorder.
                            </s-text>
                          </s-stack>
                          <s-stack direction="inline">
                            <s-button
                              variant="primary"
                              icon="plus"
                              onClick={() => {
                                setOfferKind(null);
                                setOfferQuery("");
                                open("offer-modal");
                              }}
                            >
                              Add module
                            </s-button>
                          </s-stack>
                          {f.modules.map((m, i) => (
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
                                  <s-modal
                                    id={`configure-${i}`}
                                    heading={MODULE_LABEL[m.kind ?? "SINGLE"]}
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
                                          onClick={() => pickProducts(i)}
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
                                    <s-button
                                      slot="primary-action"
                                      commandFor={`configure-${i}`}
                                      command="--hide"
                                    >
                                      Done
                                    </s-button>
                                  </s-modal>
                                </s-grid>
                              </s-box>
                            </div>
                          ))}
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
                                {r.rule === "METAFIELD" || r.rule === "SAME" ? (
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
                                  No product modules yet
                                </s-text>
                                <div style={{ textAlign: "center" }}>
                                  <s-paragraph color="subdued">
                                    Add at least one product module so this
                                    strategy has something to offer - a strategy
                                    with no modules can&apos;t be published. A
                                    good starting point is a specific product
                                    (Single Product Upsell).
                                  </s-paragraph>
                                </div>
                              </s-stack>
                            </s-box>
                          ) : null}
                        </s-stack>
                      </s-section>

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

                      {/* Discount */}
                      <Card
                        heading="Strategy Discount"
                        description="Offer a unique discount if customers add products from this strategy."
                      >
                        {f.discountType === "PERCENTAGE" ? (
                          <s-stack gap="small-200">
                            <style>{RANGE_CSS}</style>
                            <s-text type="strong">Discount percentage</s-text>
                            <s-grid
                              gridTemplateColumns="auto minmax(0, 1fr) 40px"
                              gap="base"
                              alignItems="center"
                            >
                              <s-text>%</s-text>
                              <input
                                type="range"
                                className="sd-range"
                                min={0}
                                max={100}
                                step={1}
                                aria-label="Discount percentage"
                                value={Math.min(100, f.discountValue)}
                                style={
                                  {
                                    "--sd-fill": `${Math.min(100, f.discountValue)}%`,
                                  } as React.CSSProperties
                                }
                                onChange={(e) =>
                                  set(
                                    "discountValue",
                                    Number(e.currentTarget.value),
                                  )
                                }
                              />
                              <s-text>
                                <span
                                  style={{
                                    display: "block",
                                    textAlign: "right",
                                  }}
                                >
                                  {f.discountValue}%
                                </span>
                              </s-text>
                            </s-grid>
                          </s-stack>
                        ) : (
                          <s-stack gap="small-300">
                            <s-text type="strong">Discount</s-text>
                            <s-text>{discountSummary(f, money)}</s-text>
                          </s-stack>
                        )}
                        <s-text-field
                          label="Discount code"
                          icon="discount"
                          readOnly
                          value={f.discountCode}
                          placeholder="No code"
                          details="The discount name customers will see in their cart"
                        />
                        <s-stack direction="inline" gap="small">
                          <s-button
                            onClick={() => open("strategy-discount-modal")}
                          >
                            Edit discount
                          </s-button>
                          <s-button
                            variant="tertiary"
                            onClick={() =>
                              setF((p) => ({
                                ...p,
                                discountValue: 0,
                                discountCode: "",
                              }))
                            }
                          >
                            Remove discount
                          </s-button>
                        </s-stack>
                      </Card>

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
                        heading={
                          <>
                            Product Offer Behavior{" "}
                            <s-tooltip id="behavior-tip">
                              What a customer sees once every product here has
                              been offered.
                            </s-tooltip>
                            <s-icon
                              type="info"
                              interestFor="behavior-tip"
                              size="small"
                            />
                          </>
                        }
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
                                {o.title}
                              </s-option>
                            ))}
                          </s-select>
                        ) : null}
                      </Card>
                    </>
                  )}

                  {f.buildMode === "GUIDED" ? (
                    <s-stack direction="inline">
                      <s-button
                        variant="tertiary"
                        icon={guidedMore ? "chevron-up" : "chevron-down"}
                        onClick={() => setGuidedMore((v) => !v)}
                      >
                        Advanced settings
                      </s-button>
                    </s-stack>
                  ) : null}

                  {f.buildMode === "GUIDED" && !guidedMore ? null : (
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

                      {/* Schedule */}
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
                  )}
                </>
              ) : (
                <s-box padding="base" background="subdued" borderRadius="base">
                  <s-text color="subdued">
                    Choose your markets and at least one placement above to set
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
                        commandFor="global-discount-modal"
                      >
                        Set global discount
                      </s-button>
                      <s-button
                        variant="tertiary"
                        commandFor="product-discounts-modal"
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

            {ready ? (
              // Stays in view while the settings scroll.
              <div style={{ position: "sticky", top: 16, alignSelf: "start" }}>
                <Preview
                  f={f}
                  currency={d.currency}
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
          </s-grid>
        </s-query-container>
      </Form>

      {/* Preview → Customize: the texts customers see */}
      <s-modal id="texts-modal" heading="Customize">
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
        <s-button
          slot="primary-action"
          commandFor="texts-modal"
          command="--hide"
        >
          Done
        </s-button>
      </s-modal>

      {/* Guided sentence: audience */}
      <s-modal id="audience-modal" heading="Who should see this upsell?">
        <s-stack gap="base">
          {f.audience === "FILTER" && f.conditions.length && !simpleSpend ? (
            <s-banner tone="info">
              This strategy uses {f.conditions.length} filters. Edit them in the
              Advanced builder, or pick an option below to replace them.
            </s-banner>
          ) : null}
          <s-choice-list
            label="Audience"
            labelAccessibilityVisibility="exclusive"
            values={[audienceDraft]}
            onChange={(e) =>
              setAudienceDraft(
                (e.currentTarget as unknown as { values: string[] })
                  .values[0] === "SPEND"
                  ? "SPEND"
                  : "ALL",
              )
            }
          >
            <s-choice value="ALL">All customers</s-choice>
            <s-choice value="SPEND">
              Customers who spend over an amount
            </s-choice>
          </s-choice-list>
          {audienceDraft === "SPEND" ? (
            <s-number-field
              label={`Order total at least (${d.currency})`}
              min={0}
              value={spendDraft}
              onInput={(e) => setSpendDraft(e.currentTarget.value)}
            />
          ) : null}
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            if (audienceDraft === "ALL")
              setF((p) => ({ ...p, audience: "ALL", conditions: [] }));
            else
              setF((p) => ({
                ...p,
                audience: "FILTER",
                conditions: [
                  {
                    type: "ORDER_TOTAL",
                    op: "GTE",
                    amount: Math.max(0, Number(spendDraft) || 0),
                    group: 1,
                  },
                ],
              }));
            close("audience-modal");
          }}
        >
          Apply
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="audience-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Strategy discount (Edit discount / guided "at") */}
      <s-modal id="strategy-discount-modal" heading="Strategy Discount">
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
            {f.discountType === "FIXED_AMOUNT" ? (
              <s-choice value="FIXED_AMOUNT">Amount off</s-choice>
            ) : null}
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
              label="Amount off"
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
        <s-button
          slot="primary-action"
          variant="primary"
          commandFor="strategy-discount-modal"
          command="--hide"
        >
          Done
        </s-button>
      </s-modal>

      {/* Markets */}
      <s-modal id="markets-modal" heading="Select markets" size="large">
        <s-stack gap="base">
          <s-search-field
            label="Search markets"
            labelAccessibilityVisibility="exclusive"
            placeholder="Search..."
            value={marketSearch}
            onInput={(e) => setMarketSearch(e.currentTarget.value)}
          />
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Market</s-table-header>
              <s-table-header>Regions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {[
                ...d.markets.map((m) => ({
                  key: `m:${m.name}`,
                  name: `${m.name}${m.currency ? ` · ${m.currency}` : ""}`,
                  countries: m.countries,
                })),
                ...d.countries.map((c) => ({
                  key: `c:${c}`,
                  name: `${flag(c)} ${region(c)}`,
                  countries: [c],
                })),
              ]
                .filter(
                  (row) =>
                    !marketSearch ||
                    `${row.name} ${row.countries.map((c) => `${region(c)} ${c}`).join(" ")}`
                      .toLowerCase()
                      .includes(marketSearch.toLowerCase()),
                )
                .map((row) => {
                  const all = row.countries.every((c) =>
                    marketDraft.includes(c),
                  );
                  const names = row.countries.map((c) => region(c));
                  return (
                    <s-table-row key={row.key}>
                      <s-table-cell>
                        <s-checkbox
                          label={row.name}
                          checked={all}
                          onChange={() =>
                            setMarketDraft((cur) =>
                              all
                                ? cur.filter((c) => !row.countries.includes(c))
                                : [...new Set([...cur, ...row.countries])],
                            )
                          }
                        />
                      </s-table-cell>
                      <s-table-cell>
                        <s-text color="subdued">
                          {names.length > 4
                            ? `${names.slice(0, 4).join(", ")} +${names.length - 4} more`
                            : names.join(", ")}
                        </s-text>
                      </s-table-cell>
                    </s-table-row>
                  );
                })}
            </s-table-body>
          </s-table>
          <s-text color="subdued">
            {marketDraft.length
              ? `${marketDraft.length} ${marketDraft.length === 1 ? "country" : "countries"} selected`
              : "0 selected · leave everything unticked to show the offer in all markets"}
          </s-text>
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            set("markets", marketDraft);
            setMarketsChosen(true);
            close("markets-modal");
          }}
        >
          Select
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="markets-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* What do you want to offer? (Add module) - same layout as the reference */}
      <s-modal
        id="offer-modal"
        heading="What do you want to offer?"
        size="large"
      >
        <style>{OFFER_CSS}</style>
        <s-stack gap="base">
          <s-search-field
            label="Search"
            labelAccessibilityVisibility="exclusive"
            placeholder="Search..."
            value={offerQuery}
            onInput={(e) => setOfferQuery(e.currentTarget.value)}
          />
          {(() => {
            const q = offerQuery.trim().toLowerCase();
            const shown = OFFER_KINDS.filter(
              (k) =>
                !q ||
                k.label.toLowerCase().includes(q) ||
                k.text.toLowerCase().includes(q),
            );
            const groups = [...new Set(shown.map((k) => k.group))];
            return (
              <div
                className="om-list"
                role="radiogroup"
                aria-label="Module types"
              >
                {shown.length ? (
                  groups.map((g) => (
                    <div key={g}>
                      <div className="om-group">{g}</div>
                      {shown
                        .filter((k) => k.group === g)
                        .map((k) => {
                          const warning = kindWarning(k.key, f.placements);
                          const off = !!warning;
                          const on = offerKind === k.key;
                          return (
                            <button
                              key={k.key}
                              type="button"
                              role="radio"
                              className="om-row"
                              aria-checked={on}
                              aria-disabled={off}
                              onClick={() =>
                                !off && setOfferKind(on ? null : k.key)
                              }
                            >
                              <span className="om-box" aria-hidden="true">
                                {on ? "✓" : null}
                              </span>
                              <span>
                                <span className="om-title">{k.label}</span>
                                <span className="om-text">{k.text}</span>
                                {warning ? (
                                  <span className="om-warn">{warning}</span>
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  ))
                ) : (
                  <div className="om-row" style={{ cursor: "default" }}>
                    <span />
                    <span className="om-text">
                      No modules match your search.
                    </span>
                  </div>
                )}
              </div>
            );
          })()}
          <div className="om-foot">
            <span className="om-count">{offerKind ? 1 : 0}/1 selected</span>
            <s-stack direction="inline" gap="small">
              <s-button commandFor="offer-modal" command="--hide">
                Cancel
              </s-button>
              <s-button
                variant="primary"
                disabled={!offerKind}
                onClick={() => offerKind && addOfferModule(offerKind)}
              >
                Select
              </s-button>
            </s-stack>
          </div>
        </s-stack>
      </s-modal>

      {/* Who should see this upsell? → Add filter (same layout as the offer list) */}
      <s-modal id="filter-modal" heading="Select a filter" size="large">
        <style>{OFFER_CSS}</style>
        <s-stack gap="base">
          <s-search-field
            label="Search"
            labelAccessibilityVisibility="exclusive"
            placeholder="Search..."
            value={filterQuery}
            onInput={(e) => setFilterQuery(e.currentTarget.value)}
          />
          {(() => {
            const q = filterQuery.trim().toLowerCase();
            const shown = FILTER_KINDS.filter(
              (k) =>
                !q ||
                k.label.toLowerCase().includes(q) ||
                k.text.toLowerCase().includes(q),
            );
            const groups = [...new Set(shown.map((k) => k.group))];
            return (
              <div className="om-list" role="radiogroup" aria-label="Filters">
                {shown.length ? (
                  groups.map((g) => (
                    <div key={g}>
                      <div className="om-group">{g}</div>
                      {shown
                        .filter((k) => k.group === g)
                        .map((k) => {
                          const on = filterKind === k.key;
                          const warning = filterWarning(k.key, f.placements);
                          return (
                            <button
                              key={k.key}
                              type="button"
                              role="radio"
                              className="om-row"
                              aria-checked={on}
                              onClick={() => setFilterKind(on ? null : k.key)}
                            >
                              <span className="om-box" aria-hidden="true">
                                {on ? "✓" : null}
                              </span>
                              <span>
                                <span className="om-title">{k.label}</span>
                                <span className="om-text">{k.text}</span>
                                {warning ? (
                                  <span className="om-warn">{warning}</span>
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  ))
                ) : (
                  <div className="om-row" style={{ cursor: "default" }}>
                    <span />
                    <span className="om-text">
                      No filters match your search.
                    </span>
                  </div>
                )}
              </div>
            );
          })()}
          <div className="om-foot">
            <span className="om-count">{filterKind ? 1 : 0}/1 selected</span>
            <s-stack direction="inline" gap="small">
              <s-button commandFor="filter-modal" command="--hide">
                Cancel
              </s-button>
              <s-button
                variant="primary"
                disabled={!filterKind}
                onClick={() => {
                  if (!filterKind) return;
                  addCondition(filterKind);
                  close("filter-modal");
                }}
              >
                Select
              </s-button>
            </s-stack>
          </div>
        </s-stack>
      </s-modal>

      {/* Product Tags: which tag */}
      <s-modal id="tag-modal" heading="Product Tags">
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
        <s-button
          slot="primary-action"
          variant="primary"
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
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="tag-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Search Query Upsell: which search */}
      <s-modal id="search-modal" heading="Search Query Upsell">
        <s-text-field
          label="Search query"
          placeholder="e.g. gift card"
          details={`Active products matching the search (title, vendor, type or tags) are added (up to ${COLLECTION_LIMIT}).`}
          value={searchDraft}
          onInput={(e) => setSearchDraft(e.currentTarget.value)}
        />
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={!searchDraft.trim() || collectionFetcher.state !== "idle"}
          onClick={() => {
            collectionFetcher.submit(
              { intent: "searchProducts", query: searchDraft },
              { method: "post" },
            );
            close("search-modal");
          }}
        >
          Add products
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="search-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Metafields Upsell / More From the Same: their settings */}
      <s-modal id="rule-modal" heading={RULE_LABEL[ruleDraft.rule]}>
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
        <s-button
          slot="primary-action"
          variant="primary"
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
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="rule-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Placements */}
      <s-modal id="placements-modal" heading="Select placements" size="large">
        <s-stack gap="base">
          <s-text type="strong">
            {PLACEMENT_GROUPS.filter((g) => groupOn(g, placementDraft)).length}{" "}
            selected
          </s-text>
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Placement</s-table-header>
              <s-table-header>Description</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {PLACEMENT_SECTIONS.flatMap((section) => [
                <s-table-row key={section}>
                  <s-table-cell>
                    <s-text type="strong">{section}</s-text>
                  </s-table-cell>
                  <s-table-cell />
                </s-table-row>,
                ...PLACEMENT_GROUPS.filter((g) => g.section === section).map(
                  (g) => (
                    <s-table-row key={g.key}>
                      <s-table-cell>
                        <s-checkbox
                          label={g.label}
                          checked={groupOn(g, placementDraft)}
                          onChange={() =>
                            setPlacementDraft((p) =>
                              groupOn(g, p)
                                ? p.filter((x) => !g.values.includes(x))
                                : PLACEMENTS.filter(
                                    (x) =>
                                      p.includes(x) || g.values.includes(x),
                                  ),
                            )
                          }
                        />
                      </s-table-cell>
                      <s-table-cell>
                        <s-text color="subdued">{g.text}</s-text>
                      </s-table-cell>
                    </s-table-row>
                  ),
                ),
              ])}
            </s-table-body>
          </s-table>
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            set("placements", placementDraft);
            close("placements-modal");
          }}
        >
          Select
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="placements-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Global discount */}
      <s-modal id="global-discount-modal" heading="Global discount">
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
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            saveGlobal("globalDiscount", globalDraft);
            close("global-discount-modal");
          }}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="global-discount-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Product-specific discounts */}
      <s-modal
        id="product-discounts-modal"
        heading="Product-specific discounts"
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
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            saveGlobal("productDiscounts", JSON.stringify(pdDraft));
            close("product-discounts-modal");
          }}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="product-discounts-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {navigation.state === "submitting" ? (
        <s-spinner accessibilityLabel="Saving" />
      ) : null}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
