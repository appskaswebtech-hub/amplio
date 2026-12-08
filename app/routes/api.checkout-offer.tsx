import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { authenticate, unauthenticated } from "../shopify.server";
import { normalizeShop } from "../lib/shopify-data.server";
import { withDebug } from "../lib/debug-log.server";
import { recordAccept, recordView, strategyOfferFor } from "../lib/strategy-offer.server";
import { checkoutDiscountCode } from "../lib/checkout-discount.server";

/**
 * Backend for the checkout block (purchase.checkout.block.render): Strategies
 * with the "Checkout" placement.
 * POST { type: "offer", productIds, total, countryCode, currencyCode, customerId, checkoutToken }
 *   → { offer: { id, headline, description, buttonText, discountCode, products } | null }
 * POST { type: "accept", offerId, revenue, checkoutToken, total } → { ok }
 */
export const loader = withDebug("checkout-offer:loader", async ({ request }: LoaderFunctionArgs) => {
  const { cors } = await authenticate.public.checkout(request);
  return cors(Response.json({ ok: true }));
});

export const action = withDebug("checkout-offer:action", async ({ request }: ActionFunctionArgs) => {
  const { sessionToken, cors } = await authenticate.public.checkout(request);
  const shop = normalizeShop(sessionToken.dest);
  const body = (await request.json().catch(() => ({}))) as {
    type?: "offer" | "accept";
    productIds?: string[];
    total?: number;
    countryCode?: string | null;
    currencyCode?: string | null;
    customerId?: string | null;
    checkoutToken?: string | null;
    offerId?: string;
    revenue?: number;
  };
  const ref = typeof body.checkoutToken === "string" ? body.checkoutToken.slice(0, 200) : null;

  if (body.type === "accept") {
    const offer = body.offerId ? await db.offer.findFirst({ where: { id: body.offerId, shop }, select: { id: true } }) : null;
    if (offer && ref) await recordAccept(shop, offer.id, ref, Math.max(0, Number(body.revenue) || 0), Math.max(0, Number(body.total) || 0));
    return cors(Response.json({ ok: true }));
  }

  const productIds = (Array.isArray(body.productIds) ? body.productIds : []).map(String).filter((id) => id.startsWith("gid://shopify/Product/"));
  const total = Math.max(0, Number(body.total) || 0);
  const customerRef = body.customerId ? String(body.customerId).split("/").pop()!.slice(0, 100) : null;
  const found = await strategyOfferFor(
    shop,
    {
      productIds,
      total,
      countryCode: typeof body.countryCode === "string" ? body.countryCode.toUpperCase() : null,
      currencyCode: typeof body.currencyCode === "string" ? body.currencyCode.toUpperCase() : null,
      referenceId: ref,
      customerRef,
    },
    "CHECKOUT",
  ).catch((e) => {
    console.error("checkout strategy failed", e);
    return null;
  });
  if (!found) return cors(Response.json({ offer: null }));

  const { admin } = await unauthenticated.admin(shop);
  const strategy = await db.offer.findUnique({ where: { id: found.strategy.id } });
  const discountCode = strategy ? await checkoutDiscountCode(admin, strategy).catch(() => "") : "";
  if (ref) await recordView(shop, found, ref, total, customerRef);

  return cors(
    Response.json({
      offer: {
        id: found.strategy.id,
        headline: found.strategy.headline,
        description: found.strategy.description,
        buttonText: found.strategy.buttonText,
        discountCode,
        // Only products the code covers show a discounted price.
        products: found.products.map((p) => ({ ...p, discountPercent: discountCode ? p.discountPercent : 0 })),
      },
    }),
  );
});
