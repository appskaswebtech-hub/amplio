import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import { getSettings, parseJsonArray, type ShopSettings } from "../models/settings.server";
import { normalizeShop } from "../lib/shopify-data.server";
import {
  type Address,
  type CustomerOrder,
  addToOrder,
  cancelOrder,
  editEligibility,
  loadOrder,
  logEdit,
  recentlyViewed,
  updateAddress,
} from "../lib/order-edit.server";
import { canOfferVariant, searchProducts, suggestedProducts } from "../lib/add-to-order.server";
import { withDebug } from "../lib/debug-log.server";
import db from "../db.server";
import { matchStrategy, resolveDiscount } from "../models/offers.server";
import { bestSellerIds, loadUpsellProducts } from "../lib/thank-you-upsell.server";
import { lineOptions, setQuantities, swapVariant, updateContact } from "../lib/thank-you-edit.server";
import { orderedBlocks } from "../lib/app-blocks";
import { parseExcludedProducts } from "../lib/edit-rules";
import { applyForgottenCode } from "../lib/discount-recovery.server";

/**
 * The upsell strategy for this order on the thank-you page (Strategies with
 * the "Thank You Page" placement): its texts and products, each with the
 * discount it gets. Null when no strategy applies.
 */
async function strategyOffer(shop: string, order: CustomerOrder) {
  const found = await matchStrategy(
    shop,
    {
      productIds: order.lineItems.map((l) => l.productId).filter((id): id is string => !!id),
      total: order.total,
      countryCode: order.countryCode,
      referenceId: order.id,
      customerRef: order.customerId ? order.customerId.split("/").pop() : null,
      currencyCode: order.currency,
    },
    "THANK_YOU",
  );
  if (!found) return null;
  const { strategy, picks, settings } = found;
  const products = await loadUpsellProducts(
    shop,
    picks.map((p) => p.productId),
  );
  if (!products.length) return null;
  return {
    strategy,
    products: products.map((p) => {
      // Products found only to reach free shipping get no strategy discount.
      if (picks.find((x) => x.productId === p.id)?.freeShipping) return { ...p, discountPercent: 0 };
      const rule = resolveDiscount(strategy, p.id, settings);
      return { ...p, discountPercent: rule.discountType === "PERCENTAGE" ? Math.max(0, Math.min(100, rule.discountValue)) : 0 };
    }),
  };
}

