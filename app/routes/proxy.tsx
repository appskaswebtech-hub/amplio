import type { LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import { getSettings } from "../models/settings.server";
import { withDebug } from "../lib/debug-log.server";
import db from "../db.server";
import type { PurchaseContext } from "../models/offers.server";
import { recordView, strategyOfferFor } from "../lib/strategy-offer.server";
import { checkoutDiscountCode } from "../lib/checkout-discount.server";

/**
 * Storefront order tracking page, served through the app proxy:
 *   https://<store>/apps/track?order=%231001&email=you@example.com
 * The response is Liquid, so it renders inside the store's own theme
 * (header, footer, fonts) on mobile and desktop.
 */
export const loader = withDebug(
  "proxy:loader",
  async ({ request }: LoaderFunctionArgs) => {
    const { liquid, session } = await authenticate.public.appProxy(request);
    if (!session)
      return liquid(page(errorBlock("This app is not installed."), "#2563eb"));

    const shop = session.shop;
    const settings = await getSettings(shop);
    const color = safeColor(settings.brandColor);
    if (!settings.trackingEnabled) {
      return liquid(
        page(errorBlock("Order tracking is not available right now."), color),
      );
    }

    const url = new URL(request.url);
    const orderInput = (url.searchParams.get("order") || "")
      .trim()
      .slice(0, 40);
    const email = (url.searchParams.get("email") || "")
      .trim()
      .toLowerCase()
      .slice(0, 120);

    const formHtml = searchForm(settings.trackingHeading, orderInput, email);
    if (!orderInput || !email) return liquid(page(formHtml, color));

    const order = await findOrder(shop, orderInput, email);
    // Count the lookup for Analytics → Tracking (no order or customer data stored).
    await db.trackingLookup
      .create({
        data: { shop, found: !!order, status: order?.fulfillmentStatus ?? "" },
      })
      .catch((e) => console.error("tracking lookup log failed", e));
    if (!order) {
      return liquid(
        page(
          formHtml +
            errorBlock(
              "We couldn't find an order with that number and email. Please check both and try again.",
            ),
          color,
        ),
      );
    }

    // Strategies with the "Tracking Page" placement.
    const recommended = order.cancelledAt
      ? ""
      : await recommendationsBlock(shop, order).catch((e) => {
          console.error("tracking recommendations failed", e);
          return "";
        });
    return liquid(
      page(
        orderBlock(order) +
          recommended +
          `<p class="pp-again"><a href="?">Track another order</a></p>`,
        color,
      ),
    );
  },
);

/* ------------------------------------------------------------------ data */

interface TrackedOrder {
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  financialStatus: string | null;
  fulfillmentStatus: string;
  total: string;
  city: string | null;
  /** For picking the "Tracking Page" strategy. */
  ctx: PurchaseContext;
  items: Array<{
    title: string;
    variant: string | null;
    quantity: number;
    image: string | null;
  }>;
  shipments: Array<{
    status: string | null;
    company: string | null;
    number: string | null;
    url: string | null;
    eta: string | null;
    deliveredAt: string | null;
    inTransitAt: string | null;
  }>;
}

async function findOrder(
  shop: string,
  orderInput: string,
  email: string,
): Promise<TrackedOrder | null> {
  const name = orderInput.startsWith("#") ? orderInput : `#${orderInput}`;
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(
    `#graphql
    query TrackOrder($query: String!) {
      orders(first: 5, query: $query) {
        nodes {
          id
          name
          email
          customer { id }
          createdAt
          cancelledAt
          displayFinancialStatus
          displayFulfillmentStatus
          totalPriceSet { presentmentMoney { amount currencyCode } }
          shippingAddress { city countryCodeV2 }
          lineItems(first: 20) {
            nodes {
              title
              variantTitle
              currentQuantity
              product { id }
              image { url(transform: { maxWidth: 120, maxHeight: 120 }) }
            }
          }
          fulfillments(first: 10) {
            displayStatus
            estimatedDeliveryAt
            deliveredAt
            inTransitAt
            trackingInfo(first: 1) { company number url }
          }
        }
      }
    }`,
    { variables: { query: `name:${JSON.stringify(name)}` } },
  );
  const { data } = await res.json();
  type Node = NonNullable<typeof data>["orders"]["nodes"][number];
  const o = (data?.orders?.nodes ?? []).find(
    (n: Node) => n.name === name && (n.email || "").toLowerCase() === email,
  );
  if (!o) return null;

  const money = o.totalPriceSet.presentmentMoney;
  return {
    name: o.name,
    createdAt: o.createdAt,
    cancelledAt: o.cancelledAt ?? null,
    financialStatus: o.displayFinancialStatus ?? null,
    fulfillmentStatus: o.displayFulfillmentStatus,
    total: formatMoney(Number(money.amount), money.currencyCode),
    city: o.shippingAddress?.city ?? null,
    ctx: {
      productIds: o.lineItems.nodes
        .map((l: { product?: { id: string } | null }) => l.product?.id)
        .filter((id: string | undefined): id is string => !!id),
      total: Number(money.amount),
      countryCode: o.shippingAddress?.countryCodeV2 ?? null,
      currencyCode: money.currencyCode,
      referenceId: o.id,
      quantities: o.lineItems.nodes.reduce(
        (q: Record<string, number>, l: { product?: { id: string } | null; currentQuantity: number }) => {
          if (l.product?.id) q[l.product.id] = (q[l.product.id] ?? 0) + l.currentQuantity;
          return q;
        },
        {},
      ),
      customerRef: o.customer?.id
        ? (o.customer.id.split("/").pop() ?? null)
        : null,
      placed: true,
    },
    items: o.lineItems.nodes
      .filter((l: { currentQuantity: number }) => l.currentQuantity > 0)
      .map(
        (l: {
          title: string;
          variantTitle?: string | null;
          currentQuantity: number;
          image?: { url: string } | null;
        }) => ({
          title: l.title,
          variant:
            l.variantTitle && l.variantTitle !== "Default Title"
              ? l.variantTitle
              : null,
          quantity: l.currentQuantity,
          image: l.image?.url ?? null,
        }),
      ),
    shipments: o.fulfillments.map(
      (f: {
        displayStatus?: string | null;
        estimatedDeliveryAt?: string | null;
        deliveredAt?: string | null;
        inTransitAt?: string | null;
        trackingInfo: Array<{
          company?: string | null;
          number?: string | null;
          url?: string | null;
        }>;
      }) => ({
        status: f.displayStatus ?? null,
        company: f.trackingInfo[0]?.company ?? null,
        number: f.trackingInfo[0]?.number ?? null,
        // Carrier links only (no javascript: or other schemes).
        url: /^https?:\/\//i.test(f.trackingInfo[0]?.url ?? "")
          ? (f.trackingInfo[0]?.url ?? null)
          : null,
        eta: f.estimatedDeliveryAt ?? null,
        deliveredAt: f.deliveredAt ?? null,
        inTransitAt: f.inTransitAt ?? null,
      }),
    ),
  };
}

/* ------------------------------------------------------------------ view */

const STEPS = [
  "Order placed",
  "Confirmed",
  "Shipped",
  "Out for delivery",
  "Delivered",
];

function currentStep(order: TrackedOrder) {
  const statuses = order.shipments.map((s) => s.status);
  if (statuses.includes("DELIVERED")) return 4;
  if (statuses.includes("OUT_FOR_DELIVERY")) return 3;
  if (
    order.shipments.length &&
    (statuses.some(
      (s) =>
        s &&
        [
          "IN_TRANSIT",
          "ATTEMPTED_DELIVERY",
          "READY_FOR_PICKUP",
          "PICKED_UP",
        ].includes(s),
    ) ||
      order.fulfillmentStatus === "FULFILLED" ||
      order.fulfillmentStatus === "PARTIALLY_FULFILLED")
  )
    return 2;
  return 1;
}

function orderBlock(o: TrackedOrder) {
  const placed = formatDate(o.createdAt);
  if (o.cancelledAt) {
    return `
    <section class="pp-card">
      <div class="pp-head">
        <div><p class="pp-muted">Order</p><h2>${esc(o.name)}</h2></div>
        <span class="pp-badge pp-badge--red">Cancelled</span>
      </div>
      <p>This order was cancelled on ${esc(formatDate(o.cancelledAt))}. If you were charged, the refund goes back to your original payment method.</p>
    </section>${itemsBlock(o)}`;
  }

  const step = currentStep(o);
  const eta = o.shipments.find((s) => s.eta)?.eta;
  const statusLabel = STEPS[step];

  const timeline = STEPS.map((label, i) => {
    const state = i < step ? "done" : i === step ? "current" : "todo";
    return `<li class="pp-step pp-step--${state}">
      <span class="pp-dot" aria-hidden="true">${i < step ? "✓" : ""}</span>
      <span class="pp-step-label">${label}${i === 0 ? `<small>${esc(placed)}</small>` : ""}</span>
    </li>`;
  }).join("");

  const shipments = o.shipments
    .filter((s) => s.number || s.company)
    .map(
      (s, i) => `
      <div class="pp-ship">
        <div>
          <p class="pp-muted">Shipment ${i + 1}${s.company ? ` · ${esc(s.company)}` : ""}</p>
          <p class="pp-strong">${s.number ? esc(s.number) : "Tracking number coming soon"}</p>
          ${s.deliveredAt ? `<p class="pp-muted">Delivered ${esc(formatDate(s.deliveredAt))}</p>` : ""}
        </div>
        ${s.url ? `<a class="pp-btn pp-btn--ghost" href="${esc(s.url)}" target="_blank" rel="noopener">Track with carrier</a>` : ""}
      </div>`,
    )
    .join("");

  return `
    <section class="pp-card">
      <div class="pp-head">
        <div><p class="pp-muted">Order</p><h2>${esc(o.name)}</h2></div>
        <span class="pp-badge">${esc(statusLabel)}</span>
      </div>
      ${
        eta && step < 4
          ? `<p class="pp-eta">Estimated delivery <strong>${esc(formatDate(eta))}</strong></p>`
          : ""
      }
      <ol class="pp-timeline">${timeline}</ol>
      ${shipments ? `<div class="pp-ships">${shipments}</div>` : ""}
    </section>${itemsBlock(o)}`;
}

/**
 * Products of the "Tracking Page" strategy for this order. "Add to cart" posts to the
 * store's /cart/add and applies the strategy's discount code on the way to the cart.
 * (An attribute after `action` keeps the proxy's liquid() from adding a trailing slash.)
 */
async function recommendationsBlock(shop: string, order: TrackedOrder) {
  const found = await strategyOfferFor(shop, order.ctx, "TRACKING");
  if (!found) return "";
  const { admin } = await unauthenticated.admin(shop);
  const strategy = await db.offer.findUnique({
    where: { id: found.strategy.id },
  });
  const code = strategy
    ? await checkoutDiscountCode(admin, strategy).catch(() => "")
    : "";
  if (order.ctx.referenceId) {
    await recordView(
      shop,
      found,
      order.ctx.referenceId,
      order.ctx.total,
      order.ctx.customerRef ?? null,
    );
  }
  const returnTo = code
    ? `/discount/${encodeURIComponent(code)}?redirect=%2Fcart`
    : "/cart";
  const cards = found.products
    .slice(0, 4)
    .map((p) => {
      const pct = code ? p.discountPercent : 0;
      const v = p.variants[0];
      if (!v) return "";
      const price = formatMoney(v.price * (1 - pct / 100), p.currency);
      const was =
        pct > 0
          ? ` <s class="pp-muted">${esc(formatMoney(v.price, p.currency))}</s>`
          : "";
      const options =
        p.variants.length > 1
          ? `<select name="id" aria-label="Option">${p.variants
              .map(
                (x) => `<option value="${esc(x.id)}">${esc(x.title)}</option>`,
              )
              .join("")}</select>`
          : `<input type="hidden" name="id" value="${esc(v.id)}">`;
      return `
      <form class="pp-rec" method="post" action="/cart/add" accept-charset="UTF-8">
        ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : `<span class="pp-img-ph"></span>`}
        <span class="pp-strong">${esc(p.title)}</span>
        <span>${esc(price)}${was}</span>
        ${options}
        <input type="hidden" name="quantity" value="1">
        <input type="hidden" name="return_to" value="${esc(returnTo)}">
        <button class="pp-btn" type="submit">${esc(found.strategy.buttonText && found.strategy.buttonText !== "Pay now" ? found.strategy.buttonText : "Add to cart")}</button>
      </form>`;
    })
    .join("");
  if (!cards.trim()) return "";
  return `
    <section class="pp-card">
      <h3>${esc(found.strategy.headline || "You may also like")}</h3>
      ${found.strategy.description ? `<p class="pp-muted">${esc(found.strategy.description)}</p>` : ""}
      <div class="pp-recs">${cards}</div>
    </section>`;
}

function itemsBlock(o: TrackedOrder) {
  const rows = o.items
    .map(
      (it) => `
      <li class="pp-item">
        ${it.image ? `<img src="${esc(it.image)}" alt="" width="56" height="56" loading="lazy">` : `<span class="pp-img-ph"></span>`}
        <span class="pp-item-text"><span class="pp-strong">${esc(it.title)}</span>${it.variant ? `<span class="pp-muted">${esc(it.variant)}</span>` : ""}</span>
        <span class="pp-qty">× ${it.quantity}</span>
      </li>`,
    )
    .join("");
  return `
    <section class="pp-card">
      <h3>Items</h3>
      <ul class="pp-items">${rows}</ul>
      <div class="pp-total"><span>Total</span><span class="pp-strong">${esc(o.total)}</span></div>
      ${o.city ? `<p class="pp-muted">Shipping to ${esc(o.city)}</p>` : ""}
    </section>`;
}

function searchForm(heading: string, order: string, email: string) {
  return `
    <section class="pp-card pp-hero">
      <h1>${esc(heading)}</h1>
      <p class="pp-muted">Enter your order number and the email you used at checkout.</p>
      <form method="get" class="pp-form">
        <label>Order number
          <input name="order" value="${esc(order)}" placeholder="#1001" required autocomplete="off" inputmode="text">
        </label>
        <label>Email
          <input name="email" type="email" value="${esc(email)}" placeholder="you@example.com" required autocomplete="email">
        </label>
        <button class="pp-btn" type="submit">Track order</button>
      </form>
    </section>`;
}

function errorBlock(message: string) {
  return `<div class="pp-alert" role="alert">${esc(message)}</div>`;
}

function page(content: string, color: string) {
  return `
{% layout 'theme' %}
<div class="pp-wrap" style="--pp-accent:${color}">
  ${content}
</div>
<style>
  .pp-wrap{--pp-text:#111827;--pp-muted:#6b7280;--pp-line:#e5e7eb;--pp-bg:#fff;max-width:720px;margin:0 auto;padding:24px 16px 48px;color:var(--pp-text);font-size:16px;line-height:1.5;box-sizing:border-box}
  .pp-wrap *{box-sizing:border-box}
  .pp-wrap h1{font-size:clamp(24px,5vw,32px);margin:0 0 4px;line-height:1.2}
  .pp-wrap h2{font-size:22px;margin:0}
  .pp-wrap h3{font-size:17px;margin:0 0 12px}
  .pp-wrap p{margin:0 0 8px}
  .pp-card{background:var(--pp-bg);border:1px solid var(--pp-line);border-radius:14px;padding:20px;margin-bottom:16px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
  .pp-muted{color:var(--pp-muted);font-size:14px}
  .pp-strong{font-weight:600}
  .pp-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px}
  .pp-badge{background:color-mix(in srgb,var(--pp-accent) 12%,#fff);color:var(--pp-accent);border-radius:999px;padding:6px 12px;font-size:14px;font-weight:600;white-space:nowrap}
  .pp-badge--red{background:#fef2f2;color:#b91c1c}
  .pp-eta{background:#f9fafb;border-radius:10px;padding:10px 12px;margin:0 0 16px}
  .pp-form{display:grid;grid-template-columns:1fr 1fr auto;gap:12px;align-items:end;margin-top:16px}
  .pp-form label{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600}
  .pp-form input{font:inherit;font-weight:400;padding:12px 14px;border:1px solid #d1d5db;border-radius:10px;width:100%;min-height:48px;background:#fff;color:var(--pp-text)}
  .pp-form input:focus{outline:2px solid var(--pp-accent);outline-offset:1px;border-color:var(--pp-accent)}
  .pp-btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 20px;border-radius:10px;border:0;background:var(--pp-accent);color:#fff;font:inherit;font-weight:600;text-decoration:none;cursor:pointer;white-space:nowrap}
  .pp-btn--ghost{background:transparent;color:var(--pp-accent);border:1px solid currentColor;min-height:42px}
  .pp-recs{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
  .pp-rec{display:flex;flex-direction:column;gap:6px;margin:0}
  .pp-rec img,.pp-rec .pp-img-ph{width:100%;aspect-ratio:1;object-fit:contain;border-radius:10px;background:#f9fafb}
  .pp-rec select{font:inherit;padding:8px;border:1px solid #d1d5db;border-radius:8px;background:#fff}
  .pp-rec .pp-btn{min-height:42px;margin-top:auto}
  .pp-alert{background:#fef2f2;color:#991b1b;border:1px solid #fecaca;border-radius:10px;padding:12px 14px;margin-bottom:16px}
  .pp-timeline{list-style:none;margin:8px 0 0;padding:0;display:grid;grid-template-columns:repeat(5,1fr);position:relative}
  .pp-step{display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;position:relative;font-size:13px;color:var(--pp-muted)}
  .pp-step:not(:last-child)::after{content:"";position:absolute;top:13px;left:calc(50% + 16px);right:calc(-50% + 16px);height:3px;border-radius:2px;background:var(--pp-line)}
  .pp-step--done:not(:last-child)::after{background:var(--pp-accent)}
  .pp-dot{width:28px;height:28px;border-radius:50%;border:3px solid var(--pp-line);background:#fff;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:#fff;flex:none}
  .pp-step--done .pp-dot{background:var(--pp-accent);border-color:var(--pp-accent)}
  .pp-step--current .pp-dot{border-color:var(--pp-accent);box-shadow:0 0 0 4px color-mix(in srgb,var(--pp-accent) 18%,transparent)}
  .pp-step--done,.pp-step--current{color:var(--pp-text);font-weight:600}
  .pp-step-label small{display:block;font-weight:400;color:var(--pp-muted)}
  .pp-ships{margin-top:20px;display:grid;gap:12px}
  .pp-ship{display:flex;justify-content:space-between;align-items:center;gap:12px;border-top:1px solid var(--pp-line);padding-top:12px}
  .pp-items{list-style:none;margin:0;padding:0}
  .pp-item{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--pp-line)}
  .pp-item img,.pp-img-ph{width:56px;height:56px;border-radius:8px;object-fit:cover;background:#f3f4f6;flex:none}
  .pp-item-text{display:flex;flex-direction:column;flex:1;min-width:0}
  .pp-qty{color:var(--pp-muted);white-space:nowrap}
  .pp-total{display:flex;justify-content:space-between;padding:12px 0 4px;font-size:17px}
  .pp-again{text-align:center}.pp-again a{color:var(--pp-accent);font-weight:600}
  @media (max-width:640px){
    .pp-card{padding:16px;border-radius:12px}
    .pp-form{grid-template-columns:1fr}
    .pp-btn{width:100%}
    .pp-ship{flex-direction:column;align-items:stretch}
    .pp-timeline{grid-template-columns:1fr;gap:0}
    .pp-step{flex-direction:row;text-align:left;padding-bottom:20px;font-size:15px}
    .pp-step:not(:last-child)::after{top:30px;bottom:2px;left:12.5px;right:auto;width:3px;height:auto}
    .pp-step-label small{display:inline;margin-left:6px}
  }
</style>`;
}

/* --------------------------------------------------------------- helpers */

function esc(value: string) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;");
}

function safeColor(c: string) {
  return /^#[0-9a-f]{3,8}$/i.test(c) ? c : "#2563eb";
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}
