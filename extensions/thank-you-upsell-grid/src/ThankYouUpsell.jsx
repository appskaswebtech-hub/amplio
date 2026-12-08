/**
 * Amplio thank-you upsell (order summary column).
 * Customers tick a few add-ons, pick quantities and check out a NEW order with
 * the merchant's discount code already applied (cart permalink).
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { APP_URL } from "./config.js";
import { ErrorBoundary, devLog, reportError } from "./debug.jsx";

const PAGE_SIZE = 4;

export default async () => {
  try {
    devLog("mounted");
    render(
      <ErrorBoundary>
        <ThankYouUpsell />
      </ErrorBoundary>,
      document.body,
    );
  } catch (error) {
    reportError("mount", error);
  }
};

async function api(path, init = {}) {
  const token = await shopify.sessionToken.get();
  const res = await fetch(`${APP_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

function ThankYouUpsell() {
  const [upsell, setUpsell] = useState(undefined); // undefined = loading, null = nothing to show
  // selections: { [productId]: { checked, qty, variantId } }
  const [picks, setPicks] = useState({});
  const [page, setPage] = useState(0);

  useEffect(() => {
    api("/api/thank-you-upsell")
      .then((data) => setUpsell(data.upsell ?? (isEditor() ? sampleUpsell() : null)))
      .catch((e) => {
        reportError("load-upsell", e);
        // Customize: still show what the block looks like.
        setUpsell(isEditor() ? sampleUpsell() : null);
      });
  }, []);

  // Skip products the customer just bought.
  const products = useMemo(() => {
    if (!upsell) return [];
    const bought = new Set(
      (shopify.lines?.value ?? []).map((line) => line?.merchandise?.product?.id).filter(Boolean),
    );
    return upsell.products.filter((p) => !bought.has(p.id));
  }, [upsell]);

  if (upsell === undefined) {
    return (
      <s-stack gap="base">
        <s-skeleton-paragraph />
        <s-skeleton-paragraph />
      </s-stack>
    );
  }
  if (!upsell || products.length === 0) return null;
  const preview = !!upsell.preview;

  const pages = Math.ceil(products.length / PAGE_SIZE);
  const current = Math.min(page, pages - 1);
  const visible = products.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  const pickOf = (p) => picks[p.id] ?? { checked: false, qty: 1, variantId: p.variants[0].id };
  const update = (p, patch) => setPicks((prev) => ({ ...prev, [p.id]: { ...pickOf(p), ...patch } }));

  const selected = products
    .map((p) => ({ p, pick: pickOf(p) }))
    .filter(({ pick }) => pick.checked);
  const itemCount = selected.reduce((n, { pick }) => n + pick.qty, 0);
  const total = selected.reduce((sum, { p, pick }) => {
    const v = p.variants.find((x) => x.id === pick.variantId) ?? p.variants[0];
    return sum + discounted(v.price, p.discounted ? upsell.discountPercent : 0) * pick.qty;
  }, 0);

  const cartUrl = selected.length && !preview
    ? `https://${upsell.shopDomain}/cart/${selected
        .map(({ pick }) => `${pick.variantId}:${pick.qty}`)
        .join(",")}${upsell.code ? `?discount=${encodeURIComponent(upsell.code)}` : ""}`
    : undefined;

  function trackClick() {
    api("/api/thank-you-upsell", {
      method: "POST",
      body: JSON.stringify({
        orderId: shopify.orderConfirmation.value?.order?.id ?? null,
        items: itemCount,
        value: Math.round(total * 100) / 100,
      }),
    }).catch((e) => reportError("track-click", e));
  }

  return (
    <s-stack gap="base">
      <s-stack gap="small-200">
        <s-text type="strong">{upsell.heading}</s-text>
        {upsell.subheading ? <s-text color="subdued">{upsell.subheading}</s-text> : null}
      </s-stack>

      <s-stack gap="small">
        {visible.map((p) => (
          <ProductCard
            key={p.id}
            product={p}
            pick={pickOf(p)}
            percent={p.discounted ? upsell.discountPercent : 0}
            compact={!!upsell.compact}
            onChange={(patch) => update(p, patch)}
          />
        ))}
      </s-stack>

      {preview ? (
        <s-text color="subdued">
          Preview with sample products. Pick the real products in Amplio → App blocks → Upsell Products (Grid).
        </s-text>
      ) : null}

      {pages > 1 ? (
        <s-stack direction="inline" gap="base" alignItems="center" justifyContent="center">
          <s-button
            variant="secondary"
            accessibilityLabel="Previous products"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            <s-icon type="chevron-left" />
          </s-button>
          <s-text>
            {current + 1} / {pages}
          </s-text>
          <s-button
            variant="secondary"
            accessibilityLabel="More products"
            disabled={current >= pages - 1}
            onClick={() => setPage(current + 1)}
          >
            <s-icon type="chevron-right" />
          </s-button>
        </s-stack>
      ) : null}

      <s-button
        variant="primary"
        inlineSize="fill"
        disabled={!cartUrl && !(preview && selected.length)}
        href={cartUrl}
        onClick={cartUrl ? trackClick : undefined}
      >
        {cartUrl || (preview && selected.length)
          ? `${upsell.buttonText} · ${itemCount} ${itemCount === 1 ? "item" : "items"} · ${money(total, products[0].currency)}`
          : "Select items"}
      </s-button>
    </s-stack>
  );
}

function isEditor() {
  try {
    return !!shopify.extension?.editor;
  } catch {
    return false;
  }
}

/** Sample grid for the checkout editor when nothing is set up yet. */
function sampleUpsell() {
  let currency = "USD";
  try {
    currency = shopify.cost?.totalAmount?.value?.currencyCode || currency;
  } catch {
    /* keep USD */
  }
  const product = (n, price) => ({
    id: `sample-${n}`,
    title: `Sample product ${n}`,
    image: null,
    currency,
    discounted: true,
    variants: [{ id: `sample-variant-${n}`, title: "", price }],
  });
  return {
    preview: true,
    heading: "Complete your order",
    subheading: "Add these to a new order and save 10%",
    buttonText: "Checkout",
    discountPercent: 10,
    code: "",
    compact: false,
    shopDomain: "",
    products: [product(1, 25), product(2, 40), product(3, 18)],
  };
}

