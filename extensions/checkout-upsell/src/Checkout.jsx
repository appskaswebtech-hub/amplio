/**
 * Amplio checkout upsell: products from the Strategies with the "Checkout"
 * placement. "Add" puts the product in the cart and applies the strategy's
 * discount code. Products already in the cart are hidden.
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { APP_URL } from "./config.js";

export default async () => {
  render(<CheckoutUpsell />, document.body);
};

async function api(body) {
  const token = await shopify.sessionToken.get();
  const res = await fetch(`${APP_URL}/api/checkout-offer`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

const safe = (fn, fallback = null) => {
  try {
    return fn() ?? fallback;
  } catch {
    return fallback;
  }
};

function CheckoutUpsell() {
  const lines = shopify.lines.value ?? [];
  const inCart = new Set(lines.map((l) => l.merchandise?.product?.id).filter(Boolean));
  const total = Number(shopify.cost.subtotalAmount?.value?.amount ?? shopify.cost.totalAmount?.value?.amount ?? 0);
  const currency = shopify.cost.totalAmount?.value?.currencyCode ?? "";
  const country = safe(() => shopify.shippingAddress?.value?.countryCode) || safe(() => shopify.localization.country.value?.isoCode) || null;
  const customerId = safe(() => shopify.buyerIdentity?.customer?.value?.id);
  const token = safe(() => shopify.checkoutToken.value);
  const [offer, setOffer] = useState(undefined);

  // Ask once per checkout (and again if the country changes).
  useEffect(() => {
    let off = false;
    api({ type: "offer", productIds: [...inCart], total, countryCode: country, currencyCode: currency, customerId, checkoutToken: token })
      .then((d) => !off && setOffer(d.offer ?? null))
      .catch((e) => {
        console.error("[Amplio] checkout offer", e);
        if (!off) setOffer(null);
      });
    return () => {
      off = true;
    };
  }, [country]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!offer) {
    return offer === null && shopify.extension.editor ? (
      <s-banner tone="info" heading="Amplio checkout upsell">
        <s-text>No strategy with the Checkout placement matches this checkout. Create one in Amplio → Strategies.</s-text>
      </s-banner>
    ) : null;
  }
  const products = offer.products.filter((p) => !inCart.has(p.id));
  if (!products.length) return null;

  return (
    <s-section heading={offer.headline || "You may also like"}>
      <s-stack gap="base">
        {offer.description ? <s-text color="subdued">{offer.description}</s-text> : null}
        {products.slice(0, 3).map((p) => (
          <Row key={p.id} product={p} offer={offer} total={total} token={token} />
        ))}
      </s-stack>
    </s-section>
  );
}

function Row({ product: p, offer, total, token }) {
  const [variantId, setVariantId] = useState(p.variants[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const variant = p.variants.find((v) => v.id === variantId) ?? p.variants[0];
  if (!variant) return null;
  const pct = p.discountPercent || 0;
  const money = (n) => safe(() => shopify.i18n.formatCurrency(n, { currency: p.currency }), `${n.toFixed(2)} ${p.currency}`);

  async function add() {
    setBusy(true);
    setError("");
    try {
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
      api({ type: "accept", offerId: offer.id, revenue: (variant.shopPrice ?? variant.price) * (1 - pct / 100), checkoutToken: token, total }).catch(() => {});
    } catch (e) {
      console.error("[Amplio] add to cart", e);
      setError("We couldn't add this item. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
      {p.image ? <s-product-thumbnail src={p.image} alt={p.title} /> : <s-box />}
      <s-stack gap="small-200">
        <s-text type="strong">{p.title}</s-text>
        <s-stack direction="inline" gap="small-200">
          <s-text>{money(variant.price * (1 - pct / 100))}</s-text>
          {pct > 0 ? (
            <s-text color="subdued">
              <s-text type="redundant">{money(variant.price)}</s-text>
            </s-text>
          ) : null}
        </s-stack>
        {p.variants.length > 1 ? (
          <s-select label="Option" value={variantId} onChange={(e) => setVariantId(/** @type {any} */ (e.currentTarget).value)}>
            {p.variants.map((v) => (
              <s-option key={v.id} value={v.id}>
                {v.title}
              </s-option>
            ))}
          </s-select>
        ) : null}
        {error ? <s-text tone="critical">{error}</s-text> : null}
      </s-stack>
      <s-button variant="secondary" loading={busy} onClick={add}>
        {offer.buttonText && offer.buttonText !== "Pay now" ? offer.buttonText : "Add"}
      </s-button>
    </s-grid>
  );
}
