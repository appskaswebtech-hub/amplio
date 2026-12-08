import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import { getSettings } from "../models/settings.server";
import { normalizeShop } from "../lib/shopify-data.server";
import { addToOrder, editEligibility, loadOrder, logEdit, recentlyViewed } from "../lib/order-edit.server";
import { canOfferVariant, searchProducts, suggestedProducts } from "../lib/add-to-order.server";
import { withDebug } from "../lib/debug-log.server";
import db from "../db.server";
import { matchStrategy, resolveDiscount } from "../models/offers.server";
import { loadUpsellProducts } from "../lib/thank-you-upsell.server";
import type { CustomerOrder } from "../lib/order-edit.server";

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
  if (url.searchParams.get("preview")) {
    const products = await suggestedProducts(shop, settings).catch((e) => {
      console.error("add-to-order preview failed", e);
      return [];
    });
    return cors(Response.json({ products }));
  }

  const found = await verifiedOrder(shop, url.searchParams.get("orderId") || "", url.searchParams.get("number") || "");
  if (found.status !== "ok") return cors(Response.json({ status: found.status }));

  const eligibility = editEligibility(found.order, settings);
  if (!eligibility.open || eligibility.locked) return cors(Response.json({ status: "closed" }));

  const [products, offer] = await Promise.all([
    suggestedProducts(shop, settings, recentlyViewed(found.order)).catch((e) => {
      console.error("add-to-order products failed", e);
      return [];
    }),
    strategyOffer(shop, found.order).catch((e) => {
      console.error("thank-you strategy failed", e);
      return null;
    }),
  ]);
  if (offer) {
    // One view per order, however often the page reloads.
    const seen = await db.offerEvent.findFirst({ where: { offerId: offer.strategy.id, type: "VIEW", orderRef: found.order.id } });
    if (!seen) {
      await db.offerEvent
        .create({ data: { shop, offerId: offer.strategy.id, type: "VIEW", orderRef: found.order.id, orderTotal: found.order.total } })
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
    }),
  );
});

export const action = withDebug("ty-edit:action", async ({ request }: ActionFunctionArgs) => {
  const { sessionToken, cors } = await authenticate.public.checkout(request);
  const shop = normalizeShop(sessionToken.dest);
  const body = (await request.json().catch(() => ({}))) as {
    orderId?: string;
    number?: string;
    variantId?: string;
    quantity?: number;
    offerId?: string;
  };
  const fail = (error: string, status = 400) => cors(Response.json({ ok: false, error }, { status }));

  const settings = await getSettings(shop);
  const found = await verifiedOrder(shop, String(body.orderId ?? ""), String(body.number ?? ""));
  if (found.status === "pending") return fail("Your order is still being created. Please try again in a moment.", 409);
  if (found.status !== "ok") return fail("Order not found.", 404);

  const eligibility = editEligibility(found.order, settings);
  if (!eligibility.open || eligibility.locked) return fail("This order can no longer be changed.", 403);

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
      ? { percent: product.discountPercent, description: offer.strategy.title || "Upsell discount" }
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
