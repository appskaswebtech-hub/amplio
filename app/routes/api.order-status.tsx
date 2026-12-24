import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import { clampQuantity } from "../lib/shared";
import { getSettings, markBlockSeen } from "../models/settings.server";
import { normalizeShop } from "../lib/shopify-data.server";
import {
  type Address,
  cancelOrder,
  editEligibility,
  loadOrder,
  logEdit,
  updateAddress,
  updateQuantities,
  addLinesToOrder,
  saveOrderAttribute,
} from "../lib/order-edit.server";
import { answerFor, deviceOf } from "../lib/content-blocks.server";
import { recordAccept, recordView, strategyOffer } from "../lib/strategy-offer.server";
import type { AcceptLine } from "../lib/analytics-metrics";
import { withDebug } from "../lib/debug-log.server";
import { sendKlaviyoEvent } from "../lib/klaviyo.server";
import { notifyMerchant, upsellSlackText } from "../lib/notify.server";
import { recordCancelOutcome, saveRating, saveSupportMessage, shouldAskRating } from "../lib/customer-feedback.server";
import { invoiceUrl } from "../lib/invoice.server";
import {
  checkOrderAddress,
  customerAddressCheck,
  resolveAddressCheck,
  savedSuggestion,
} from "../lib/address-validation.server";

/**
 * Backend for the order status page extension
 * (customer-account.order-status.block.render).
 * Requests carry a customer account session token; the order must belong to
 * the signed-in customer.
 */
async function context(request: Request, orderId: string) {
  const { sessionToken, cors } = await authenticate.public.customerAccount(request);
  const shop = normalizeShop(sessionToken.dest);
  const { admin } = await unauthenticated.admin(shop);
  const settings = await getSettings(shop);
  const order = orderId.startsWith("gid://shopify/Order/") ? await loadOrder(admin, orderId) : null;

  if (!order || !order.customerId || order.customerId !== sessionToken.sub) {
    throw cors(Response.json({ error: "Order not found" }, { status: 404 }));
  }
  return { shop, admin, settings, order, cors };
}

export const loader = withDebug("order-status:loader", async ({ request }: LoaderFunctionArgs) => {
  const orderId = new URL(request.url).searchParams.get("orderId") || "";
  const { shop, admin, settings, order, cors } = await context(request, orderId);
  await markBlockSeen(settings, "orderStatus");
  const eligibility = editEligibility(order, settings);
  // Strategies with the "Order Status Page" placement, while the order can still be edited;
  // whether to ask for a rating; Google's check of the shipping address (Settings → Address Validation).
  const [offer, askRating, addressCheck] = await Promise.all([
    eligibility.open && !eligibility.locked
      ? strategyOffer(shop, order, "ORDER_STATUS", deviceOf(request)).catch((e) => {
          console.error("order status strategy failed", e);
          return null;
        })
      : null,
    shouldAskRating(shop, settings, order.id).catch(() => false),
    checkOrderAddress(shop, settings, order, admin, eligibility.open),
  ]);
  if (offer) await recordView(shop, offer, order.id, order.total, order.customerId?.split("/").pop() ?? null);

  return cors(
    Response.json({
      order: {
        id: order.id,
        name: order.name,
        // Prefills the contact form.
        email: order.email,
        shippingAddress: order.shippingAddress,
        // "Hidden products": free items stay off the customer's editing view.
        lineItems: settings.hideFreeItems ? order.lineItems.filter((l) => !l.free) : order.lineItems,
        cancelled: !!order.cancelledAt,
        fulfillmentStatus: order.fulfillmentStatus,
      },
      edit: eligibility,
      offer: offer
        ? {
            id: offer.strategy.id,
            headline: offer.strategy.headline,
            description: offer.strategy.description,
            buttonText: offer.strategy.buttonText,
            maxQuantity: offer.strategy.maxQuantity,
            content: offer.content,
            display: offer.display,
            quantity: offer.quantity,
            products: offer.products,
          }
        : null,
      trackingUrl: settings.trackingEnabled
        ? `https://${shop}/apps/track?order=${encodeURIComponent(order.name)}&email=${encodeURIComponent(order.email ?? "")}`
        : null,
      // App blocks → Contact Form, Rating After Edits, Invoice Download.
      support: settings.allowSupportMessages,
      askRating,
      invoiceUrl: settings.allowInvoiceDownload && !order.cancelledAt ? invoiceUrl(shop, order.id) : null,
      addressCheck: customerAddressCheck(addressCheck, eligibility.open && eligibility.canChangeAddress),
    }),
  );
});

