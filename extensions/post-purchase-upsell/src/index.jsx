/**
 * Amplio post-purchase upsell.
 *
 * 1. ShouldRender runs while the customer is paying. It asks the backend for
 *    a matching offer and stores it, so the offer page appears instantly.
 * 2. Render shows the offer: one product, or a grid when the strategy says
 *    "Show all products in a grid", with the strategy's countdown timer.
 *    "Pay now" adds the products to the order with a signed changeset: no
 *    need to enter payment details again.
 */
import React, { useEffect, useState } from "react";
import {
  extend,
  render,
  useExtensionInput,
  BlockStack,
  Button,
  CalloutBanner,
  Heading,
  Image,
  Layout,
  Select,
  Separator,
  Text,
  TextBlock,
  TextContainer,
  Tiles,
  View,
} from "@shopify/post-purchase-ui-extensions-react";
import { APP_URL } from "./config.js";

async function post(path, token, body) {
  const res = await fetch(`${APP_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} failed: ${res.status}`);
  return res.json();
}

extend("Checkout::PostPurchase::ShouldRender", async ({ inputData, storage }) => {
  try {
    const purchase = inputData.initialPurchase;
    const { offer } = await post("/api/post-purchase/offer", inputData.token, {
      productIds: purchase.lineItems.map((line) => line.product.id),
      total: Number(purchase.totalPriceSet.shopMoney.amount),
      countryCode: purchase.destinationCountryCode ?? null,
      referenceId: purchase.referenceId,
      customerId: purchase.customerId ?? null,
      currencyCode: purchase.totalPriceSet.shopMoney.currencyCode,
    });
    if (!offer) return { render: false };
    await storage.update({ offer });
    return { render: true };
  } catch (error) {
    console.error(error);
    return { render: false };
  }
});

render("Checkout::PostPurchase::Render", () => <App />);