/**
 * Backend for "Add products to your order" on the thank-you page
 * (purchase.thank-you.block.render).
 * GET  ?orderId=&number=   → { status, deadline, payment, products }
 * GET  ?q=                 → { products } (search)
 * GET  ?preview=1          → { products } (checkout editor: the merchant's picks, no order)
 * POST { orderId, number, variantId, quantity } → adds the item to the order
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
    const products = await searchProducts(shop, settings, q).catch((e) => {
      console.error("add-to-order search failed", e);
      return [];
    });
    return cors(Response.json({ products }));
  }

  // Checkout editor preview: the same list customers get, minus recently viewed.
  // Checkout editor preview: the sections that are on, with real products.
  if (url.searchParams.get("preview")) {
    const sections = openSections(settings, previewEligibility(settings));
    const none = { lineItems: [] } as unknown as CustomerOrder;
    const [products, listProducts] = await Promise.all([
      suggestedProducts(shop, settings).catch(() => []),
      sections.includes("upsell-list") ? moreProducts(shop, settings, none).catch(() => []) : [],
    ]);
    return cors(Response.json({ sections, products, listProducts }));
  }

  const found = await verifiedOrder(shop, url.searchParams.get("orderId") || "", url.searchParams.get("number") || "");
  if (found.status !== "ok") return cors(Response.json({ status: found.status }));

  const eligibility = editEligibility(found.order, settings);
  if (!eligibility.open) return cors(Response.json({ status: "closed" }));
  const sections = openSections(settings, eligibility);
  if (!sections.length) return cors(Response.json({ status: "closed" }));
  const order = found.order;
  const lines = settings.hideFreeItems ? order.lineItems.filter((l) => !l.free) : order.lineItems;

  const [products, offer, options, listProducts] = await Promise.all([
    sections.includes("upsell-grid")
      ? suggestedProducts(shop, settings, recentlyViewed(order)).catch((e) => {
          console.error("add-to-order products failed", e);
          return [];
        })
      : [],
    sections.includes("upsell-grid") || sections.includes("upsell-list")
      ? strategyOffer(shop, order).catch((e) => {
          console.error("thank-you strategy failed", e);
          return null;
        })
      : null,
    sections.includes("options") ? lineOptions(found.admin, order).catch(() => ({})) : {},
    sections.includes("upsell-list") ? moreProducts(shop, settings, order).catch(() => []) : [],
  ]);
  if (offer) {
    // One view per order, however often the page reloads.
    const seen = await db.offerEvent.findFirst({ where: { offerId: offer.strategy.id, type: "VIEW", orderRef: found.order.id } });
    if (!seen) {
      await db.offerEvent
        .create({
          data: {
            shop,
            offerId: offer.strategy.id,
            type: "VIEW",
            orderRef: found.order.id,
            orderTotal: found.order.total,
            customerRef: found.order.customerId?.split("/").pop() ?? null,
            productIds: offer.products.map((p) => p.id).join(","),
          },
        })
        .catch((e) => console.error("thank-you view event", e));
    }
  }
  const offerIds = new Set(offer?.products.map((p) => p.id) ?? []);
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
            products: offer.products,
          }
        : null,
      // The strategy's products are shown first; don't repeat them below.
      products: products.filter((p) => !offerIds.has(p.id)),
      // App blocks that are on, in the App blocks order.
      sections,
      order: {
        email: order.email,
        phone: order.phone,
        name: order.name,
        currency: order.currency,
        shippingAddress: order.shippingAddress,
        lineItems: lines.map((l) => ({
          id: l.id,
          productId: l.productId,
          variantId: l.variantId,
          title: l.title,
          variantTitle: l.variantTitle,
          quantity: l.quantity,
          price: l.price,
          image: l.image,
          free: l.free,
        })),
      },
      options,
      listProducts: listProducts.filter((p) => !offerIds.has(p.id)),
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
const THANK_YOU_SECTIONS = ["upsell-grid", "contact", "address", "quantities", "upsell-list", "options", "discount", "cancel"];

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
    type?: "add" | "contact" | "address" | "quantity" | "options" | "discount" | "cancel";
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
    return cors(Response.json({ ok: true }));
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
    return cors(Response.json({ ok: true }));
  }

  // Adding a product: from the grid, the list or a strategy.
  if (!sections.includes("upsell-grid") && !sections.includes("upsell-list")) {
    return fail("Adding products isn't available for your order.", 403);
  }

  const numericVariant =
    String(body.variantId ?? "")
      .split("/")
      .pop() ?? "";
  if (!/^\d+$/.test(numericVariant)) return fail("Choose a product.");
  const variantGid = `gid://shopify/ProductVariant/${numericVariant}`;
  let quantity = Math.min(Math.max(Math.floor(Number(body.quantity) || 1), 1), 10);

  // From the strategy: check it still applies to this order and offers this variant.
  let discount: { percent: number; description: string } | undefined;
  let fromOffer: { id: string; price: number } | null = null;
  if (body.offerId) {
    const offer = await strategyOffer(shop, found.order);
    const product =
      offer?.strategy.id === body.offerId ? offer.products.find((p) => p.variants.some((v) => v.id === numericVariant)) : null;
    if (!offer || !product) return fail("This offer is no longer available.");
    if (offer.strategy.maxQuantity) quantity = Math.min(quantity, offer.strategy.maxQuantity);
    discount = product.discountPercent
      ? { percent: product.discountPercent, description: offer.strategy.discountCode || offer.strategy.title || "Upsell discount" }
      : undefined;
    fromOffer = { id: offer.strategy.id, price: product.variants.find((v) => v.id === numericVariant)!.price };
  } else if (!(await canOfferVariant(shop, settings, variantGid))) {
    return fail("This product can't be added.");
  }

  const result = await addToOrder(found.admin, found.order, variantGid, quantity, discount);
  if (!result.ok) return fail(result.error);
  await logEdit(shop, found.order, "PRODUCT", result.details);
  if (fromOffer) {
    const revenue = Math.round(fromOffer.price * quantity * (1 - (discount?.percent ?? 0) / 100) * 100) / 100;
    await db.offerEvent
      .create({ data: { shop, offerId: fromOffer.id, type: "ACCEPT", orderRef: found.order.id, revenue, orderTotal: found.order.total } })
      .catch((e) => console.error("thank-you accept event", e));
  }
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
