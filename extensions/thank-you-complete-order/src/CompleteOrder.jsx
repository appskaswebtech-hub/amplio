/**
 * Amplio – Complete Your Order (thank-you page block).
 * One recommended product, large: image, title, option picker, price, then the
 * quantity and "Add to my order" side by side. Shown while the order can still
 * be edited; it adds to the same order as the Amplio thank-you block.
 * Loading and adding are shared with that block (thank-you-widgets).
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { ErrorBoundary, reportError } from "../../thank-you-widgets/src/debug.jsx";
import { Added, Price, danish, useAdd, useBought, useOrderEdit } from "../../thank-you-widgets/src/AddToOrder.jsx";

export default async () => {
  try {
    render(
      <ErrorBoundary>
        <CompleteOrder />
      </ErrorBoundary>,
      document.body,
    );
  } catch (error) {
    reportError("mount-complete-order", error);
  }
};

function CompleteOrder() {
  const { data, ctx, added, setAdded } = useOrderEdit();
  const bought = useBought(data ?? {});
  if (!data) return null;

  // The strategy's offer first, then the other recommendations; never something already ordered.
  const offer = data.offer ?? null;
  const offerProducts = (offer?.products ?? []).map((p) => ({ ...p, offerId: offer.id, buttonText: offer.buttonText }));
  const product = [...offerProducts, ...(data.products ?? [])].find((p) => !bought.has(p.id) && p.variants?.length);
  if (!product && !added) return null;

  return (
    <s-section heading={danish() ? "Fuldfør din ordre" : "Complete your order"}>
      <s-stack gap="base">
        {added ? <Added added={added} payment={data.payment} onClose={() => setAdded(null)} /> : null}
        {product ? <Card key={product.id} product={product} ctx={ctx} /> : null}
      </s-stack>
    </s-section>
  );
}

function Card({ product: p, ctx }) {
  const a = useAdd(p, ctx);
  return (
    <s-stack gap="base">
      <s-box border="base" borderRadius="base" padding="large">
        {p.image ? (
          <s-image src={p.image} alt={p.title} aspectRatio="1" objectFit="contain" />
        ) : (
          <s-product-thumbnail alt={p.title} size="base" />
        )}
      </s-box>
      <s-text type="strong">{p.title}</s-text>
      {p.variants.length > 1 ? (
        <s-select
          label={danish() ? "Variant" : "Option"}
          value={a.variantId}
          onChange={(e) => a.setVariantId(/** @type {any} */ (e.currentTarget).value)}
        >
          {p.variants.map((v) => (
            <s-option key={v.id} value={v.id}>
              {v.title}
            </s-option>
          ))}
        </s-select>
      ) : null}
      <Price p={p} a={a} />
      <s-grid gridTemplateColumns="1fr 2fr" gap="small" alignItems="stretch">
        <s-number-field
          label={danish() ? "Antal" : "Quantity"}
          controls="stepper"
          min={1}
          max={10}
          step={1}
          value={String(a.qty)}
          onChange={(e) => {
            const n = Math.round(Number(/** @type {any} */ (e.currentTarget).value));
            a.setQty(Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : 1);
          }}
        />
        <s-button variant="primary" inlineSize="fill" loading={a.busy} onClick={a.add}>
          {p.buttonText || (danish() ? "Tilføj til min ordre" : "Add to my order")}
        </s-button>
      </s-grid>
      {a.error ? <s-text tone="critical">{a.error}</s-text> : null}
    </s-stack>
  );
}
