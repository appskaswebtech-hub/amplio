/** Shared by the Amplio checkout targets: upsell block, checkbox and free shipping. */
import { APP_URL } from "./config.js";

/** POST to /api/checkout-offer with the checkout session token. */
export async function api(body) {
  const token = await shopify.sessionToken.get();
  const res = await fetch(`${APP_URL}/api/checkout-offer`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

export const safe = (fn, fallback = null) => {
  try {
    return fn() ?? fallback;
  } catch {
    return fallback;
  }
};

/** What the server needs to pick a strategy for this checkout. */
export function checkoutContext() {
  const lines = shopify.lines.value ?? [];
  const inCart = new Set(lines.map((l) => l.merchandise?.product?.id).filter(Boolean));
  const total = Number(shopify.cost.subtotalAmount?.value?.amount ?? shopify.cost.totalAmount?.value?.amount ?? 0);
  const currency = shopify.cost.totalAmount?.value?.currencyCode ?? "";
  const country = safe(() => shopify.shippingAddress?.value?.countryCode) || safe(() => shopify.localization.country.value?.isoCode) || null;
  const customerId = safe(() => shopify.buyerIdentity?.customer?.value?.id);
  const token = safe(() => shopify.checkoutToken.value);
  return { lines, inCart, total, currency, country, customerId, token };
}

export const offerRequest = (ctx, placement) => ({
  type: "offer",
  placement,
  productIds: [...ctx.inCart],
  total: ctx.total,
  countryCode: ctx.country,
  currencyCode: ctx.currency,
  customerId: ctx.customerId,
  checkoutToken: ctx.token,
});

export const formatMoney = (n, currency) => safe(() => shopify.i18n.formatCurrency(n, { currency }), `${n.toFixed(2)} ${currency}`);

/** Adds a variant and the strategy's discount code, and logs the accept. */
export function addOfferLine(offer, variant, pct, ctx, quantity = 1) {
  return addOfferLines(offer, [{ variant, quantity }], pct, ctx);
}

/**
 * Adds one or more variants (Mix and Match: every ticked variant), then the
 * strategy's discount code once, and logs one accept for all of them.
 * @param {any} offer
 * @param {Array<{ variant: any, quantity: number }>} items
 * @param {number} pct
 * @param {any} ctx
 */
export async function addOfferLines(offer, items, pct, ctx) {
  let revenue = 0;
  // The products added, for Amplio's Analytics (Top Upsell Products, Top Collections).
  /** @type {Array<{ productId: string, quantity: number, revenue: number }>} */
  const bought = [];
  for (const { variant, quantity } of items) {
    const r = await shopify.applyCartLinesChange({
      type: "addCartLine",
      merchandiseId: `gid://shopify/ProductVariant/${variant.id}`,
      quantity,
    });
    if (r.type === "error") throw new Error(r.message);
    const lineRevenue = (variant.shopPrice ?? variant.price) * quantity * (1 - pct / 100);
    revenue += lineRevenue;
    const product = (offer.products ?? []).find(
      (/** @type {any} */ p) => (p.variants ?? []).some((/** @type {any} */ v) => v.id === variant.id),
    );
    if (product?.id) bought.push({ productId: product.id, quantity, revenue: lineRevenue });
  }
  const codes = (shopify.discountCodes.value ?? []).map((c) => c.code.toUpperCase());
  if (offer.discountCode && !codes.includes(offer.discountCode.toUpperCase())) {
    const d = await shopify.applyDiscountCodeChange({ type: "addDiscountCode", code: offer.discountCode });
    if (d.type === "error") console.warn("[Amplio] discount code", d.message);
  }
  api({
    type: "accept",
    offerId: offer.id,
    revenue,
    checkoutToken: ctx.token,
    total: ctx.total,
    items: bought,
    customerId: ctx.customerId,
  }).catch(() => {});
}
