/**
 * Amplio post-purchase upsell.
 *
 * 1. ShouldRender runs while the customer is paying. It asks the backend for
 *    a matching offer and stores it, so the offer page appears instantly.
 * 2. Render shows the offer. "Pay now" adds the product to the order with a
 *    signed changeset: no need to enter payment details again.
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

  const [quantity, setQuantity] = useState(1);
  const [calculated, setCalculated] = useState(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");

  const currency = inputData.initialPurchase.totalPriceSet.presentmentMoney.currencyCode;
  const money = (amount) => formatMoney(amount, currency, inputData.locale);

  // Record that the offer was seen.
  useEffect(() => {
    if (offer) track("VIEW");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ask Shopify for the exact amounts (taxes, shipping) for the chosen quantity.
  useEffect(() => {
    if (!offer) return;
    let cancelled = false;
    setLoading(true);
    calculateChangeset({ changes: buildChanges(offer, quantity) })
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
  }, [quantity]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!offer) return null;

  function track(type, revenue = 0) {
    return post("/api/post-purchase/event", inputData.token, {
      offerId: offer.id,
      type,
      revenue,
      referenceId: inputData.initialPurchase.referenceId,
      orderTotal: Number(inputData.initialPurchase.totalPriceSet.shopMoney.amount) || 0,
    }).catch(() => {});
  }

  async function accept() {
    setPaying(true);
    setError("");
    try {
      const { token } = await post("/api/post-purchase/sign-changeset", inputData.token, {
        referenceId: inputData.initialPurchase.referenceId,
        offerId: offer.id,
        variantId: offer.variantId,
        quantity,
      });
      const result = await applyChangeset(token);
      if (result.status === "unprocessed" || result.errors?.length) {
        setError(
          result.errors?.[0]?.message ||
            "We couldn't add this item. Your original order is safe.",
        );
        setPaying(false);
        return;
      }
      // Upsell revenue = the product, in the store's currency (no tax/shipping).
      await track("ACCEPT", lineTotal);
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

  const pct = linePercent(offer, quantity);
  // Prices from the server are in the store's currency; the customer may pay in
  // another one. Shopify's calculated amounts are already in their currency,
  // until then convert with the rate of the order they just paid.
  const paid = inputData.initialPurchase.totalPriceSet;
  const rate =
    paid.shopMoney.currencyCode === currency || !(Number(paid.shopMoney.amount) > 0)
      ? 1
      : Number(paid.presentmentMoney.amount) / Number(paid.shopMoney.amount);
  const lineTotal = Math.round(offer.originalPrice * quantity * (1 - pct / 100) * 100) / 100; // store currency
  const calcLine = (calculated?.addedLineItems?.[0] ?? calculated?.updatedLineItems?.[0])?.totalPriceSet?.presentmentMoney
    ?.amount;
  const shownLine = calcLine != null ? Number(calcLine) : lineTotal * rate;
  const shownOriginal = offer.originalPrice * quantity * rate;
  const shipping = calculated?.addedShippingLines?.[0]?.priceSet?.presentmentMoney?.amount;
  const taxes = calculated?.addedTaxLines?.reduce(
    (sum, line) => sum + Number(line.priceSet.presentmentMoney.amount),
    0,
  );
  const totalDue = calculated?.totalOutstandingSet?.presentmentMoney?.amount ?? shownLine;
  const hasDiscount = pct > 0;
  const savingLabel = `${Math.round(pct)}% off`;

  return (
    <BlockStack spacing="loose">
      <CalloutBanner title={offer.headline} spacing="loose">
        {hasDiscount
          ? `One-time offer: ${savingLabel}. It ships with the order you just placed.`
          : "It ships with the order you just placed."}
      </CalloutBanner>

      <Layout
        maxInlineSize={0.95}
        media={[
          { viewportSize: "small", sizes: [1, 0, 1], maxInlineSize: 0.9 },
          { viewportSize: "medium", sizes: [532, 0, 1], maxInlineSize: 420 },
          { viewportSize: "large", sizes: [560, 38, 340] },
        ]}
      >
        <View>
          {offer.image ? <Image source={offer.image} description={offer.productTitle} /> : null}
        </View>
        <View />
        <BlockStack spacing="xloose">
          <TextContainer>
            <Heading>{offer.productTitle}</Heading>
            {offer.variantTitle ? <TextBlock subdued>{offer.variantTitle}</TextBlock> : null}
            <BlockStack spacing="xtight">
              <Text size="large" emphasized>
                {money(shownLine / quantity)}
              </Text>
              {hasDiscount ? (
                <Text role="deletion" subdued>
                  {money(offer.originalPrice * rate)}
                </Text>
              ) : null}
            </BlockStack>
            {offer.description ? <TextBlock>{offer.description}</TextBlock> : null}
          </TextContainer>

          <Select
            label="Quantity"
            value={String(quantity)}
            onChange={(value) => setQuantity(Number(value))}
            options={Array.from({ length: offer.maxQuantity || 5 }, (_, i) => i + 1).map((n) => ({ label: String(n), value: String(n) }))}
          />

          <BlockStack spacing="tight">
            <Separator />
            <PriceRow label="Subtotal" value={money(shownLine)} />
            {hasDiscount && shownOriginal - shownLine > 0.005 ? (
              <PriceRow label="You save" value={`-${money(shownOriginal - shownLine)}`} />
            ) : null}
            <PriceRow
              label="Shipping"
              value={loading ? "…" : shipping && Number(shipping) > 0 ? money(shipping) : "Free"}
            />
            <PriceRow label="Taxes" value={loading ? "…" : money(taxes || 0)} />
            <Separator />
            <PriceRow label="Total" value={loading ? "…" : money(totalDue)} bold />
          </BlockStack>

          {error ? (
            <CalloutBanner border="none" background="secondary">
              {error}
            </CalloutBanner>
          ) : null}

          <BlockStack spacing="tight">
            <Button onPress={accept} submit loading={paying} disabled={loading || paying}>
              {`${offer.buttonText || "Pay now"} · ${money(totalDue)}`}
            </Button>
            <Button onPress={decline} subdued disabled={paying}>
              No thanks
            </Button>
          </BlockStack>
        </BlockStack>
      </Layout>
    </BlockStack>
  );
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

/** Preview changes for calculateChangeset. The server re-signs these from the stored offer. */
function buildChanges(offer, quantity) {
  const change = { type: "add_variant", variantID: offer.variantId, quantity };
  const pct = linePercent(offer, quantity);
  if (pct > 0) change.discount = { value: pct, valueType: "percentage", title: "Post-purchase offer" };
  return [change];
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
