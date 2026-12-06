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
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

function OrderTools() {
  const orderId = shopify.order.value?.id ?? "";
  const [data, setData] = useState(null);
  const [view, setView] = useState("summary"); // summary | address | items | cancel
  const [notice, setNotice] = useState(null);
  const [failed, setFailed] = useState(false);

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
        <s-text color="subdued">Log in to your account to change the address, edit items or cancel this order.</s-text>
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

  async function done(message) {
    setNotice(message);
    setView("summary");
    await load();
  }

  if (view === "address") {
    return <AddressForm order={order} onCancel={() => setView("summary")} onDone={done} />;
  }
  if (view === "items") {
    return <ItemsForm order={order} onCancel={() => setView("summary")} onDone={done} />;
  }
  if (view === "cancel") {
    return <CancelForm order={order} onCancel={() => setView("summary")} onDone={done} />;
  }

  const canEdit = edit.open && (edit.canChangeAddress || edit.canChangeQuantity || edit.canCancel);

  return (
    <s-section heading={canEdit ? "Need to change something?" : "Your order"}>
      <s-stack gap="base">
        {notice ? (
          <s-banner tone="success" heading={notice} dismissible onDismiss={() => setNotice(null)} />
        ) : null}

        {canEdit ? (
          <s-text color="subdued">
            You can update this order until{" "}
            <s-text type="strong">{formatDeadline(edit.deadline)}</s-text>.
          </s-text>
        ) : (
          <s-text color="subdued">{closedMessage(edit.reason, { ...order, locked: edit.locked })}</s-text>
        )}

        {canEdit ? (
          <s-grid gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr 1fr, 1fr" gap="small">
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
              <s-button onClick={() => setView("cancel")} tone="critical" inlineSize="fill">
                Cancel order
              </s-button>
            ) : null}
          </s-grid>
        ) : null}

        {trackingUrl && !order.cancelled ? (
          <s-button href={trackingUrl} target="_blank" variant="primary" inlineSize="fill">
            Track order
          </s-button>
        ) : null}
      </s-stack>
    </s-section>
  );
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
  const [deadline] = useState(() => new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString());
  return (
    <s-section heading="Need to change something?">
      <s-stack gap="base">
        <s-text color="subdued">
          You can update this order until <s-text type="strong">{formatDeadline(deadline)}</s-text>.
        </s-text>
        <s-grid gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr 1fr, 1fr" gap="small">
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
          Preview. Customers see the options you turned on in Amplio, for as long as their order can be edited.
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
    onInput: (e) => setAddress((prev) => ({ ...prev, [key]: e.currentTarget.value })),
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
        <s-grid gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr" gap="base">
          <s-text-field label="First name" {...field("firstName")} />
          <s-text-field label="Last name" {...field("lastName")} />
        </s-grid>
        <s-text-field label="Address" required {...field("address1")} />
        <s-text-field label="Apartment, suite, etc. (optional)" {...field("address2")} />
        <s-grid gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr" gap="base">
          <s-text-field label="City" required {...field("city")} />
          <s-text-field label="PIN / ZIP code" required {...field("zip")} />
        </s-grid>
        <s-text-field label="Phone" {...field("phone")} />
        <s-text color="subdued">
          {[address.province, address.country].filter(Boolean).join(", ") || "—"} (state and country can&apos;t be changed)
        </s-text>
        {error ? <s-banner tone="critical" heading={error} /> : null}
        <Actions saving={saving} onCancel={onCancel} onSave={save} label="Save address" />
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
      await onDone("Your order was updated. Any refund goes to your original payment method.");
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <s-section heading="Edit items">
      <s-stack gap="base">
        <s-text color="subdued">You can lower quantities or remove items.</s-text>
        {order.lineItems.map((line, i) => {
          const qty = quantities[line.id];
          return (
            <s-stack key={line.id} gap="base">
              {i > 0 ? <s-divider /> : null}
              <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
                <s-stack direction="inline" gap="base" alignItems="center">
                  {line.image ? (
                    <s-box inlineSize="56px">
                      <s-image src={line.image} alt={line.title} aspectRatio="1" objectFit="cover" borderRadius="base" />
                    </s-box>
                  ) : null}
                  <s-stack gap="none">
                    <s-text type="strong">{line.title}</s-text>
                    {line.variantTitle ? <s-text color="subdued">{line.variantTitle}</s-text> : null}
                    {qty === 0 ? <s-text tone="critical">Will be removed</s-text> : null}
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
                    onClick={() => setQty(line.id, Math.min(line.quantity, qty + 1))}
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

function CancelForm({ order, onCancel, onDone }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      await api("/api/order-status", {
        method: "POST",
        body: JSON.stringify({ orderId: order.id, type: "cancel", reason }),
      });
      await onDone("Your order was cancelled. The refund goes to your original payment method.");
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <s-section heading={`Cancel order ${order.name}?`}>
      <s-stack gap="base">
        <s-text>The full amount is refunded to your original payment method. This can&apos;t be undone.</s-text>
        <s-select
          label="Reason (optional)"
          value={reason}
          onChange={(e) => setReason(/** @type {any} */ (e.currentTarget).value)}
        >
          <s-option value="">Choose a reason</s-option>
          {REASONS.map((r) => (
            <s-option key={r} value={r}>
              {r}
            </s-option>
          ))}
        </s-select>
        {error ? <s-banner tone="critical" heading={error} /> : null}
        <s-grid gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr" gap="small">
          <s-button onClick={onCancel} disabled={saving} inlineSize="fill">
            Keep my order
          </s-button>
          <s-button variant="primary" tone="critical" loading={saving} onClick={confirm} inlineSize="fill">
            Yes, cancel order
          </s-button>
        </s-grid>
      </s-stack>
    </s-section>
  );
}

/* ----------------------------------------------------------- shared */

function Actions({ saving, disabled = false, onCancel, onSave, label }) {
  return (
    <s-grid gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr" gap="small">
      <s-button onClick={onCancel} disabled={saving} inlineSize="fill">
        Back
      </s-button>
      <s-button variant="primary" loading={saving} disabled={disabled} onClick={onSave} inlineSize="fill">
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
  if (reason === "fulfilled") return "Your order is being prepared or has shipped, so it can't be changed anymore.";
  if (reason === "expired") return "The time to change this order has passed. Contact us if you need help.";
  if (reason === "country" || reason === "channel" || reason === "no_window" || (!reason && order.locked)) {
    return "This order can't be changed online. Contact us if you need help.";
  }
  return "Track your delivery below.";
}