export function App() {
  const { storage, inputData, calculateChangeset, applyChangeset, done } = useExtensionInput();
  const offer = storage.initialData?.offer;
  // Older offers carry one product at the top level.
  const products = offer ? (offer.products?.length ? offer.products : [offer]) : [];
  const grid = !!offer?.grid && products.length > 1;
  const maxQty = offer?.maxQuantity || 5;
  // The strategy's Quantity settings per product: start, at least, at most.
  const range = offer?.quantity ?? { start: 1, min: 1, max: maxQty };

  // Quantity per variant. Single product: the start. Grid: the customer picks (0 = not added).
  const [quantities, setQuantities] = useState(() =>
    Object.fromEntries(products.map((p, i) => [p.variantId, grid ? (i === 0 ? range.start : 0) : range.start])),
  );
  const [calculated, setCalculated] = useState(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");
  const [deadline] = useState(() => (offer?.countdownMinutes ? Date.now() + offer.countdownMinutes * 60_000 : null));
  const [now, setNow] = useState(() => Date.now());

  const currency = inputData.initialPurchase.totalPriceSet.presentmentMoney.currencyCode;
  const money = (amount) => formatMoney(amount, currency, inputData.locale);
  const chosen = products.filter((p) => (quantities[p.variantId] || 0) > 0);
  const totalQty = chosen.reduce((n, p) => n + quantities[p.variantId], 0);
  const changesKey = chosen.map((p) => `${p.variantId}:${quantities[p.variantId]}`).join(",");

  // Record that the offer was seen (and which products, for "Product Offer Behavior").
  useEffect(() => {
    if (offer) track("VIEW");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Countdown Timer: when it runs out the offer closes.
  useEffect(() => {
    if (!deadline) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [deadline]);
  const left = deadline ? Math.max(0, deadline - now) : null;
  useEffect(() => {
    if (left === 0 && !paying) decline();
  }, [left]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ask Shopify for the exact amounts (taxes, shipping) for the chosen items.
  useEffect(() => {
    if (!offer || !chosen.length) return undefined; // nothing chosen: amounts aren't shown
    let cancelled = false;
    setLoading(true);
    calculateChangeset({ changes: chosen.map((p) => buildChange(p, quantities[p.variantId])) })
      .then((result) => {
        if (!cancelled) setCalculated(result.calculatedPurchase ?? null);
      })
      .catch(() => {
        if (!cancelled) setCalculated(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [changesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!offer) return null;

  // `lines` (ACCEPT): the products bought, for Amplio's Analytics.
  function track(type, revenue = 0, lines = []) {
    return post("/api/post-purchase/event", inputData.token, {
      offerId: offer.id,
      type,
      revenue,
      referenceId: inputData.initialPurchase.referenceId,
      orderTotal: Number(inputData.initialPurchase.totalPriceSet.shopMoney.amount) || 0,
      customerId: inputData.initialPurchase.customerId ?? null,
      productIds: products.map((p) => p.productId).filter(Boolean),
      lines,
    }).catch(() => {});
  }

  async function accept() {
    if (!chosen.length) return;
    if (totalQty > maxQty) {
      setError(`You can add up to ${maxQty} items.`);
      return;
    }
    setPaying(true);
    setError("");
    try {
      const { token } = await post("/api/post-purchase/sign-changeset", inputData.token, {
        referenceId: inputData.initialPurchase.referenceId,
        offerId: offer.id,
        items: chosen.map((p) => ({ variantId: p.variantId, quantity: quantities[p.variantId] })),
      });
      const result = await applyChangeset(token);
      if (result.status === "unprocessed" || result.errors?.length) {
        setError(result.errors?.[0]?.message || "We couldn't add this item. Your original order is safe.");
        setPaying(false);
        return;
      }
      // Upsell revenue = the products, in the store's currency (no tax/shipping).
      await track(
        "ACCEPT",
        lineTotal,
        chosen.map((p) => ({
          productId: p.productId,
          quantity: quantities[p.variantId],
          revenue: lineOf(p, quantities[p.variantId]),
        })),
      );
      done();
    } catch (e) {
      console.error(e);
      setError("Something went wrong. Your original order is safe.");
      setPaying(false);
    }
  }

  async function decline() {
    setPaying(true);
    await track("DECLINE");
    done();
  }

  // Prices from the server are in the store's currency; the customer may pay in
  // another one. Shopify's calculated amounts are already in their currency,
  // until then convert with the rate of the order they just paid.
  const paid = inputData.initialPurchase.totalPriceSet;
  const rate =
    paid.shopMoney.currencyCode === currency || !(Number(paid.shopMoney.amount) > 0)
      ? 1
      : Number(paid.presentmentMoney.amount) / Number(paid.shopMoney.amount);
  const lineOf = (p, q) => Math.round(p.originalPrice * q * (1 - linePercent(p, q) / 100) * 100) / 100; // store currency
  const lineTotal = chosen.reduce((sum, p) => sum + lineOf(p, quantities[p.variantId]), 0);
  const originalTotal = chosen.reduce((sum, p) => sum + p.originalPrice * quantities[p.variantId], 0) * rate;
  const calc = chosen.length ? calculated : null;
  const busy = chosen.length ? loading : false;
  const calcLines = [...(calc?.addedLineItems ?? []), ...(calc?.updatedLineItems ?? [])];
  const calcSum = calcLines.length
    ? calcLines.reduce((sum, l) => sum + Number(l.totalPriceSet?.presentmentMoney?.amount ?? 0), 0)
    : null;
  const shownLine = calcSum != null ? calcSum : lineTotal * rate;
  const shipping = calc?.addedShippingLines?.[0]?.priceSet?.presentmentMoney?.amount;
  const taxes = calc?.addedTaxLines?.reduce((sum, line) => sum + Number(line.priceSet.presentmentMoney.amount), 0);
  const totalDue = calc?.totalOutstandingSet?.presentmentMoney?.amount ?? shownLine;
  const bestPct = Math.max(...products.map((p) => linePercent(p, 1)));
  // Quantities within the strategy's range (and up to `to`); the grid also offers 0 = not added.
  const qtyOptions = (withZero, to = maxQty) => {
    const top = Math.min(to, range.max);
    const list = withZero ? [0] : [];
    for (let n = range.min; n <= top; n++) list.push(n);
    return list.map((n) => ({ label: String(n), value: String(n) }));
  };
  const setQty = (variantId, n) => {
    setError("");
    setQuantities((q) => ({ ...q, [variantId]: n }));
  };

  const totals = (
    <BlockStack spacing="tight">
      <Separator />
      <PriceRow label="Subtotal" value={money(shownLine)} />
      {originalTotal - shownLine > 0.005 ? <PriceRow label="You save" value={`-${money(originalTotal - shownLine)}`} /> : null}
      <PriceRow label="Shipping" value={busy ? "…" : shipping && Number(shipping) > 0 ? money(shipping) : "Free"} />
      <PriceRow label="Taxes" value={busy ? "…" : money(taxes || 0)} />
      <Separator />
      <PriceRow label="Total" value={busy ? "…" : money(totalDue)} bold />
    </BlockStack>
  );
  const actions = (
    <BlockStack spacing="tight">
      {error ? (
        <CalloutBanner border="none" background="secondary">
          {error}
        </CalloutBanner>
      ) : null}
      <Button onPress={accept} submit loading={paying} disabled={busy || paying || !chosen.length}>
        {`${offer.buttonText || "Pay now"} · ${money(totalDue)}`}
      </Button>
      <Button onPress={decline} subdued disabled={paying}>
        No thanks
      </Button>
    </BlockStack>
  );

  return (
    <BlockStack spacing="loose">
      <CalloutBanner title={offer.headline} spacing="loose">
        {bestPct > 0
          ? `One-time offer: ${grid ? "up to " : ""}${Math.round(bestPct)}% off. It ships with the order you just placed.`
          : "It ships with the order you just placed."}
        {left !== null ? ` Offer ends in ${countdown(left)}.` : ""}
      </CalloutBanner>

      {grid ? (
        <BlockStack spacing="loose">
          {offer.description ? <TextBlock>{offer.description}</TextBlock> : null}
          {maxQty < 5 ? <TextBlock subdued>{`You can add up to ${maxQty} item${maxQty === 1 ? "" : "s"} in total.`}</TextBlock> : null}
          {products.map((p, idx) => {
            const pct = linePercent(p, 1);
            const mine = quantities[p.variantId] || 0;
            // Quantity Limits count all products together: this one can go up to what the others leave.
            const room = Math.max(mine, maxQty - (totalQty - mine));
            return (
              <BlockStack key={p.variantId} spacing="loose">
                {idx ? <Separator /> : null}
                <Layout
                  blockAlignment="center"
                  media={[
                    { viewportSize: "small", sizes: [0.3, 0.05, 0.65, 0, 1] },
                    { viewportSize: "medium", sizes: [0.18, 0.04, 0.5, 0.04, 0.24] },
                    { viewportSize: "large", sizes: [0.16, 0.04, 0.54, 0.04, 0.22] },
                  ]}
                >
                  <View>{p.image ? <Image source={p.image} description={p.productTitle} /> : null}</View>
                  <View />
                  <TextContainer>
                    <Text emphasized>{p.productTitle}</Text>
                    {p.variantTitle ? <TextBlock subdued>{p.variantTitle}</TextBlock> : null}
                    <TextBlock>
                      <Text emphasized>{money(p.originalPrice * (1 - pct / 100) * rate)}</Text>
                      {pct > 0 ? " " : ""}
                      {pct > 0 ? (
                        <Text role="deletion" subdued>
                          {money(p.originalPrice * rate)}
                        </Text>
                      ) : null}
                    </TextBlock>
                  </TextContainer>
                  <View />
                  <Select
                    label="Quantity"
                    value={String(mine)}
                    onChange={(value) => setQty(p.variantId, Number(value))}
                    options={qtyOptions(true, room)}
                  />
                </Layout>
              </BlockStack>
            );
          })}
          {totals}
          {actions}
        </BlockStack>
      ) : (
        <Layout
          maxInlineSize={0.95}
          media={[
            { viewportSize: "small", sizes: [1, 0, 1], maxInlineSize: 0.9 },
            { viewportSize: "medium", sizes: [532, 0, 1], maxInlineSize: 420 },
            { viewportSize: "large", sizes: [560, 38, 340] },
          ]}
        >
          <View>{products[0].image ? <Image source={products[0].image} description={products[0].productTitle} /> : null}</View>
          <View />
          <BlockStack spacing="xloose">
            <TextContainer>
              <Heading>{products[0].productTitle}</Heading>
              {products[0].variantTitle ? <TextBlock subdued>{products[0].variantTitle}</TextBlock> : null}
              <BlockStack spacing="xtight">
                <Text size="large" emphasized>
                  {money(shownLine / Math.max(1, totalQty))}
                </Text>
                {linePercent(products[0], totalQty) > 0 ? (
                  <Text role="deletion" subdued>
                    {money(products[0].originalPrice * rate)}
                  </Text>
                ) : null}
              </BlockStack>
              {offer.description ? <TextBlock>{offer.description}</TextBlock> : null}
            </TextContainer>
            <Select
              label="Quantity"
              value={String(quantities[products[0].variantId] || range.start)}
              onChange={(value) => setQty(products[0].variantId, Number(value))}
              options={qtyOptions(false)}
            />
            {totals}
            {actions}
          </BlockStack>
        </Layout>
      )}
    </BlockStack>
  );
}

function countdown(ms) {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

function PriceRow({ label, value, bold = false }) {
  return (
    <Tiles>
      <TextBlock size="small" emphasized={bold}>
        {label}
      </TextBlock>
      <TextContainer alignment="trailing">
        <TextBlock size="small" emphasized={bold}>
          {value}
        </TextBlock>
      </TextContainer>
    </Tiles>
  );
}

/** Preview change for calculateChangeset. The server re-signs these from the stored offer. */
function buildChange(product, quantity) {
  const change = { type: "add_variant", variantID: product.variantId, quantity };
  const pct = linePercent(product, quantity);
  if (pct > 0) change.discount = { value: pct, valueType: "percentage", title: "Post-purchase offer" };
  return change;
}

/** Discount % for this quantity (Buy X, get Y changes with the quantity). */
function linePercent(offer, quantity) {
  const byQty = offer.lineDiscounts && offer.lineDiscounts[quantity];
  if (typeof byQty === "number") return byQty;
  return offer.discountType === "PERCENTAGE" ? Number(offer.discountValue) || 0 : 0;
}

function formatMoney(amount, currency, locale) {
  try {
    return new Intl.NumberFormat(locale || "en", { style: "currency", currency }).format(
      Number(amount),
    );
  } catch {
    return `${Number(amount).toFixed(2)} ${currency}`;
  }
}