function ProductCard({ product: p, pick, percent, compact, onChange }) {
  const variant = p.variants.find((v) => v.id === pick.variantId) ?? p.variants[0];
  const price = discounted(variant.price, percent);
  const label = `${pick.checked ? "Remove" : "Add"} ${p.title}`;

  return (
    <s-box border="base" borderRadius="base" padding={compact ? "small-300" : "small-100"}>
      <s-grid gridTemplateColumns="auto auto 1fr" gap={compact ? "small-300" : "small"} alignItems="start">
        <s-checkbox
          accessibilityLabel={label}
          checked={pick.checked}
          onChange={(e) => onChange({ checked: /** @type {any} */ (e.currentTarget).checked })}
        />
        <s-product-thumbnail src={p.image ?? undefined} alt={p.title} size="base" />
        <s-stack gap={compact ? "small-400" : "small"}>
          <s-grid gridTemplateColumns="1fr auto" gap="small" alignItems="start">
            <s-text>{p.title}</s-text>
            <s-stack gap="none" alignItems="end">
              {percent > 0 ? (
                <s-stack direction="inline" gap="small-200" alignItems="center">
                  <s-text tone="critical">-{percent}%</s-text>
                  <s-text type="redundant" color="subdued">
                    {money(variant.price, p.currency)}
                  </s-text>
                </s-stack>
              ) : null}
              <s-text type="strong">{money(price, p.currency)}</s-text>
            </s-stack>
          </s-grid>

          {p.variants.length > 1 ? (
            <s-select
              label="Option"
              value={pick.variantId}
              onChange={(e) => onChange({ variantId: /** @type {any} */ (e.currentTarget).value })}
            >
              {p.variants.map((v) => (
                <s-option key={v.id} value={v.id}>
                  {v.title}
                </s-option>
              ))}
            </s-select>
          ) : null}

          <s-box border="base" borderRadius="base" padding="small-200">
            <s-grid gridTemplateColumns="1fr auto auto" gap="small" alignItems="center">
              <s-stack gap="none">
                <s-text color="subdued">Qty</s-text>
                <s-text>{pick.qty}</s-text>
              </s-stack>
              <s-button
                variant="secondary"
                accessibilityLabel={`Decrease ${p.title}`}
                disabled={pick.qty <= 1}
                onClick={() => onChange({ qty: Math.max(1, pick.qty - 1) })}
              >
                −
              </s-button>
              <s-button
                variant="secondary"
                accessibilityLabel={`Increase ${p.title}`}
                disabled={pick.qty >= 10}
                onClick={() => onChange({ qty: Math.min(10, pick.qty + 1), checked: true })}
              >
                +
              </s-button>
            </s-grid>
          </s-box>
        </s-stack>
      </s-grid>
    </s-box>
  );
}

function discounted(price, percent) {
  return Math.round(price * (1 - (percent || 0) / 100) * 100) / 100;
}

function money(amount, currency) {
  try {
    return shopify.i18n.formatCurrency(Number(amount), { currency });
  } catch {
    return `${Number(amount).toFixed(2)} ${currency}`;
  }
}
