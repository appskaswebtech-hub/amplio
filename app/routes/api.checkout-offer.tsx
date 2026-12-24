import { parseModules, parseRules } from "../lib/strategy-config";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { authenticate, unauthenticated } from "../shopify.server";
import { normalizeShop } from "../lib/shopify-data.server";
import { withDebug } from "../lib/debug-log.server";
import {
  recordAccept,
  recordView,
  strategyOfferFor,
} from "../lib/strategy-offer.server";
import { checkoutDiscountCode } from "../lib/checkout-discount.server";
import { deviceOf } from "../lib/content-blocks.server";
import { cleanAcceptLines } from "../lib/analytics-metrics";

/**
 * Backend for the checkout extension: the upsell block ("Checkout" placement),
 * the checkbox upsell ("Checkbox Upsell") and the free-shipping upsell ("Free Shipping Upsell").
 * POST { type: "offer", placement?, productIds, total, countryCode, currencyCode, customerId, checkoutToken }
 *   → { offer: { id, headline, description, buttonText, discountCode, freeShippingGap, products } | null }
 *   Free shipping: only below the threshold, with the products that reach it.
 * POST { type: "accept", offerId, revenue, checkoutToken, total, items?, customerId? } → { ok }
 *   items: [{ productId, quantity, revenue }], the products added; customerId: the
 *   signed-in buyer (Analytics: Top Upsell Products, Repeat Purchase Rate).
 */
export const loader = withDebug(
  "checkout-offer:loader",
  async ({ request }: LoaderFunctionArgs) => {
    const { cors } = await authenticate.public.checkout(request);
    return cors(Response.json({ ok: true }));
  },
);

export const action = withDebug(
  "checkout-offer:action",
  async ({ request }: ActionFunctionArgs) => {
    const { sessionToken, cors } = await authenticate.public.checkout(request);
    const shop = normalizeShop(sessionToken.dest);
    const body = (await request.json().catch(() => ({}))) as {
      type?: "offer" | "accept";
      placement?: string;
      productIds?: string[];
      total?: number;
      countryCode?: string | null;
      currencyCode?: string | null;
      customerId?: string | null;
      checkoutToken?: string | null;
      offerId?: string;
      revenue?: number;
      items?: unknown;
    };
    const ref =
      typeof body.checkoutToken === "string"
        ? body.checkoutToken.slice(0, 200)
        : null;

    if (body.type === "accept") {
      const offer = body.offerId
        ? await db.offer.findFirst({
            where: { id: body.offerId, shop },
            select: { id: true },
          })
        : null;
      if (offer && ref)
        await recordAccept(
          shop,
          offer.id,
          ref,
          Math.max(0, Number(body.revenue) || 0),
          Math.max(0, Number(body.total) || 0),
          cleanAcceptLines(body.items),
          typeof body.customerId === "string" ? body.customerId : null,
          "CHECKOUT",
        );
      return cors(Response.json({ ok: true }));
    }

    const productIds = (Array.isArray(body.productIds) ? body.productIds : [])
      .map(String)
      .filter((id) => id.startsWith("gid://shopify/Product/"));
    const total = Math.max(0, Number(body.total) || 0);
    const placement =
      body.placement === "CHECKBOX" || body.placement === "FREE_SHIPPING"
        ? body.placement
        : "CHECKOUT";
    const customerRef = body.customerId
      ? String(body.customerId).split("/").pop()!.slice(0, 100)
      : null;
    const found = await strategyOfferFor(
      shop,
      {
        productIds,
        total,
        countryCode:
          typeof body.countryCode === "string"
            ? body.countryCode.toUpperCase()
            : null,
        currencyCode:
          typeof body.currencyCode === "string"
            ? body.currencyCode.toUpperCase()
            : null,
        referenceId: ref,
        customerRef,
        device: deviceOf(request),
      },
      placement,
    ).catch((e) => {
      console.error("checkout strategy failed", e);
      return null;
    });
    if (!found) return cors(Response.json({ offer: null }));
    if (placement === "FREE_SHIPPING" && !found.freeShippingGap) {
      return cors(Response.json({ offer: null }));
    }

    const { admin } = await unauthenticated.admin(shop);
    const strategy = await db.offer.findUnique({
      where: { id: found.strategy.id },
    });
    const discountCode = strategy
      ? await checkoutDiscountCode(admin, strategy).catch(() => "")
      : "";
    // Only products the code covers show a discounted price: the strategy's
    // own products, or every product with a Store-Wide Discount module.
    const covered = new Set(
      parseModules(strategy?.modules).map((m) => m.productId),
    );
    const storeWide = parseRules(strategy?.modules).some(
      (r) => r.rule === "STORE_WIDE",
    );
    const priced = found.products.map((p) => ({
      ...p,
      discountPercent:
        discountCode && (storeWide || covered.has(p.id))
          ? p.discountPercent
          : 0,
    }));

    // Free shipping upsell: only variants whose price after the discount reaches
    // the threshold, cheapest product first.
    const gap = found.freeShippingGap ?? 0;
    const paid = (p: (typeof priced)[number], price: number) =>
      price * (1 - p.discountPercent / 100);
    const shown =
      placement === "FREE_SHIPPING"
        ? priced
            .map((p) => ({
              ...p,
              variants: p.variants.filter((v) => paid(p, v.price) >= gap),
            }))
            .filter((p) => p.variants.length > 0)
            .sort(
              (a, b) =>
                Math.min(...a.variants.map((v) => paid(a, v.price))) -
                Math.min(...b.variants.map((v) => paid(b, v.price))),
            )
        : priced;
    if (!shown.length) return cors(Response.json({ offer: null }));
    if (ref) await recordView(shop, found, ref, total, customerRef);

    return cors(
      Response.json({
        offer: {
          id: found.strategy.id,
          headline: found.strategy.headline,
          description: found.strategy.description,
          buttonText: found.strategy.buttonText,
          discountCode,
          freeShippingGap: found.freeShippingGap,
          content: found.content,
          display: found.display,
          quantity: found.quantity,
          products: shown,
        },
      }),
    );
  },
);
