/**
 * Amplio order status tools (customer accounts).
 * Lets customers fix their own order while it's still unfulfilled and inside
 * the merchant's editing window: change address, lower quantities / remove
 * items, or cancel. Always shows a "Track order" link.
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { APP_URL } from "./config.js";
import { ErrorBoundary, devLog, reportError } from "./debug.jsx";
import { ContentBlocks } from "./ContentBlocks.jsx";

export default async () => {
  try {
    devLog("mounted");
    render(
      <ErrorBoundary>
        <OrderTools />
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
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

function OrderTools() {
  const orderId = shopify.order.value?.id ?? "";
  const [data, setData] = useState(null);
  const [view, setView] = useState("summary"); // summary | address | items | cancel | contact
  const [notice, setNotice] = useState(null);
  const [failed, setFailed] = useState(false);
  // Where the contact form was opened: EDIT | CANCEL | GENERAL.
  const [contactContext, setContactContext] = useState("GENERAL");
  // A change was just saved: ask how it went (App blocks → Rating After Edits).
  const [edited, setEdited] = useState(false);

  function load() {
    return api(`/api/order-status?orderId=${encodeURIComponent(orderId)}`)
      .then(setData)
      .catch((e) => {
        reportError("load-order", e);
        setFailed(true);
      });
  }

  useEffect(() => {
    if (orderId) load();
  }, [orderId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Customize (customer account editor): there is no real order, so show a
  // preview of the block instead of an empty space.
  if ((failed || !orderId) && isEditor()) return <EditorPreview />;
  // Opened from the email link without signing in: changes need the account.
  if (failed && isPreAuthenticated()) {
    return (
      <s-section heading="Need to change something?">
        <s-text color="subdued">
          Log in to your account to change the address, edit items or cancel
          this order.
        </s-text>
      </s-section>
    );
  }
  if (failed || !orderId) return null;
  if (!data) {
    return (
      <s-section>
        <s-skeleton-paragraph />
      </s-section>
    );
  }

  const { order, edit, trackingUrl } = data;

  async function done(message, rate = true) {
    setNotice(message);
    setView("summary");
    if (rate) setEdited(true);
    await load();
  }

  function contact(context) {
    setContactContext(context);
    setView("contact");
  }

  if (view === "contact") {
    return (
      <ContactForm
        order={order}
        context={contactContext}
        onCancel={() => setView("summary")}
        onDone={(message) => done(message, false)}
      />
    );
  }

  if (view === "address") {
    return (
      <AddressForm
        order={order}
        onCancel={() => setView("summary")}
        onDone={done}
      />
    );
  }
  if (view === "items") {
    return (
      <ItemsForm
        order={order}
        onCancel={() => setView("summary")}
        onDone={done}
      />
    );
  }
  if (view === "cancel") {
    return (
      <CancelForm
        order={order}
        onCancel={() => setView("summary")}
        onDone={done}
        onContact={data.support ? () => contact("CANCEL") : null}
      />
    );
  }

  const canEdit =
    edit.open &&
    (edit.canChangeAddress || edit.canChangeQuantity || edit.canCancel);

  return (
    <s-stack gap="base">
      <s-section heading={canEdit ? "Need to change something?" : "Your order"}>
        <s-stack gap="base">
          {notice ? (
            <s-banner
              tone="success"
              heading={notice}
              dismissible
              onDismiss={() => setNotice(null)}
            />
          ) : null}

          {edited && data.askRating ? <RatingPrompt orderId={order.id} /> : null}

          {canEdit && data.addressCheck ? (
            <AddressCheckBanner
              check={data.addressCheck}
              orderId={order.id}
              onEdit={() => setView("address")}
              onDone={done}
              onConfirmed={load}
            />
          ) : null}

          {canEdit ? (
            <s-text color="subdued">
              You can update this order until{" "}
              <s-text type="strong">{formatDeadline(edit.deadline)}</s-text>.
            </s-text>
          ) : (
            <s-text color="subdued">
              {closedMessage(edit.reason, { ...order, locked: edit.locked })}
            </s-text>
          )}

          {canEdit ? (
            <s-grid
              gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr 1fr, 1fr"
              gap="small"
            >
              {edit.canChangeAddress ? (
                <s-button onClick={() => setView("address")} inlineSize="fill">
                  Change address
                </s-button>
              ) : null}
              {edit.canChangeQuantity ? (
                <s-button onClick={() => setView("items")} inlineSize="fill">
                  Edit items
                </s-button>
              ) : null}
              {edit.canCancel ? (
                <s-button
                  onClick={() => setView("cancel")}
                  tone="critical"
                  inlineSize="fill"
                >
                  Cancel order
                </s-button>
              ) : null}
            </s-grid>
          ) : null}

          {trackingUrl && !order.cancelled ? (
            <s-button
              href={trackingUrl}
              target="_blank"
              variant="primary"
              inlineSize="fill"
            >
              Track order
            </s-button>
          ) : null}

          {data.invoiceUrl ? (
            <s-button href={data.invoiceUrl} target="_blank" inlineSize="fill">
              Download invoice
            </s-button>
          ) : null}

          {data.support ? (
            <s-link onClick={() => contact(canEdit ? "EDIT" : "GENERAL")}>
              Need help? Contact us
            </s-link>
          ) : null}
        </s-stack>
      </s-section>
      {data.offer ? (
        <StrategyOffer offer={data.offer} orderId={order.id} onAdded={load} />
      ) : null}
    </s-stack>
  );
}

/* ------------------------------------------------------ strategy offer */

