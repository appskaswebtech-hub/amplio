/**
 * Amplio checkbox upsell (Strategies → Placement → Checkbox Upsell): one product
 * under the cart lines. Ticking adds it (with the strategy's discount code),
 * unticking removes it - no page reload.
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { addOfferLine, api, checkoutContext, formatMoney, offerRequest } from "./shared.js";

export default async () => {
  render(<CheckboxUpsell />, document.body);
};

function CheckboxUpsell() {
  const ctx = checkoutContext();
  const [offer, setOffer] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Ask once per checkout (and again if the country changes).
  useEffect(() => {
    let off = false;
    api(offerRequest(ctx, "CHECKBOX"))
      .then((d) => !off && setOffer(d.offer ?? null))
      .catch((e) => {
        console.error("[Amplio] checkbox offer", e);
        if (!off) setOffer(null);
      });
    return () => {
      off = true;
    };
  }, [ctx.country]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!offer) {
    return offer === null && shopify.extension.editor ? (
      <s-banner tone="info" heading="Amplio checkbox upsell">
        <s-text>No strategy with the Checkbox Upsell placement matches this checkout. Create one in Amplio → Strategies.</s-text>
      </s-banner>
    ) : null;
  }
  const p = offer.products[0];
  const variant = p?.variants[0];
  if (!p || !variant) return null;
  const merchandiseId = `gid://shopify/ProductVariant/${variant.id}`;
  const line = ctx.lines.find((l) => l.merchandise?.id === merchandiseId);
  const pct = p.discountPercent || 0;
  const price = formatMoney(variant.price * (1 - pct / 100), p.currency);

  async function toggle() {
    setBusy(true);
    setError("");
    try {
      if (line) {
        const r = await shopify.applyCartLinesChange({ type: "removeCartLine", id: line.id, quantity: line.quantity });
        if (r.type === "error") throw new Error(r.message);
      } else {
        await addOfferLine(offer, variant, pct, ctx);
      }
    } catch (e) {
      console.error("[Amplio] checkbox upsell", e);
      setError("We couldn't update your order. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <s-box border="base" borderRadius="base" padding="base">
      <s-grid gridTemplateColumns="auto 1fr" gap="base" alignItems="center">
        {p.image ? <s-product-thumbnail src={p.image} alt={p.title} size="small" /> : <s-box />}
        <s-stack gap="small-200">
          <s-checkbox
            checked={!!line}
            disabled={busy}
            label={`${offer.headline || `Add ${p.title}`} · ${price}`}
            onChange={toggle}
          />
          {offer.description ? <s-text color="subdued">{offer.description}</s-text> : null}
          {pct > 0 ? (
            <s-text color="subdued">
              <s-text type="redundant">{formatMoney(variant.price, p.currency)}</s-text>
            </s-text>
          ) : null}
          {error ? <s-text tone="critical">{error}</s-text> : null}
        </s-stack>
      </s-grid>
    </s-box>
  );
}
