/**
 * "Add products to your order" on the thank-you page.
 * A countdown shows how long the order can still be edited; until then the
 * customer can search products and add them to the SAME order. Shopify then
 * collects the extra amount on its payment page.
 */
import "@shopify/ui-extensions/preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { APP_URL } from "./config.js";
import { reportError } from "./debug.jsx";

const PAGE_SIZE = 2;
const PENDING_RETRIES = 6;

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
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed: ${res.status}`);
  return json;
}

function isEditor() {
  try {
    return !!shopify.extension?.editor;
  } catch {
    return false;
  }
}

export function AddToOrder() {
  const editor = isEditor();
  const confirmation = shopify.orderConfirmation?.value;
  const orderId = confirmation?.order?.id ?? "";
  const number = confirmation?.number ?? "";

  const [data, setData] = useState(undefined); // undefined = loading, null = nothing to show
  const [now, setNow] = useState(() => Date.now());
  const [expanded, setExpanded] = useState(true);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [page, setPage] = useState(0);
  const [added, setAdded] = useState(null);

  // Load the edit window and suggested products.
  useEffect(() => {
    if (editor) {
      // Show the merchant's real picks; sample products only if the app can't be reached.
      let off = false;
      const sample = sampleData();
      setData(sample);
      api("/api/thank-you-edit?preview=1")
        .then((d) => {
          if (!off && d.products?.length) setData({ ...sample, products: d.products, real: true });
        })
        .catch((e) => reportError("preview-add-to-order", e));
      return () => {
        off = true;
      };
    }
    if (!orderId || !number) {
      setData(null);
      return undefined;
    }
    let cancelled = false;
    let timer;
    let tries = 0;
    const load = () =>
      api(`/api/thank-you-edit?orderId=${encodeURIComponent(orderId)}&number=${encodeURIComponent(number)}`)
        .then((d) => {
          if (cancelled) return;
          // The order is created a few seconds after this page opens.
          if (d.status === "pending" && tries++ < PENDING_RETRIES) {
            timer = setTimeout(load, 3000);
            return;
          }
          setData(d.status === "open" ? d : null);
        })
        .catch((e) => {
          reportError("load-add-to-order", e);
          if (!cancelled) setData(null);
        });
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [editor, orderId, number]);

  // Countdown.
  useEffect(() => {
    if (!data) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [data]);

  // Search (debounced).
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults(null);
      setSearching(false);
      return undefined;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      if (editor) {
        const lower = term.toLowerCase();
        setResults((data?.products ?? []).filter((p) => p.title.toLowerCase().includes(lower)));
        setSearching(false);
        return;
      }
      api(`/api/thank-you-edit?q=${encodeURIComponent(term)}`)
        .then((d) => setResults(d.products ?? []))
        .catch((e) => {
          reportError("search-add-to-order", e);
          setResults([]);
        })
        .finally(() => setSearching(false));
    }, 350);
    return () => clearTimeout(timer);
  }, [query, editor, data]);

  // Don't offer what the customer just bought.
  const bought = useMemo(
    () => new Set((shopify.lines?.value ?? []).map((l) => l?.merchandise?.product?.id).filter(Boolean)),
    [],
  );

  if (data === undefined || data === null) return null;
  const left = new Date(data.deadline).getTime() - now;
  if (left <= 0) return null;

  // The upsell strategy's products come first, with its discount and button text.
  const offer = data.offer ?? null;
  const offerProducts = (offer?.products ?? []).map((p) => ({ ...p, offerId: offer.id, buttonText: offer.buttonText }));
  const list = (results ?? [...offerProducts, ...data.products]).filter((p) => !bought.has(p.id));
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const visible = list.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  return (
    <s-section>
      <s-stack gap="base">
        <s-text>
          <s-text type="strong">{countdown(left)}</s-text> left to edit your order.
        </s-text>

        <s-box border="base" borderRadius="base">
          <s-clickable
            padding="base"
            accessibilityLabel={expanded ? "Hide products" : "Show products"}
            onClick={() => setExpanded(!expanded)}
          >
            <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
              <s-icon type="cart" />
              <s-stack gap="none">
                <s-text type="strong">Add products to your order</s-text>
                <s-text color="subdued">See recommended products and add them to your order.</s-text>
              </s-stack>
              <s-icon type={expanded ? "chevron-up" : "chevron-down"} />
            </s-grid>
          </s-clickable>

          {expanded ? (
            <s-box paddingInline="base" paddingBlockEnd="base">
              <s-stack gap="base">
                {added ? <Added added={added} payment={data.payment} onClose={() => setAdded(null)} /> : null}

                {offer && !results && (offer.headline || offer.description) ? (
                  <s-stack gap="none">
                    {offer.headline ? <s-text type="strong">{offer.headline}</s-text> : null}
                    {offer.description ? <s-text color="subdued">{offer.description}</s-text> : null}
                  </s-stack>
                ) : null}

                <s-text-field
                  label="Search for products"
                  icon="search"
                  value={query}
                  onInput={(e) => {
                    setQuery(/** @type {any} */ (e.currentTarget).value);
                    setPage(0);
                  }}
                />

                {searching ? (
                  <s-stack gap="base">
                    <s-skeleton-paragraph />
                  </s-stack>
                ) : list.length === 0 ? (
                  <s-text color="subdued">
                    {results ? "No products match your search." : "No products to add right now."}
                  </s-text>
                ) : (
                  <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                    {visible.map((p) => (
                      <ProductCard
                        key={p.id}
                        product={p}
                        editor={editor}
                        orderId={orderId}
                        number={number}
                        onAdded={setAdded}
                      />
                    ))}
                  </s-grid>
                )}

                {!searching && pages > 1 ? (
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

                {editor ? (
                  <s-text color="subdued">
                    {data.real
                      ? "Preview with your products (only you see this note). Customers see them while their order can still be edited."
                      : "Preview with sample products (only you see this note): the app server couldn't be reached. Customers see the products picked in Amplio → App blocks → Upsell Products (Grid)."}
                  </s-text>
                ) : null}
              </s-stack>
            </s-box>
          ) : null}
        </s-box>
      </s-stack>
    </s-section>
  );
}

function ProductCard({ product: p, editor, orderId, number, onAdded }) {
  const [variantId, setVariantId] = useState(p.variants[0].id);
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const variant = p.variants.find((v) => v.id === variantId) ?? p.variants[0];
  const pct = Number(p.discountPercent) || 0;
  const final = Math.round(variant.price * (1 - pct / 100) * 100) / 100;

  async function add() {
    setError("");
    if (editor) {
      onAdded({ title: p.title, amountDue: final * qty, currency: p.currency, paymentUrl: null });
      return;
    }
    setBusy(true);
    try {
      const res = await api("/api/thank-you-edit", {
        method: "POST",
        body: JSON.stringify({ orderId, number, variantId: variant.id, quantity: qty, offerId: p.offerId }),
      });
      setQty(1);
      onAdded(res);
    } catch (e) {
      reportError("add-to-order", e);
      setError(String(e?.message || "Couldn't add the product. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <s-box border="base" borderRadius="base" padding="small">
      <s-stack gap="small">
        {pct > 0 ? (
          <s-stack direction="inline">
            <s-badge tone="critical">-{Math.round(pct)}%</s-badge>
          </s-stack>
        ) : null}
        {p.image ? (
          <s-image src={p.image} alt={p.title} aspectRatio="1" objectFit="contain" />
        ) : (
          <s-product-thumbnail alt={p.title} size="base" />
        )}
        <s-text type="strong">{p.title}</s-text>
        {pct > 0 ? (
          <s-stack direction="inline" gap="small-200">
            <s-text type="redundant" color="subdued">
              {money(variant.price, p.currency)}
            </s-text>
            <s-text type="strong" tone="critical">
              {money(final, p.currency)}
            </s-text>
          </s-stack>
        ) : (
          <s-text>{money(variant.price, p.currency)}</s-text>
        )}

        {p.variants.length > 1 ? (
          <s-select
            label="Option"
            value={variantId}
            onChange={(e) => setVariantId(/** @type {any} */ (e.currentTarget).value)}
          >
            {p.variants.map((v) => (
              <s-option key={v.id} value={v.id}>
                {v.title}
              </s-option>
            ))}
          </s-select>
        ) : null}

        <s-box border="base" borderRadius="base" padding="small-200">
          <s-grid gridTemplateColumns="1fr auto auto" gap="small-200" alignItems="center">
            <s-stack gap="none">
              <s-text color="subdued">Qty</s-text>
              <s-text>{qty}</s-text>
            </s-stack>
            <s-button
              variant="secondary"
              accessibilityLabel={`Decrease ${p.title}`}
              disabled={qty <= 1}
              onClick={() => setQty(Math.max(1, qty - 1))}
            >
              −
            </s-button>
            <s-button
              variant="secondary"
              accessibilityLabel={`Increase ${p.title}`}
              disabled={qty >= 10}
              onClick={() => setQty(Math.min(10, qty + 1))}
            >
              +
            </s-button>
          </s-grid>
        </s-box>

        {error ? <s-text tone="critical">{error}</s-text> : null}
        <s-button variant="primary" inlineSize="fill" loading={busy} onClick={add}>
          {p.buttonText || "Add to my order"}
        </s-button>
      </s-stack>
    </s-box>
  );
}

function Added({ added, payment, onClose }) {
  const due = Number(added.amountDue) || 0;
  return (
    <s-banner tone="success" heading={`${added.title} was added to your order`} dismissible onDismiss={onClose}>
      <s-stack gap="small">
        {due > 0 ? (
          <s-text>
            Amount due: <s-text type="strong">{money(due, added.currency)}</s-text>. We&apos;ve also emailed you the
            updated order.
          </s-text>
        ) : (
          <s-text>We&apos;ve emailed you the updated order.</s-text>
        )}
        {due > 0 && added.paymentUrl ? (
          <s-button variant={payment === "INLINE" ? "secondary" : "primary"} href={added.paymentUrl} target="_blank">
            Pay {money(due, added.currency)} now
          </s-button>
        ) : null}
      </s-stack>
    </s-banner>
  );
}

/** "27:16" or "1:05:09". */
function countdown(ms) {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function money(amount, currency) {
  try {
    return shopify.i18n.formatCurrency(Number(amount), { currency: currency || undefined });
  } catch {
    return `${Number(amount).toFixed(2)} ${currency ?? ""}`.trim();
  }
}

/** What Customize shows: a 30-minute window and sample products. */
function sampleData() {
  let currency = "USD";
  try {
    currency = shopify.cost?.totalAmount?.value?.currencyCode || currency;
  } catch {
    /* keep USD */
  }
  const product = (n, title, price, options) => ({
    id: `sample-${n}`,
    title,
    image: null,
    currency,
    variants: (options ?? [""]).map((o, i) => ({ id: `sample-${n}-${i}`, title: o, price })),
  });
  return {
    status: "open",
    deadline: new Date(Date.now() + 30 * 60_000).toISOString(),
    payment: "REDIRECT",
    products: [
      product(1, "Sample socks", 40, ["36-40", "41-45"]),
      product(2, "Sample T-shirt", 600, ["S", "M", "L"]),
      product(3, "Sample cap", 250),
    ],
  };
}
