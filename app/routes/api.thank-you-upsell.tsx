import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { normalizeShop } from "../lib/shopify-data.server";
import { thankYouUpsellConfig } from "../lib/thank-you-upsell.server";
import { withDebug } from "../lib/debug-log.server";

/**
 * Backend for the thank-you upsell block
 * (purchase.thank-you.cart-line-list.render-after).
 * GET  → { upsell: {...} | null }
 * POST { orderId, items, value } → records that checkout was opened
 */
export const loader = withDebug("ty-upsell:loader", async ({ request }: LoaderFunctionArgs) => {
  const { sessionToken, cors } = await authenticate.public.checkout(request);
  const shop = normalizeShop(sessionToken.dest);
  const upsell = await thankYouUpsellConfig(shop).catch((error) => {
    console.error("thank-you upsell config error", error);
    return null;
  });
  return cors(Response.json({ upsell }));
});

export const action = withDebug("ty-upsell:action", async ({ request }: ActionFunctionArgs) => {
  const { sessionToken, cors } = await authenticate.public.checkout(request);
  const shop = normalizeShop(sessionToken.dest);
  const body = (await request.json().catch(() => ({}))) as {
    orderId?: string;
    items?: number;
    value?: number;
  };

  await db.thankYouUpsellEvent.create({
    data: {
      shop,
      type: "CLICK",
      orderRef: body.orderId ? String(body.orderId).slice(0, 200) : null,
      items: Math.min(Math.max(Math.floor(Number(body.items) || 0), 0), 100),
      value: Math.max(0, Number(body.value) || 0),
    },
  });
  return cors(Response.json({ ok: true }));
});
