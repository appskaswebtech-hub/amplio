import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import { getSettings } from "../models/settings.server";
import { normalizeShop } from "../lib/shopify-data.server";
import { addToOrder, editEligibility, loadOrder, logEdit, recentlyViewed } from "../lib/order-edit.server";
import { canOfferVariant, searchProducts, suggestedProducts } from "../lib/add-to-order.server";
import { withDebug } from "../lib/debug-log.server";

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

  const products = await suggestedProducts(shop, settings, recentlyViewed(found.order)).catch((e) => {
    console.error("add-to-order products failed", e);
    return [];
  });
  return cors(
    Response.json({
      status: "open",
      deadline: eligibility.deadline,
      payment: settings.postEditPayment,
      products,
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
  };
  const fail = (error: string, status = 400) => cors(Response.json({ ok: false, error }, { status }));

  const settings = await getSettings(shop);
  const found = await verifiedOrder(shop, String(body.orderId ?? ""), String(body.number ?? ""));
  if (found.status === "pending") return fail("Your order is still being created. Please try again in a moment.", 409);
  if (found.status !== "ok") return fail("Order not found.", 404);

  const eligibility = editEligibility(found.order, settings);
  if (!eligibility.open || eligibility.locked) return fail("This order can no longer be changed.", 403);

  const numericVariant = String(body.variantId ?? "").split("/").pop() ?? "";
  if (!/^\d+$/.test(numericVariant)) return fail("Choose a product.");
  const variantGid = `gid://shopify/ProductVariant/${numericVariant}`;
  const quantity = Math.min(Math.max(Math.floor(Number(body.quantity) || 1), 1), 10);
  if (!(await canOfferVariant(shop, settings, variantGid))) return fail("This product can't be added.");

  const result = await addToOrder(found.admin, found.order, variantGid, quantity);
  if (!result.ok) return fail(result.error);
  await logEdit(shop, found.order, "PRODUCT", result.details);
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