export const action = withDebug("order-status:action", async ({ request }: ActionFunctionArgs) => {
  const body = (await request.json().catch(() => ({}))) as {
    orderId?: string;
    type?: "address" | "quantity" | "cancel" | "add" | "answer" | "support" | "rating" | "cancel_kept" | "address_check";
    /** answer: the block's Additional details name and the shopper's answer. */
    key?: string;
    value?: string;
    /** support: the contact form; context EDIT | CANCEL | GENERAL. */
    message?: string;
    email?: string;
    context?: string;
    /** rating: 1–5 stars and an optional comment. */
    stars?: number;
    comment?: string;
    /** address_check: use Google's suggestion, or keep the address as entered. */
    choice?: "use_suggestion" | "confirm";
    offerId?: string;
    variantId?: string;
    quantity?: number;
    /** Mix and Match: several variants added in one order edit. */
    items?: Array<{ variantId?: string; quantity?: number }>;
    address?: Address;
    changes?: Array<{ lineItemId: string; quantity: number }>;
    reason?: string;
  };
  const { shop, admin, settings, order, cors } = await context(request, body.orderId || "");
  const eligibility = editEligibility(order, settings);
  const fail = (error: string, status = 400) =>
    cors(Response.json({ ok: false, error }, { status }));
  const ok = () => cors(Response.json({ ok: true }));

  // These also work once the order can't be changed any more (e.g. right after cancelling).
  if (body.type === "support") {
    if (!settings.allowSupportMessages) return fail("The contact form is turned off.", 403);
    const r = await saveSupportMessage(shop, order, settings, body, "ORDER_STATUS");
    return r.ok ? ok() : fail(r.error);
  }
  if (body.type === "rating") {
    if (!settings.askEditRating) return fail("Ratings are turned off.", 403);
    const r = await saveRating(shop, order, body, "ORDER_STATUS");
    return r.ok ? ok() : fail(r.error);
  }
  if (body.type === "cancel_kept") {
    await recordCancelOutcome(shop, order, "KEPT", body.reason);
    return ok();
  }

  if (!eligibility.open) return fail("This order can no longer be changed.", 403);

  if (body.type === "address") {
    if (!eligibility.canChangeAddress) return fail("Address changes are not available.", 403);
    const result = await updateAddress(admin, order, body.address ?? {});
    if (!result.ok) return fail(result.error!);
    await logEdit(shop, order, "ADDRESS", result.details);
    await resolveAddressCheck(shop, admin, order.id, "FIXED");
    return ok();
  }

  if (body.type === "address_check") {
    if (!eligibility.canChangeAddress) return fail("Address changes are not available.", 403);
    if (body.choice === "confirm") {
      await resolveAddressCheck(shop, admin, order.id, "CONFIRMED");
      return ok();
    }
    const s = await savedSuggestion(shop, order.id);
    if (!s) return fail("This suggestion is no longer available.");
    const result = await updateAddress(admin, order, {
      ...order.shippingAddress,
      address1: s.address1,
      address2: s.address2,
      city: s.city,
      zip: s.zip,
    });
    if (!result.ok) return fail(result.error!);
    await logEdit(shop, order, "ADDRESS", result.details);
    await resolveAddressCheck(shop, admin, order.id, "SUGGESTION_USED");
    return ok();
  }

  if (body.type === "quantity") {
    if (!eligibility.canChangeQuantity) return fail("Item changes are not available.", 403);
    // Hidden free items can't be changed either.
    const hidden = new Set(settings.hideFreeItems ? order.lineItems.filter((l) => l.free).map((l) => l.id) : []);
    const changes = (Array.isArray(body.changes) ? body.changes : [])
      .map((c) => ({
        lineItemId: String(c?.lineItemId),
        quantity: Math.max(0, Math.floor(Number(c?.quantity))),
      }))
      .filter((c) => !hidden.has(c.lineItemId));
    const result = await updateQuantities(admin, order, changes);
    if (!result.ok) return fail(result.error!);
    await logEdit(shop, order, "QUANTITY", result.details);
    return cors(Response.json({ ok: true }));
  }

  if (body.type === "cancel") {
    if (!eligibility.canCancel) return fail("Cancelling is not available.", 403);
    const reason = String(body.reason ?? "").trim().slice(0, 200);
    const result = await cancelOrder(admin, order, reason);
    if (!result.ok) return fail(result.error!);
    await logEdit(shop, order, "CANCEL", reason);
    await recordCancelOutcome(shop, order, "CANCELLED", reason);
    return ok();
  }

  if (body.type === "answer") {
    // A content block's answer (Checkbox, Text box, Surveys): only for a block of
    // the strategy offer this order is shown, saved as an Additional details line.
    const offer = eligibility.locked ? null : await strategyOffer(shop, order, "ORDER_STATUS", deviceOf(request));
    if (!offer) return fail("This question is no longer available.");
    const a = answerFor(offer.content, body.key, body.value);
    if (!a.ok) return fail(a.error);
    const result = await saveOrderAttribute(admin, order, a.key, a.value);
    if (!result.ok) return fail(result.error);
    void notifyMerchant(shop, "survey", `Order ${order.name}: the customer answered "${a.key}": ${a.value}`);
    void sendKlaviyoEvent(shop, "SURVEY_ANSWERED", {
      email: order.email,
      properties: { order_name: order.name, order_id: order.id, question: a.key, answer: a.value, page: "order_status" },
      uniqueId: `${order.id}:answer:${a.key}:${a.value}`,
    });
    return cors(Response.json({ ok: true, value: a.value }));
  }

  if (body.type === "add") {
    // Products from the order status strategy, at the strategy's discount:
    // one variant, or several ticked in a Mix and Match offer (one order edit).
    // Mix and Match adds one of each ticked variant; one product follows the strategy's Quantity settings.
    const mix = Array.isArray(body.items) && body.items.length > 0;
    const wanted = (mix && Array.isArray(body.items) ? body.items : [{ variantId: body.variantId, quantity: body.quantity }])
      .slice(0, 10)
      .map((i) => ({
        vid: String(i?.variantId ?? "").split("/").pop() ?? "",
        quantity: Math.min(Math.max(Math.floor(Number(i?.quantity) || 1), 1), 10),
      }));
    if (!wanted.length || wanted.some((i) => !/^\d+$/.test(i.vid))) return fail("Choose a product.");
    const offer = eligibility.locked ? null : await strategyOffer(shop, order, "ORDER_STATUS", deviceOf(request));
    if (!offer || offer.strategy.id !== body.offerId) return fail("This offer is no longer available.");
    const lines = [];
    // The products bought, for Analytics (Top Upsell Products, Top Collections).
    const bought: AcceptLine[] = [];
    let revenue = 0;
    for (const w of wanted) {
      const product = offer.products.find((p) => p.variants.some((v) => v.id === w.vid));
      if (!product) return fail("This offer is no longer available.");
      const quantity = mix ? 1 : clampQuantity(w.quantity, offer.quantity);
      const discount = product.discountPercent
        ? { percent: product.discountPercent, description: offer.strategy.discountCode || offer.strategy.title || "Upsell discount" }
        : undefined;
      lines.push({ variantId: `gid://shopify/ProductVariant/${w.vid}`, quantity, discount });
      const price = product.variants.find((v) => v.id === w.vid)!.shopPrice; // revenue in shop currency
      const lineRevenue = price * quantity * (1 - (discount?.percent ?? 0) / 100);
      revenue += lineRevenue;
      bought.push({ id: product.id, units: quantity, revenue: lineRevenue });
    }
    const result = await addLinesToOrder(admin, order, lines);
    if (!result.ok) return fail(result.error);
    await logEdit(shop, order, "PRODUCT", result.details);
    await recordAccept(shop, offer.strategy.id, order.id, Math.round(revenue * 100) / 100, order.total, bought, order.customerId, "ORDER_STATUS");
    void notifyMerchant(
      shop,
      "upsell",
      upsellSlackText(order.name, result.details ?? "", {
        strategy: offer.strategy.title,
        amountDue: result.amountDue,
        currency: result.currency,
      }),
    );
    void sendKlaviyoEvent(shop, "UPSELL_ACCEPTED", {
      email: order.email,
      value: revenue,
      properties: {
        order_name: order.name,
        order_id: order.id,
        strategy: offer.strategy.title,
        products: result.details,
        page: "order_status",
      },
      uniqueId: `${order.id}:accept:${Date.now()}`,
    });
    return cors(
      Response.json({ ok: true, amountDue: result.amountDue, currency: result.currency, paymentUrl: result.paymentUrl ?? null }),
    );
  }

  return fail("Unknown action.");
});
