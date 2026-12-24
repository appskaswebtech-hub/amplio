import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import { clampQuantity } from "../lib/shared";
import { getSettings, parseJsonArray, type ShopSettings } from "../models/settings.server";
import { normalizeShop } from "../lib/shopify-data.server";
import {
  type Address,
  type CustomerOrder,
  addLinesToOrder,
  cancelOrder,
  editEligibility,
  loadOrder,
  logEdit,
  recentlyViewed,
  saveOrderAttribute,
  updateAddress,
} from "../lib/order-edit.server";
import { answerFor, deviceOf } from "../lib/content-blocks.server";
import { canOfferVariant, searchProducts, suggestedProducts } from "../lib/add-to-order.server";
import { withDebug } from "../lib/debug-log.server";
import { sendKlaviyoEvent } from "../lib/klaviyo.server";
import { notifyMerchant, upsellSlackText } from "../lib/notify.server";
import { bestSellerIds, loadUpsellProducts } from "../lib/thank-you-upsell.server";
import { lineOptions, setQuantities, swapVariant, updateContact } from "../lib/thank-you-edit.server";
import { orderedBlocks } from "../lib/app-blocks";
import { parseExcludedProducts } from "../lib/edit-rules";
import { applyForgottenCode } from "../lib/discount-recovery.server";
import { recordAccept, recordView, strategyOffer, strategyProductIds } from "../lib/strategy-offer.server";
import type { AcceptLine } from "../lib/analytics-metrics";
import { recordCancelOutcome, saveRating, saveSupportMessage, shouldAskRating } from "../lib/customer-feedback.server";
import {
  checkOrderAddress,
  customerAddressCheck,
  resolveAddressCheck,
  savedSuggestion,
} from "../lib/address-validation.server";

/**
 * Backend for "Add products to your order" on the thank-you page
 * (purchase.thank-you.block.render).
 * GET  ?orderId=&number=   → { status, deadline, payment, products }
 * GET  ?q=                 → { products } (search)
 * GET  ?preview=1          → { products } (checkout editor: the merchant's picks, no order)
 * POST { orderId, number, variantId, quantity } → adds the item to the order
 * POST { orderId, number, type: "answer", key, value } → saves a content block's answer on the order
 *
 * The checkout session token doesn't name the order, so the request must also
 * carry the order's confirmation number, which only the buyer sees.
 */
async function verifiedOrder(shop: string, orderIdentity: string, number: string) {
  const numeric = orderIdentity.split("/").pop() ?? "";
  if (!/^\d+$/.test(numeric) || !number) return { status: "not_found" as const };
  const { admin } = await unauthenticated.admin(shop);
  const order = await loadOrder(admin, `gid://shopify/Order/${numeric}`);
  // Shopify creates the order a few seconds after the thank-you page opens.
  if (!order) return { status: "pending" as const };
  if (!order.confirmationNumber || order.confirmationNumber.toUpperCase() !== number.toUpperCase()) {
    return { status: "not_found" as const };
  }
  return { status: "ok" as const, order, admin };
}

