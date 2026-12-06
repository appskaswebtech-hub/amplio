import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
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
} from "../lib/order-edit.server";
import { withDebug } from "../lib/debug-log.server";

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
  const { shop, settings, order, cors } = await context(request, orderId);
  await markBlockSeen(settings, "orderStatus");
  const eligibility = editEligibility(order, settings);

  return cors(
    Response.json({
      order: {
        id: order.id,
        name: order.name,
        shippingAddress: order.shippingAddress,
        // "Hidden products": free items stay off the customer's editing view.
        lineItems: settings.hideFreeItems ? order.lineItems.filter((l) => !l.free) : order.lineItems,
        cancelled: !!order.cancelledAt,
        fulfillmentStatus: order.fulfillmentStatus,
      },
      edit: eligibility,
      trackingUrl: settings.trackingEnabled
        ? `https://${shop}/apps/track?order=${encodeURIComponent(order.name)}&email=${encodeURIComponent(order.email ?? "")}`
        : null,
    }),
  );
});

export const action = withDebug("order-status:action", async ({ request }: ActionFunctionArgs) => {
  const body = (await request.json().catch(() => ({}))) as {
    orderId?: string;
    type?: "address" | "quantity" | "cancel";
    address?: Address;
    changes?: Array<{ lineItemId: string; quantity: number }>;
    reason?: string;
  };
  const { shop, admin, settings, order, cors } = await context(request, body.orderId || "");
  const eligibility = editEligibility(order, settings);
  const fail = (error: string, status = 400) =>
    cors(Response.json({ ok: false, error }, { status }));

  if (!eligibility.open) return fail("This order can no longer be changed.", 403);

  if (body.type === "address") {
    if (!eligibility.canChangeAddress) return fail("Address changes are not available.", 403);
    const result = await updateAddress(admin, order, body.address ?? {});
    if (!result.ok) return fail(result.error!);
    await logEdit(shop, order, "ADDRESS", result.details);
    return cors(Response.json({ ok: true }));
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
    return cors(Response.json({ ok: true }));
  }

  return fail("Unknown action.");
});