/** Products from the Strategies with the "Order Status Page" placement. */
function StrategyOffer({ offer, orderId, onAdded }) {
  const [paid, setPaid] = useState(null);
  return (
    <s-section heading={offer.headline || "Add to your order"}>
      <s-stack gap="base">
        {offer.description ? (
          <s-text color="subdued">{offer.description}</s-text>
        ) : null}
        {/* Content blocks from the strategy ("Products and content"); answers
            are saved on the order (its Additional details) by the app. */}
        <ContentBlocks
          blocks={offer.content}
          ctx={{
            saveAnswer: (key, value) =>
              api("/api/order-status", {
                method: "POST",
                body: JSON.stringify({ orderId, type: "answer", key, value }),
              }),
          }}
        />
        {paid ? (
          <s-banner
            tone="success"
            heading="Added to your order"
            dismissible
            onDismiss={() => setPaid(null)}
          >
            {paid.amountDue > 0 && paid.paymentUrl ? (
              <s-stack gap="small">
                <s-text>
                  Please pay the remaining{" "}
                  {formatOfferMoney(paid.amountDue, paid.currency)} to complete
                  it.
                </s-text>
                <s-button
                  href={paid.paymentUrl}
                  target="_blank"
                  variant="primary"
                >
                  Pay now
                </s-button>
              </s-stack>
            ) : null}
          </s-banner>
        ) : null}
        {offer.products.map((p, i) => (
          // `key` is unique per card when a product is split into one offer per option value.
          <s-stack key={p.key ?? p.id} gap="base">
            {i > 0 ? <s-divider /> : null}
            <OfferRow
              product={p}
              offer={offer}
              orderId={orderId}
              onAdded={(r) => {
                setPaid(r);
                onAdded();
              }}
            />
          </s-stack>
        ))}
      </s-stack>
    </s-section>
  );
}

