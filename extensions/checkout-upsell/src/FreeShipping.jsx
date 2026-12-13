/**
 * Amplio free-shipping upsell (Strategies → Placement → Free Shipping Upsell):
 * below the free-shipping threshold (Settings → Checkout) it shows how much is
 * missing and the cheapest strategy product that reaches it, added in one click.
 * Hidden once the order ships free.
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, checkoutContext, formatMoney, offerRequest } from "./shared.js";
import { Row } from "./Checkout.jsx";

export default async () => {
  render(<FreeShippingUpsell />, document.body);
};

function FreeShippingUpsell() {
  const ctx = checkoutContext();
  const [offer, setOffer] = useState(undefined);

  // Ask again whenever the subtotal or country changes: the gap moves with them.
  useEffect(() => {
    let off = false;
    api(offerRequest(ctx, "FREE_SHIPPING"))
      .then((d) => !off && setOffer(d.offer ?? null))
      .catch((e) => {
        console.error("[Amplio] free shipping offer", e);
        if (!off) setOffer(null);
      });
    return () => {
      off = true;
    };
  }, [ctx.country, ctx.total]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!offer) {
    return offer === null && shopify.extension.editor ? (
      <s-banner tone="info" heading="Amplio free shipping upsell">
        <s-text>
          Shows when the order is below the free-shipping threshold (Amplio → Settings → Checkout) and a strategy with the Free Shipping
          Upsell placement matches.
        </s-text>
      </s-banner>
    ) : null;
  }
  const products = offer.products.filter((p) => !ctx.inCart.has(p.id));
  if (!products.length || !offer.freeShippingGap) return null;

  return (
    <s-box border="base" borderRadius="base" padding="base">
      <s-stack gap="base">
        <s-text type="strong">Add {formatMoney(offer.freeShippingGap, ctx.currency)} more to get free shipping</s-text>
        <Row product={products[0]} offer={offer} ctx={ctx} />
      </s-stack>
    </s-box>
  );
}