export const loader = withDebug("ty-edit:loader", async ({ request }: LoaderFunctionArgs) => {
  const { sessionToken, cors } = await authenticate.public.checkout(request);
  const shop = normalizeShop(sessionToken.dest);
  const url = new URL(request.url);
  const settings = await getSettings(shop);

  const q = url.searchParams.get("q");
  if (q !== null) {
    const country = (url.searchParams.get("country") || "").toUpperCase();
    const products = await searchProducts(shop, settings, q, /^[A-Z]{2}$/.test(country) ? country : null).catch((e) => {
      console.error("add-to-order search failed", e);
      return [];
    });
    return cors(Response.json({ products }));
  }

  // Checkout editor preview: the sections that are on, with real products.
  if (url.searchParams.get("preview")) {
    const sections = openSections(settings, previewEligibility(settings));
    const none = { lineItems: [] } as unknown as CustomerOrder;
    const [products, listProducts, strategyIds] = await Promise.all([
      suggestedProducts(shop, settings).catch(() => []),
      sections.includes("upsell-list") ? moreProducts(shop, settings, none).catch(() => []) : [],
      strategyProductIds(shop, "THANK_YOU").catch(() => new Set<string>()),
    ]);
    // Same rule as for customers: strategy products only through their strategy.
    const list = new Set(parseJsonArray(settings.recommendProductIds));
    return cors(
      Response.json({
        sections,
        products: products.filter((p) => !strategyIds.has(p.id)),
        listProducts: listProducts.filter((p) => !strategyIds.has(p.id) || list.has(p.id)),
      }),
    );
  }

  const found = await verifiedOrder(shop, url.searchParams.get("orderId") || "", url.searchParams.get("number") || "");
  if (found.status !== "ok") return cors(Response.json({ status: found.status }));

  const eligibility = editEligibility(found.order, settings);
  if (!eligibility.open) return cors(Response.json({ status: "closed" }));
  const sections = openSections(settings, eligibility);
  if (!sections.length) return cors(Response.json({ status: "closed" }));
  const order = found.order;
  const lines = settings.hideFreeItems ? order.lineItems.filter((l) => !l.free) : order.lineItems;

  const [products, offer, options, listProducts, strategyIds, askRating, addressCheck] = await Promise.all([
    sections.includes("upsell-grid")
      ? suggestedProducts(shop, settings, recentlyViewed(order), order.countryCode).catch((e) => {
          console.error("add-to-order products failed", e);
          return [];
        })
      : [],
    sections.includes("upsell-grid") || sections.includes("upsell-list")
      ? strategyOffer(shop, order, "THANK_YOU", deviceOf(request)).catch((e) => {
          console.error("thank-you strategy failed", e);
          return null;
        })
      : null,
    sections.includes("options") ? lineOptions(found.admin, order).catch(() => ({})) : {},
    sections.includes("upsell-list") ? moreProducts(shop, settings, order).catch(() => []) : [],
    strategyProductIds(shop, "THANK_YOU").catch(() => new Set<string>()),
    // Rating After Edits; Google's check of the shipping address (Settings → Address Validation).
    shouldAskRating(shop, settings, order.id).catch(() => false),
    checkOrderAddress(shop, settings, order, found.admin, eligibility.open),
  ]);
  if (offer) await recordView(shop, offer, found.order.id, found.order.total, found.order.customerId?.split("/").pop() ?? null);
  const offerIds = new Set(offer?.products.map((p) => p.id) ?? []);
  // Strategy products show only when their strategy applies (handled by `offer`),
  // unless the merchant picked them for the More products list themselves.
  const listPicks = new Set(parseJsonArray(settings.recommendProductIds));
  const allowed = (id: string, picks: Set<string>) => !offerIds.has(id) && (!strategyIds.has(id) || picks.has(id));
  return cors(
    Response.json({
      status: "open",
      deadline: eligibility.deadline,
      payment: settings.postEditPayment,
      offer: offer
        ? {
            id: offer.strategy.id,
            headline: offer.strategy.headline,
            description: offer.strategy.description,
            buttonText: offer.strategy.buttonText,
            content: offer.content,
            display: offer.display,
            quantity: offer.quantity,
            products: offer.products,
          }
        : null,
      // The strategy's products are shown first; don't repeat them below.
      products: products.filter((p) => allowed(p.id, new Set())),
      // App blocks that are on, in the App blocks order.
      sections,
      order: {
        email: order.email,
        phone: order.phone,
        name: order.name,
        // Shown to the customer: their currency.
        currency: order.presentmentCurrency,
        shippingAddress: order.shippingAddress,
        lineItems: lines.map((l) => ({
          id: l.id,
          productId: l.productId,
          variantId: l.variantId,
          title: l.title,
          variantTitle: l.variantTitle,
          quantity: l.quantity,
          price: l.localPrice,
          image: l.image,
          free: l.free,
        })),
      },
      options,
      listProducts: listProducts.filter((p) => allowed(p.id, listPicks)),
      askRating,
      addressCheck: customerAddressCheck(addressCheck, eligibility.canChangeAddress && sections.includes("address")),
    }),
  );
});

/** In the editor there is no order: every switched-on section is shown. */
const previewEligibility = (settings: ShopSettings) =>
  ({
    open: true,
    reason: "",
    deadline: "",
    locked: false,
    canChangeAddress: settings.allowAddressChange,
    canChangeQuantity: settings.allowQuantityChange,
    canCancel: settings.allowCancel,
  }) as ReturnType<typeof editEligibility>;

/** Thank-you sections: App blocks that are on and allowed for this order. */
const THANK_YOU_SECTIONS = [
  "upsell-grid",
  "contact",
  "address",
  "quantities",
  "upsell-list",
  "options",
  "discount",
  "cancel",
  "contact-us",
];