function OfferRow({ product: p, offer, orderId, onAdded }) {
  // "How products show" switches from the strategy (all off = plain rows).
  const display = offer.display ?? {};
  const [variantId, setVariantId] = useState(p.variants[0]?.id ?? "");
  // The strategy's Quantity settings: where the picker starts and what it allows.
  const range = offer.quantity ?? { start: 1, min: 1, max: 10 };
  const canPick = offer.quantity ? range.max > range.min : !!display.quantity;
  const [qty, setQty] = useState(range.start);
  // Mix and Match: the variants the customer ticked.
  const [picked, setPicked] = useState(/** @type {string[]} */ ([]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const variant = p.variants.find((v) => v.id === variantId) ?? p.variants[0];
  if (!variant) return null;
  const pct = p.discountPercent || 0;
  const price = variant.price * (1 - pct / 100);
  const mix = !!p.mixMatch && p.variants.length > 1;
  // Struck-through price: before the strategy discount, or the compare-at price.
  const was = Math.max(
    pct > 0 ? variant.price : 0,
    display.compareAt && variant.compareAtPrice > variant.price
      ? variant.compareAtPrice
      : 0,
  );

  async function add() {
    setBusy(true);
    setError("");
    try {
      const r = await api("/api/order-status", {
        method: "POST",
        body: JSON.stringify(
          mix
            ? {
                orderId,
                type: "add",
                offerId: offer.id,
                items: picked.map((id) => ({ variantId: id, quantity: 1 })),
              }
            : {
                orderId,
                type: "add",
                offerId: offer.id,
                variantId: variant.id,
                quantity: canPick ? qty : range.start,
              },
        ),
      });
      setPicked([]);
      setQty(range.start);
      onAdded(r);
    } catch (e) {
      reportError("add-offer", e);
      setError("We couldn't add this item. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <s-grid gridTemplateColumns="auto 1fr" gap="base" alignItems="center">
      {p.image ? (
        <s-product-thumbnail src={p.image} alt={p.title} />
      ) : (
        <s-box />
      )}
      <s-stack gap="small">
        <s-text type="strong">{p.title}</s-text>
        {display.description && p.description ? (
          <s-text color="subdued">{p.description}</s-text>
        ) : null}
        <s-stack direction="inline" gap="small-200">
          <s-text>{formatOfferMoney(price, p.currency)}</s-text>
          {was > price ? (
            <s-text color="subdued">
              <s-text type="redundant">
                {formatOfferMoney(was, p.currency)}
              </s-text>
            </s-text>
          ) : null}
          {pct > 0 ? (
            <s-badge tone="critical">-{Math.round(pct)}%</s-badge>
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
                  setPicked((cur) =>
                    on
                      ? [...new Set([...cur, v.id])]
                      : cur.filter((x) => x !== v.id),
                  );
                }}
              />
            ))}
          </s-stack>
        ) : p.variants.length > 1 ? (
          <s-select
            label="Option"
            value={variantId}
            onChange={(e) =>
              setVariantId(/** @type {any} */ (e.currentTarget).value)
            }
          >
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
              const n = Math.round(
                Number(/** @type {any} */ (e.currentTarget).value),
              );
              setQty(Number.isFinite(n) ? Math.min(range.max, Math.max(range.min, n)) : range.start);
            }}
          />
        ) : null}
        {error ? <s-text tone="critical">{error}</s-text> : null}
        <s-button
          variant="secondary"
          loading={busy}
          disabled={mix && !picked.length}
          onClick={add}
        >
          {offer.buttonText || "Add to my order"}
        </s-button>
      </s-stack>
    </s-grid>
  );
}

function formatOfferMoney(amount, currency) {
  try {
    return shopify.i18n.formatCurrency(Number(amount), {
      currency: currency || undefined,
    });
  } catch {
    return `${Number(amount).toFixed(2)} ${currency ?? ""}`.trim();
  }
}

/* ------------------------------------------------------ editor preview */

function isPreAuthenticated() {
  try {
    return shopify.authenticationState?.value === "pre_authenticated";
  } catch {
    return false;
  }
}

function isEditor() {
  try {
    return !!shopify.extension?.editor;
  } catch {
    return false;
  }
}

/** What customers see on an open order, shown only in the editor. */
function EditorPreview() {
  const [deadline] = useState(() =>
    new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
  );
  return (
    <s-section heading="Need to change something?">
      <s-stack gap="base">
        <s-text color="subdued">
          You can update this order until{" "}
          <s-text type="strong">{formatDeadline(deadline)}</s-text>.
        </s-text>
        <s-grid
          gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr 1fr, 1fr"
          gap="small"
        >
          <s-button inlineSize="fill">Change address</s-button>
          <s-button inlineSize="fill">Edit items</s-button>
          <s-button tone="critical" inlineSize="fill">
            Cancel order
          </s-button>
        </s-grid>
        <s-button variant="primary" inlineSize="fill">
          Track order
        </s-button>
        <s-text color="subdued">
          Preview. Customers see the options you turned on in Amplio, for as
          long as their order can be edited.
        </s-text>
      </s-stack>
    </s-section>
  );
}

/* ----------------------------------------------------------- address */

