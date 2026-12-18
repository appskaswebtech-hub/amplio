/**
 * Pure helpers used by both server code and route components.
 * Keep this file free of server-only imports (db, shopify.server, etc.).
 */

export interface DiscountRule {
  discountType: string; // PERCENTAGE | FIXED_AMOUNT | SET_PRICE | BUY_X_GET_Y
  discountValue: number;
  stackWithSale?: boolean;
}

const round2 = (n: number) => Math.max(0, Math.round(n * 100) / 100);

/** Message variables (Add variable): {product_name} etc., filled in before customers see the text. */
export const MESSAGE_VARIABLES = [
  { key: "product_name", label: "Product name" },
  { key: "product_price", label: "Product price" },
  { key: "discount", label: "Discount" },
  { key: "first_name", label: "First name" },
] as const;
export type MessageVariable = (typeof MESSAGE_VARIABLES)[number]["key"];

/** The text with its {variables} filled in (unknown ones blank, extra spaces tidied). */
export function fillVariables(
  text: string,
  vars: Partial<Record<MessageVariable, string | null | undefined>>,
) {
  if (!text.includes("{")) return text;
  return text
    .replace(/\{(product_name|product_price|discount|first_name)\}/g, (_, k: MessageVariable) => vars[k] ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .trim()
    .replace(/^[,.!?]\s*/, "");
}

/** Quantity behaviour: any quantity, or at least / exactly / at most the quantity added. */
export const QUANTITY_RULES = ["ANY", "MIN", "EXACT", "MAX"] as const;
export type QuantityRule = (typeof QUANTITY_RULES)[number];
export type QuantityRange = { start: number; min: number; max: number };

/**
 * What a strategy's quantity picker starts at and allows, from its Quantity
 * settings: N = quantity added. Shoppers can't change it, or Exactly → N only;
 * At least → N up to the cap; At most → 1 to N; Any → 1 to the cap, starting at N.
 * The per-order maximum (maxQuantity) and `cap` (10, or 5 on the One-click page)
 * limit the top.
 */
export function quantityRange(
  s: {
    quantityAdded?: number | null;
    quantityRule?: string | null;
    maxQuantity?: number | null;
  },
  canChange: boolean,
  cap = 10,
): QuantityRange {
  const top = Math.max(1, Math.min(cap, s.maxQuantity ?? cap));
  const n = Math.max(1, Math.min(top, Math.round(Number(s.quantityAdded) || 1)));
  if (!canChange || s.quantityRule === "EXACT") return { start: n, min: n, max: n };
  if (s.quantityRule === "MIN") return { start: n, min: n, max: top };
  if (s.quantityRule === "MAX") return { start: n, min: 1, max: n };
  return { start: n, min: 1, max: top };
}

/** A requested quantity kept inside the range. */
export const clampQuantity = (q: number, r: QuantityRange) =>
  Math.min(r.max, Math.max(r.min, Math.floor(Number(q) || r.start)));

/**
 * Unit price after the strategy discount.
 * `compareAt` is the pre-sale price; when the product is on sale and the rule
 * says "don't discount twice", the discount is taken off the pre-sale price and
 * the customer pays whichever is lower (e.g. 100 on sale for 60, 36% off → 60).
 * "On top of the sale" takes it off the sale price instead (→ 38.40).
 * Buy X, get Y depends on the quantity and is priced per line in `lineDiscountPercent`.
 */
export function discountedPrice(price: number, rule: DiscountRule, compareAt?: number | null) {
  const value = Math.max(0, rule.discountValue);
  if (rule.discountType === "SET_PRICE") return round2(value > 0 ? Math.min(price, value) : price);
  if (rule.discountType === "BUY_X_GET_Y") return round2(price);
  const off = (base: number) =>
    rule.discountType === "FIXED_AMOUNT" ? base - value : base * (1 - Math.min(value, 100) / 100);
  const onSale = !!compareAt && compareAt > price;
  if (!onSale || rule.stackWithSale) return round2(off(price));
  return round2(Math.min(price, off(compareAt!)));
}

/** Discount for a whole line as a percentage of its price (what the changeset gets). */
export function lineDiscountPercent(
  price: number,
  quantity: number,
  rule: DiscountRule & { buyQty?: number; getQty?: number; getPercent?: number },
  compareAt?: number | null,
) {
  if (!(price > 0) || quantity < 1) return 0;
  if (rule.discountType === "BUY_X_GET_Y") {
    const x = Math.max(1, rule.buyQty ?? 1), y = Math.max(1, rule.getQty ?? 1);
    const pct = Math.min(100, Math.max(0, rule.getPercent ?? 100));
    const discounted = Math.floor(quantity / (x + y)) * y;
    return Math.round(((discounted * pct) / quantity) * 100) / 100;
  }
  const unit = discountedPrice(price, rule, compareAt);
  return Math.round(((price - unit) / price) * 10000) / 100;
}

export function labelForAction(action: string) {
  return (
    { ADDRESS: "Address changed", QUANTITY: "Items updated", CANCEL: "Order cancelled" }[
      action
    ] ?? action
  );
}
