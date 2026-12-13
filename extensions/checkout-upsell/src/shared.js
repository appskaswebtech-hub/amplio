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
export async function addOfferLine(offer, variant, pct, ctx) {
  const r = await shopify.applyCartLinesChange({
    type: "addCartLine",
    merchandiseId: `gid://shopify/ProductVariant/${variant.id}`,
    quantity: 1,
  });
  if (r.type === "error") throw new Error(r.message);
  const codes = (shopify.discountCodes.value ?? []).map((c) => c.code.toUpperCase());
  if (offer.discountCode && !codes.includes(offer.discountCode.toUpperCase())) {
    const d = await shopify.applyDiscountCodeChange({ type: "addDiscountCode", code: offer.discountCode });
    if (d.type === "error") console.warn("[Amplio] discount code", d.message);
  }
  api({ type: "accept", offerId: offer.id, revenue: (variant.shopPrice ?? variant.price) * (1 - pct / 100), checkoutToken: ctx.token, total: ctx.total }).catch(() => {});
}