function openSections(settings: ShopSettings, edit: ReturnType<typeof editEligibility>) {
  const allowed: Record<string, boolean> = {
    "upsell-grid": settings.tyUpsellEnabled,
    contact: settings.allowContactChange && !edit.locked,
    address: edit.canChangeAddress,
    quantities: edit.canChangeQuantity,
    "upsell-list": settings.recommendEnabled,
    options: settings.allowVariantSwap && !edit.locked,
    discount: settings.allowDiscountCode,
    cancel: edit.canCancel,
    // The contact form ("Contact us").
    "contact-us": settings.allowSupportMessages,
  };
  return orderedBlocks(parseJsonArray(settings.blockOrder))
    .map((b) => b.key as string)
    .filter((k) => THANK_YOU_SECTIONS.includes(k) && allowed[k]);
}

/**
 * "More products" list: the products picked for Upsell Products (List),
 * else best sellers; never excluded products or ones already in the order.
 */
async function moreProducts(shop: string, settings: ShopSettings, order: CustomerOrder) {
  const excluded = new Set(parseExcludedProducts(settings.productExclusions).map((p) => p.id));
  const inOrder = new Set(order.lineItems.map((l) => l.productId));
  const picked = parseJsonArray(settings.recommendProductIds);
  const ids = picked.length ? picked : await bestSellerIds(shop, 12).catch(() => [] as string[]);
  return loadUpsellProducts(
    shop,
    ids.filter((id) => !excluded.has(id) && !inOrder.has(id)),
    order.countryCode,
  );
}

