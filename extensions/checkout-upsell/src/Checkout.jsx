/**
 * Amplio checkout upsell: products from the Strategies with the "Checkout"
 * placement. "Add" puts the product in the cart and applies the strategy's
 * discount code. Products already in the cart are hidden.
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { addOfferLines, api, checkoutContext, formatMoney, offerRequest, safe } from "./shared.js";
import { ContentBlocks } from "./ContentBlocks.jsx";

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
        <ContentBlocks blocks={offer.content} ctx={blockContext(ctx)} />
        {products.slice(0, 3).map((p) => (
          <Row key={p.id} product={p} offer={offer} ctx={ctx} />
        ))}
      </s-stack>
    </s-section>
  );
}

/**
 * What the content blocks need on checkout: answers saved as cart attributes
 * (they become the order's Additional details), the live cart for the Rewards
 * bar, and the buyer journey for a required checkbox.
 */
function blockContext(ctx) {
  const editor = !!safe(() => shopify.extension.editor, false);
  const lines = ctx.lines.map((l) => ({
    productId: l.merchandise?.product?.id ?? "",
    quantity: l.quantity ?? 0,
    // Rewards bar counting only chosen products: their part of the subtotal.
    amount: Number(l.cost?.totalAmount?.amount ?? 0),
  }));
  return {
    editor,
    // Some checkouts (e.g. draft orders) can't take cart attributes: no questions there.
    inputs: editor || safe(() => shopify.instructions.value.attributes.canUpdateAttributes, true) !== false,
    answers: Object.fromEntries(
      (safe(() => shopify.attributes.value, []) ?? []).map((a) => [String(a.key).toLowerCase(), a.value ?? ""]),
    ),
    saveAnswer: async (key, value) => {
      const r = await shopify.applyAttributeChange(
        value ? { type: "updateAttribute", key, value } : { type: "removeAttribute", key },
      );
      if (r.type === "error") throw new Error(r.message || "We couldn't save this. Please try again.");
    },
    cart: {
      subtotal: ctx.total,
      currency: ctx.currency,
      items: lines.reduce((n, l) => n + l.quantity, 0),
      lines,
    },
    intercept: editor ? undefined : (fn) => shopify.buyerJourney.intercept(fn),
  };
}

export function Row({ product: p, offer, ctx }) {
  // "How products show" switches from the strategy (all off = plain rows).
  const display = offer.display ?? {};
  // The strategy's Quantity settings: where the picker starts and what it allows.
  const range = offer.quantity ?? { start: 1, min: 1, max: 10 };
  const canPick = offer.quantity ? range.max > range.min : !!display.quantity;
  const [variantId, setVariantId] = useState(p.variants[0]?.id ?? "");
  const [qty, setQty] = useState(range.start);
  // Mix and Match: the variants the customer ticked.
  const [picked, setPicked] = useState(/** @type {string[]} */ ([]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const variant = p.variants.find((v) => v.id === variantId) ?? p.variants[0];
  if (!variant) return null;
  const pct = p.discountPercent || 0;
  const money = (n) => formatMoney(n, p.currency);
  const mix = !!p.mixMatch && p.variants.length > 1;
  const now = variant.price * (1 - pct / 100);
  // Struck-through price: the price before the strategy discount, or the compare-at price.
  const was = Math.max(
    pct > 0 ? variant.price : 0,
    display.compareAt && variant.compareAtPrice > variant.price ? variant.compareAtPrice : 0,
  );

  async function add() {
    setBusy(true);
    setError("");
    try {
      const items = mix
        ? p.variants.filter((v) => picked.includes(v.id)).map((v) => ({ variant: v, quantity: 1 }))
        : [{ variant, quantity: canPick ? qty : range.start }];
      await addOfferLines(offer, items, pct, ctx);
      setPicked([]);
      setQty(range.start);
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
        {display.description && p.description ? <s-text color="subdued">{p.description}</s-text> : null}
        <s-stack direction="inline" gap="small-200">
          <s-text>{money(now)}</s-text>
          {was > now ? (
            <s-text color="subdued">
              <s-text type="redundant">{money(was)}</s-text>
            </s-text>
          ) : null}
        </s-stack>
        {mix ? (
          <s-stack gap="small-300">
            <s-text color="subdued">Pick a few</s-text>
            {p.variants.map((v) => (
              <s-checkbox
                key={v.id}
                label={v.title || p.title}
                checked={picked.includes(v.id)}
                onChange={(e) => {
                  const on = /** @type {any} */ (e.currentTarget).checked;
                  setPicked((cur) => (on ? [...new Set([...cur, v.id])] : cur.filter((x) => x !== v.id)));
                }}
              />
            ))}
          </s-stack>
        ) : p.variants.length > 1 ? (
          <s-select label="Option" value={variantId} onChange={(e) => setVariantId(/** @type {any} */ (e.currentTarget).value)}>
            {p.variants.map((v) => (
              <s-option key={v.id} value={v.id}>
                {v.title}
              </s-option>
            ))}
          </s-select>
        ) : null}
        {canPick && !mix ? (
          <s-number-field
            label="Quantity"
            controls="stepper"
            min={range.min}
            max={range.max}
            step={1}
            value={String(qty)}
            onChange={(e) => {
              const n = Math.round(Number(/** @type {any} */ (e.currentTarget).value));
              setQty(Number.isFinite(n) ? Math.min(range.max, Math.max(range.min, n)) : range.start);
            }}
          />
        ) : null}
        {error ? <s-text tone="critical">{error}</s-text> : null}
      </s-stack>
      <s-button variant="secondary" loading={busy} disabled={mix && !picked.length} onClick={add}>
        {offer.buttonText && offer.buttonText !== "Pay now" ? offer.buttonText : "Add"}
      </s-button>
    </s-grid>
  );
}