function AddressForm({ order, onCancel, onDone }) {
  const a = order.shippingAddress || {};
  const [address, setAddress] = useState({
    firstName: a.firstName || "",
    lastName: a.lastName || "",
    address1: a.address1 || "",
    address2: a.address2 || "",
    city: a.city || "",
    province: a.province || "",
    zip: a.zip || "",
    country: a.country || "",
    phone: a.phone || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const field = (key) => ({
    value: address[key],
    onInput: (e) =>
      setAddress((prev) => ({ ...prev, [key]: e.currentTarget.value })),
  });

  async function save() {
    setSaving(true);
    setError("");
    try {
      await api("/api/order-status", {
        method: "POST",
        body: JSON.stringify({ orderId: order.id, type: "address", address }),
      });
      await onDone("Shipping address updated");
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <s-section heading="Change shipping address">
      <s-stack gap="base">
        <s-grid
          gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr"
          gap="base"
        >
          <s-text-field label="First name" {...field("firstName")} />
          <s-text-field label="Last name" {...field("lastName")} />
        </s-grid>
        <s-text-field label="Address" required {...field("address1")} />
        <s-text-field
          label="Apartment, suite, etc. (optional)"
          {...field("address2")}
        />
        <s-grid
          gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr"
          gap="base"
        >
          <s-text-field label="City" required {...field("city")} />
          <s-text-field label="PIN / ZIP code" required {...field("zip")} />
        </s-grid>
        <s-text-field label="Phone" {...field("phone")} />
        <s-text color="subdued">
          {[address.province, address.country].filter(Boolean).join(", ") ||
            "—"}{" "}
          (state and country can&apos;t be changed)
        </s-text>
        {error ? <s-banner tone="critical" heading={error} /> : null}
        <Actions
          saving={saving}
          onCancel={onCancel}
          onSave={save}
          label="Save address"
        />
      </s-stack>
    </s-section>
  );
}

/* ------------------------------------------------------------- items */

function ItemsForm({ order, onCancel, onDone }) {
  const [quantities, setQuantities] = useState(
    Object.fromEntries(order.lineItems.map((l) => [l.id, l.quantity])),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const changes = order.lineItems
    .filter((l) => quantities[l.id] !== l.quantity)
    .map((l) => ({ lineItemId: l.id, quantity: quantities[l.id] }));

  const setQty = (id, qty) => setQuantities((prev) => ({ ...prev, [id]: qty }));

  async function save() {
    setSaving(true);
    setError("");
    try {
      await api("/api/order-status", {
        method: "POST",
        body: JSON.stringify({ orderId: order.id, type: "quantity", changes }),
      });
      await onDone(
        "Your order was updated. Any refund goes to your original payment method.",
      );
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <s-section heading="Edit items">
      <s-stack gap="base">
        <s-text color="subdued">
          You can lower quantities or remove items.
        </s-text>
        {order.lineItems.map((line, i) => {
          const qty = quantities[line.id];
          return (
            <s-stack key={line.id} gap="base">
              {i > 0 ? <s-divider /> : null}
              <s-stack
                direction="inline"
                gap="base"
                alignItems="center"
                justifyContent="space-between"
              >
                <s-stack direction="inline" gap="base" alignItems="center">
                  {line.image ? (
                    <s-box inlineSize="56px">
                      <s-image
                        src={line.image}
                        alt={line.title}
                        aspectRatio="1"
                        objectFit="cover"
                        borderRadius="base"
                      />
                    </s-box>
                  ) : null}
                  <s-stack gap="none">
                    <s-text type="strong">{line.title}</s-text>
                    {line.variantTitle ? (
                      <s-text color="subdued">{line.variantTitle}</s-text>
                    ) : null}
                    {qty === 0 ? (
                      <s-text tone="critical">Will be removed</s-text>
                    ) : null}
                  </s-stack>
                </s-stack>
                <s-stack direction="inline" gap="small" alignItems="center">
                  <s-button
                    accessibilityLabel={`Decrease ${line.title}`}
                    disabled={qty <= 0}
                    onClick={() => setQty(line.id, Math.max(0, qty - 1))}
                  >
                    −
                  </s-button>
                  <s-text type="strong">{qty}</s-text>
                  <s-button
                    accessibilityLabel={`Increase ${line.title}`}
                    disabled={qty >= line.quantity}
                    onClick={() =>
                      setQty(line.id, Math.min(line.quantity, qty + 1))
                    }
                  >
                    +
                  </s-button>
                </s-stack>
              </s-stack>
            </s-stack>
          );
        })}
        {error ? <s-banner tone="critical" heading={error} /> : null}
        <Actions
          saving={saving}
          disabled={changes.length === 0}
          onCancel={onCancel}
          onSave={save}
          label="Update order"
        />
      </s-stack>
    </s-section>
  );
}

/* ------------------------------------------------------------ cancel */

const REASONS = [
  "Ordered by mistake",
  "Found a better price",
  "Delivery takes too long",
  "Want to change items",
  "Other",
];

function CancelForm({ order, onCancel, onDone, onContact }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // "Keep my order" counts as a kept order (Analytics: Cancellation outcomes by reason).
  function keep() {
    api("/api/order-status", {
      method: "POST",
      body: JSON.stringify({ orderId: order.id, type: "cancel_kept", reason }),
    }).catch(() => {});
    onCancel();
  }

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      await api("/api/order-status", {
        method: "POST",
        body: JSON.stringify({ orderId: order.id, type: "cancel", reason }),
      });
      await onDone(
        "Your order was cancelled. The refund goes to your original payment method.",
      );
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <s-section heading={`Cancel order ${order.name}?`}>
      <s-stack gap="base">
        <s-text>
          The full amount is refunded to your original payment method. This
          can&apos;t be undone.
        </s-text>
        <s-select
          label="Reason (optional)"
          value={reason}
          onChange={(e) =>
            setReason(/** @type {any} */ (e.currentTarget).value)
          }
        >
          <s-option value="">Choose a reason</s-option>
          {REASONS.map((r) => (
            <s-option key={r} value={r}>
              {r}
            </s-option>
          ))}
        </s-select>
        {error ? <s-banner tone="critical" heading={error} /> : null}
        {onContact ? (
          <s-link onClick={onContact}>Questions? Contact us instead</s-link>
        ) : null}
        <s-grid
          gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr"
          gap="small"
        >
          <s-button onClick={keep} disabled={saving} inlineSize="fill">
            Keep my order
          </s-button>
          <s-button
            variant="primary"
            tone="critical"
            loading={saving}
            onClick={confirm}
            inlineSize="fill"
          >
            Yes, cancel order
          </s-button>
        </s-grid>
      </s-stack>
    </s-section>
  );
}

/* ------------------------------------------------- contact us */

/** App blocks → Contact Form: a message to the store, answered by email. */
function ContactForm({ order, context, onCancel, onDone }) {
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState(order.email || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    setSaving(true);
    setError("");
    try {
      await api("/api/order-status", {
        method: "POST",
        body: JSON.stringify({
          orderId: order.id,
          type: "support",
          message,
          email,
          context,
        }),
      });
      await onDone("Thanks! Your message was sent. We'll reply by email.");
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <s-section heading="Contact us">
      <s-stack gap="base">
        <s-text color="subdued">
          Questions about order {order.name}? Send us a message and we&apos;ll
          reply by email.
        </s-text>
        <s-text-area
          label="Message"
          rows={4}
          maxLength={2000}
          value={message}
          onInput={(e) => setMessage(/** @type {any} */ (e.currentTarget).value)}
        />
        <s-email-field
          label="Your email"
          value={email}
          onInput={(e) => setEmail(/** @type {any} */ (e.currentTarget).value)}
        />
        {error ? <s-banner tone="critical" heading={error} /> : null}
        <Actions
          saving={saving}
          disabled={message.trim().length < 2 || !email.trim()}
          onCancel={onCancel}
          onSave={send}
          label="Send message"
        />
      </s-stack>
    </s-section>
  );
}

/* ------------------------------------------------------- rating */

/** App blocks → Rating After Edits: 1–5 stars and an optional comment, once per order. */
function RatingPrompt({ orderId }) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  if (sent) return <s-banner tone="success" heading="Thanks for your feedback!" />;

  async function send() {
    setSaving(true);
    setError("");
    try {
      await api("/api/order-status", {
        method: "POST",
        body: JSON.stringify({ orderId, type: "rating", stars, comment }),
      });
      setSent(true);
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <s-box border="base" borderRadius="base" padding="base">
      <s-stack gap="base">
        <s-text type="strong">How easy was it to change your order?</s-text>
        <s-stack direction="inline" gap="small-200">
          {[1, 2, 3, 4, 5].map((n) => (
            <s-clickable
              key={n}
              accessibilityLabel={`${n} ${n === 1 ? "star" : "stars"}`}
              onClick={() => setStars(n)}
            >
              <s-icon
                type={n <= stars ? "star-filled" : "star"}
                size="large"
                tone={n <= stars ? "warning" : "neutral"}
              />
            </s-clickable>
          ))}
        </s-stack>
        {stars ? (
          <s-stack gap="base">
            <s-text-area
              label="Tell us more (optional)"
              rows={2}
              maxLength={1000}
              value={comment}
              onInput={(e) => setComment(/** @type {any} */ (e.currentTarget).value)}
            />
            {error ? <s-banner tone="critical" heading={error} /> : null}
            <s-stack direction="inline" justifyContent="end">
              <s-button variant="primary" loading={saving} onClick={send}>
                Send
              </s-button>
            </s-stack>
          </s-stack>
        ) : null}
      </s-stack>
    </s-box>
  );
}

/* ------------------------------------------- address validation */

/**
 * Settings → Address Validation: Google couldn't fully confirm the shipping address.
 * SUGGEST offers its corrected version; FIX asks the customer to check it.
 */
function AddressCheckBanner({ check, orderId, onEdit, onDone, onConfirmed }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function choose(choice) {
    setBusy(choice);
    setError("");
    try {
      await api("/api/order-status", {
        method: "POST",
        body: JSON.stringify({ orderId, type: "address_check", choice }),
      });
      if (choice === "use_suggestion") await onDone("Shipping address updated");
      else await onConfirmed();
    } catch (e) {
      setError(e.message);
      setBusy("");
    }
  }

  const suggest = check.kind === "SUGGEST";
  return (
    <s-banner
      tone="warning"
      heading={
        suggest
          ? "Did you mean this address?"
          : "We couldn't confirm your shipping address"
      }
    >
      <s-stack gap="base">
        {suggest ? (
          <s-stack gap="none">
            {check.lines.map((line) => (
              <s-text key={line}>{line}</s-text>
            ))}
          </s-stack>
        ) : (
          <s-text>Please check it, so your order arrives without delay.</s-text>
        )}
        {error ? <s-text tone="critical">{error}</s-text> : null}
        <s-stack direction="inline" gap="small">
          {suggest ? (
            <s-button
              variant="primary"
              loading={busy === "use_suggestion"}
              disabled={!!busy}
              onClick={() => choose("use_suggestion")}
            >
              Use this address
            </s-button>
          ) : (
            <s-button variant="primary" disabled={!!busy} onClick={onEdit}>
              Edit address
            </s-button>
          )}
          <s-button
            loading={busy === "confirm"}
            disabled={!!busy}
            onClick={() => choose("confirm")}
          >
            {suggest ? "Keep mine" : "It's correct"}
          </s-button>
        </s-stack>
      </s-stack>
    </s-banner>
  );
}

/* ----------------------------------------------------------- shared */

function Actions({ saving, disabled = false, onCancel, onSave, label }) {
  return (
    <s-grid
      gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr"
      gap="small"
    >
      <s-button onClick={onCancel} disabled={saving} inlineSize="fill">
        Back
      </s-button>
      <s-button
        variant="primary"
        loading={saving}
        disabled={disabled}
        onClick={onSave}
        inlineSize="fill"
      >
        {label}
      </s-button>
    </s-grid>
  );
}

function formatDeadline(iso) {
  try {
    return shopify.i18n.formatDate(new Date(iso), {
      hour: "numeric",
      minute: "2-digit",
      day: "numeric",
      month: "short",
    });
  } catch {
    return new Date(iso).toLocaleString();
  }
}

function closedMessage(reason, order) {
  if (order.cancelled) return "This order has been cancelled.";
  if (reason === "fulfilled")
    return "Your order is being prepared or has shipped, so it can't be changed anymore.";
  if (reason === "expired")
    return "The time to change this order has passed. Contact us if you need help.";
  if (
    reason === "country" ||
    reason === "channel" ||
    reason === "no_window" ||
    (!reason && order.locked)
  ) {
    return "This order can't be changed online. Contact us if you need help.";
  }
  return "Track your delivery below.";
}
