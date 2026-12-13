/**
 * Amplio checkout upsell: products from the Strategies with the "Checkout"
 * placement. "Add" puts the product in the cart and applies the strategy's
 * discount code. Products already in the cart are hidden.
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { addOfferLine, api, checkoutContext, formatMoney, offerRequest } from "./shared.js";

export default async () => {
  render(<CheckoutUpsell />, document.body);
};

function CheckoutUpsell() {
  const ctx = checkoutContext();
  const { inCart, country } = ctx;
  const [offer, setOffer] = useState(undefined);

  // Ask once per checkout (and again if the country changes).
  useEffect(() => {
    let off = false;
    api(offerRequest(ctx, "CHECKOUT"))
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
          <Row key={p.id} product={p} offer={offer} ctx={ctx} />
        ))}
      </s-stack>
    </s-section>
  );
}

export function Row({ product: p, offer, ctx }) {
  const [variantId, setVariantId] = useState(p.variants[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const variant = p.variants.find((v) => v.id === variantId) ?? p.variants[0];
  if (!variant) return null;
  const pct = p.discountPercent || 0;
  const money = (n) => formatMoney(n, p.currency);

  async function add() {
    setBusy(true);
    setError("");
    try {
      await addOfferLine(offer, variant, pct, ctx);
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