export const action = withDebug("ty-edit:action", async ({ request }: ActionFunctionArgs) => {
  const { sessionToken, cors } = await authenticate.public.checkout(request);
  const shop = normalizeShop(sessionToken.dest);
  const body = (await request.json().catch(() => ({}))) as {
    orderId?: string;
    number?: string;
    variantId?: string;
    quantity?: number;
    offerId?: string;
    /** Mix and Match (strategy offers only): several variants added in one order edit. */
    items?: Array<{ variantId?: string; quantity?: number }>;
    type?:
      | "add"
      | "contact"
      | "address"
      | "quantity"
      | "options"
      | "discount"
      | "cancel"
      | "answer"
      | "support"
      | "rating"
      | "cancel_kept"
      | "address_check";
    /** answer: the block's Additional details name and the shopper's answer. */
    key?: string;
    value?: string;
    /** support: the contact form; context EDIT | CANCEL | GENERAL. */
    message?: string;
    context?: string;
    /** rating: 1–5 stars and an optional comment. */
    stars?: number;
    comment?: string;
    /** address_check: use Google's suggestion, or keep the address as entered. */
    choice?: "use_suggestion" | "confirm";
    code?: string;
    email?: string;
    phone?: string;
    address?: Address;
    changes?: Array<{ lineItemId: string; quantity: number }>;
    lineItemId?: string;
    reason?: string;
  };
  const fail = (error: string, status = 400) => cors(Response.json({ ok: false, error }, { status }));

  const settings = await getSettings(shop);
  const found = await verifiedOrder(shop, String(body.orderId ?? ""), String(body.number ?? ""));
  if (found.status === "pending") return fail("Your order is still being created. Please try again in a moment.", 409);
  if (found.status !== "ok") return fail("Order not found.", 404);
  const ok = () => cors(Response.json({ ok: true }));

  // These also work once the order can't be changed any more (e.g. right after cancelling).
  if (body.type === "support") {
    if (!settings.allowSupportMessages) return fail("The contact form is turned off.", 403);
    const r = await saveSupportMessage(shop, found.order, settings, body, "THANK_YOU");
    return r.ok ? ok() : fail(r.error);
  }
  if (body.type === "rating") {
    if (!settings.askEditRating) return fail("Ratings are turned off.", 403);
    const r = await saveRating(shop, found.order, body, "THANK_YOU");
    return r.ok ? ok() : fail(r.error);
  }
  if (body.type === "cancel_kept") {
    await recordCancelOutcome(shop, found.order, "KEPT", body.reason);
    return ok();
  }

  const eligibility = editEligibility(found.order, settings);
  if (!eligibility.open) return fail("This order can no longer be changed.", 403);
  const sections = openSections(settings, eligibility);
  const type = body.type ?? "add";
  const needs = (section: string) => (sections.includes(section) ? null : fail("This change isn't available for your order.", 403));
  const payResult = (r: { amountDue?: number; currency?: string | null; paymentUrl?: string | null; title?: string }) =>
    cors(
      Response.json({
        ok: true,
        title: r.title,
        amountDue: r.amountDue ?? 0,
        currency: r.currency ?? null,
        paymentUrl: r.paymentUrl ?? null,
      }),
    );

  if (type === "contact") {
    const blocked = needs("contact");
    if (blocked) return blocked;
    const r = await updateContact(found.admin, found.order, { email: body.email, phone: body.phone });
    if (!r.ok) return fail(r.error);
    await logEdit(shop, found.order, "CONTACT", r.details);
    return cors(Response.json({ ok: true }));
  }
  if (type === "address") {
    const blocked = needs("address");
    if (blocked) return blocked;
    const r = await updateAddress(found.admin, found.order, body.address ?? {});
    if (!r.ok) return fail(r.error ?? "Could not update the address.");
    await logEdit(shop, found.order, "ADDRESS", r.details);
    await resolveAddressCheck(shop, found.admin, found.order.id, "FIXED");
    return ok();
  }
  if (type === "address_check") {
    const blocked = needs("address");
    if (blocked) return blocked;
    if (body.choice === "confirm") {
      await resolveAddressCheck(shop, found.admin, found.order.id, "CONFIRMED");
      return ok();
    }
    const s = await savedSuggestion(shop, found.order.id);
    if (!s) return fail("This suggestion is no longer available.");
    const r = await updateAddress(found.admin, found.order, {
      ...found.order.shippingAddress,
      address1: s.address1,
      address2: s.address2,
      city: s.city,
      zip: s.zip,
    });
    if (!r.ok) return fail(r.error ?? "Could not update the address.");
    await logEdit(shop, found.order, "ADDRESS", r.details);
    await resolveAddressCheck(shop, found.admin, found.order.id, "SUGGESTION_USED");
    return ok();
  }
  if (type === "quantity") {
    const blocked = needs("quantities");
    if (blocked) return blocked;
    const hidden = new Set(settings.hideFreeItems ? found.order.lineItems.filter((l) => l.free).map((l) => l.id) : []);
    const changes = (Array.isArray(body.changes) ? body.changes : [])
      .map((c) => ({ lineItemId: String(c?.lineItemId), quantity: Math.max(0, Math.floor(Number(c?.quantity))) }))
      .filter((c) => !hidden.has(c.lineItemId) && Number.isFinite(c.quantity));
    const r = await setQuantities(found.admin, found.order, changes);
    if (!r.ok) return fail(r.error);
    await logEdit(shop, found.order, "QUANTITY", r.details);
    return payResult({ ...r, title: "Your quantities" });
  }
  if (type === "options") {
    const blocked = needs("options");
    if (blocked) return blocked;
    const numericV =
      String(body.variantId ?? "")
        .split("/")
        .pop() ?? "";
    if (!/^\d+$/.test(numericV)) return fail("Choose an option.");
    const r = await swapVariant(found.admin, found.order, String(body.lineItemId ?? ""), `gid://shopify/ProductVariant/${numericV}`);
    if (!r.ok) return fail(r.error);
    await logEdit(shop, found.order, "VARIANT", r.details);
    return payResult(r);
  }
  if (type === "discount") {
    const blocked = needs("discount");
    if (blocked) return blocked;
    const r = await applyForgottenCode(found.admin, shop, found.order, settings, String(body.code ?? ""));
    if (!r.ok) return fail(r.error);
    await logEdit(shop, found.order, "DISCOUNT", r.details);
    return cors(Response.json({ ok: true, amount: r.amount, currency: r.currency, method: r.method }));
  }
  if (type === "cancel") {
    const blocked = needs("cancel");
    if (blocked) return blocked;
    const reason = String(body.reason ?? "")
      .trim()
      .slice(0, 200);
    const r = await cancelOrder(found.admin, found.order, reason);
    if (!r.ok) return fail(r.error ?? "Could not cancel the order.");
    await logEdit(shop, found.order, "CANCEL", reason);
    await recordCancelOutcome(shop, found.order, "CANCELLED", reason);
    return ok();
  }

  if (type === "answer") {
    // A content block's answer (Checkbox, Text box, Surveys): only for a block of
    // the strategy offer this order is shown, saved as an Additional details line.
    if (!sections.includes("upsell-grid") && !sections.includes("upsell-list")) {
      return fail("This question isn't available for your order.", 403);
    }
    const offer = await strategyOffer(shop, found.order, "THANK_YOU", deviceOf(request));
    if (!offer) return fail("This question is no longer available.");
    const a = answerFor(offer.content, body.key, body.value);
    if (!a.ok) return fail(a.error);
    const r = await saveOrderAttribute(found.admin, found.order, a.key, a.value);
    if (!r.ok) return fail(r.error);
    void notifyMerchant(shop, "survey", `Order ${found.order.name}: the customer answered "${a.key}": ${a.value}`);
    void sendKlaviyoEvent(shop, "SURVEY_ANSWERED", {
      email: found.order.email,
      properties: {
        order_name: found.order.name,
        order_id: found.order.id,
        question: a.key,
        answer: a.value,
        page: "thank_you",
      },
      uniqueId: `${found.order.id}:answer:${a.key}:${a.value}`,
    });
    return cors(Response.json({ ok: true, value: a.value }));
  }

  // Adding a product: from the grid, the list or a strategy.
  if (!sections.includes("upsell-grid") && !sections.includes("upsell-list")) {
    return fail("Adding products isn't available for your order.", 403);
  }

  // One variant, or (strategy offers only) several ticked in a Mix and Match offer.
  // Mix and Match adds one of each ticked variant; one product follows the strategy's Quantity settings.
  const mix = !!body.offerId && Array.isArray(body.items) && body.items.length > 0;
  const wanted = (mix && Array.isArray(body.items)
    ? body.items
    : [{ variantId: body.variantId, quantity: body.quantity }]
  )
    .slice(0, 10)
    .map((i) => ({
      vid: String(i?.variantId ?? "").split("/").pop() ?? "",
      quantity: Math.min(Math.max(Math.floor(Number(i?.quantity) || 1), 1), 10),
    }));
  if (!wanted.length || wanted.some((i) => !/^\d+$/.test(i.vid))) return fail("Choose a product.");

  const lines: Array<{ variantId: string; quantity: number; discount?: { percent: number; description: string } }> = [];
  // `bought`: the products, for Analytics (Top Upsell Products, Top Collections).
  let fromOffer: { id: string; title: string; revenue: number; bought: AcceptLine[] } | null = null;
  if (body.offerId) {
    // From the strategy: check it still applies to this order and offers these variants.
    const offer = await strategyOffer(shop, found.order, "THANK_YOU", deviceOf(request));
    if (!offer || offer.strategy.id !== body.offerId) return fail("This offer is no longer available.");
    fromOffer = { id: offer.strategy.id, title: offer.strategy.title, revenue: 0, bought: [] };
    for (const w of wanted) {
      const product = offer.products.find((p) => p.variants.some((v) => v.id === w.vid));
      if (!product) return fail("This offer is no longer available.");
      const quantity = mix ? 1 : clampQuantity(w.quantity, offer.quantity);
      const discount = product.discountPercent
        ? { percent: product.discountPercent, description: offer.strategy.discountCode || offer.strategy.title || "Upsell discount" }
        : undefined;
      lines.push({ variantId: `gid://shopify/ProductVariant/${w.vid}`, quantity, discount });
      const price = product.variants.find((v) => v.id === w.vid)!.shopPrice;
      const lineRevenue = price * quantity * (1 - (discount?.percent ?? 0) / 100);
      fromOffer.revenue += lineRevenue;
      fromOffer.bought.push({ id: product.id, units: quantity, revenue: lineRevenue });
    }
  } else {
    const variantGid = `gid://shopify/ProductVariant/${wanted[0].vid}`;
    if (!(await canOfferVariant(shop, settings, variantGid))) return fail("This product can't be added.");
    lines.push({ variantId: variantGid, quantity: wanted[0].quantity });
  }

  const result = await addLinesToOrder(found.admin, found.order, lines);
  if (!result.ok) return fail(result.error);
  await logEdit(shop, found.order, "PRODUCT", result.details);
  if (fromOffer) {
    await recordAccept(
      shop,
      fromOffer.id,
      found.order.id,
      Math.round(fromOffer.revenue * 100) / 100,
      found.order.total,
      fromOffer.bought,
      found.order.customerId,
      "THANK_YOU",
    );
  }
  void notifyMerchant(
    shop,
    "upsell",
    upsellSlackText(found.order.name, result.details ?? "", {
      strategy: fromOffer?.title,
      amountDue: result.amountDue,
      currency: result.currency,
    }),
  );
  void sendKlaviyoEvent(shop, "UPSELL_ACCEPTED", {
    email: found.order.email,
    ...(fromOffer ? { value: fromOffer.revenue } : {}),
    properties: {
      order_name: found.order.name,
      order_id: found.order.id,
      ...(fromOffer ? { strategy: fromOffer.title } : {}),
      products: result.details,
      page: "thank_you",
    },
    uniqueId: `${found.order.id}:accept:${Date.now()}`,
  });
  return cors(
    Response.json({
      ok: true,
      title: result.title,
      amountDue: result.amountDue,
      currency: result.currency,
      paymentUrl: result.paymentUrl,
    }),
  );
});
