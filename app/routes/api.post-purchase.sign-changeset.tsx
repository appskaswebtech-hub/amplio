import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { unauthenticated } from "../shopify.server";
import { getSettings } from "../models/settings.server";
import { gidToId, isLive, resolveDiscount } from "../models/offers.server";
import { isRunningVariant } from "../models/split-tests.server";
import { lineDiscountPercent, quantityRange } from "../lib/shared";
import { parseModules, parseRules } from "../lib/strategy-config";
import { resolveRules } from "../lib/strategy-rules.server";
import {
  json,
  preflight,
  signChangeset,
  verifyPostPurchaseToken,
} from "../lib/post-purchase.server";
import { withDebug } from "../lib/debug-log.server";

export const loader = withDebug("pp-sign:loader", ({ request }: LoaderFunctionArgs) => preflight(request));

/**
 * Signs the "add this product" changeset. The variant must be one of the
 * strategy's products and the discount is worked out here from the stored
 * strategy and the live price, never taken from the client.
 * Body: { referenceId, offerId, variantId?, quantity } or { referenceId, offerId, items: [{ variantId, quantity }] }
 */
export const action = withDebug("pp-sign:action", async ({ request }: ActionFunctionArgs) => {
  if (request.method === "OPTIONS") return preflight(request);

  try {
    const { shop, productIds: bought } = verifyPostPurchaseToken(request);
    const body = (await request.json()) as {
      referenceId: string;
      offerId: string;
      variantId?: number | string;
      quantity?: number;
      items?: Array<{ variantId?: number | string; quantity?: number }>;
    };

    const offer = await db.offer.findFirst({
      where: { id: body.offerId, shop },
    });
    // Live strategies, plus Variant B of a running split test (kept as a draft).
    if (!offer || !body.referenceId || !(isLive(offer, new Date(), 15 * 60_000) || (await isRunningVariant(shop, offer.id)))) {
      return json({ error: "Offer not available" }, { status: 404 });
    }

    // What the customer chose: one product, or several from the grid.
    const asked = (Array.isArray(body.items) && body.items.length ? body.items : [{ variantId: body.variantId, quantity: body.quantity }])
      .map((i) => ({ variantId: i.variantId ? String(gidToId(String(i.variantId))) : "", quantity: Math.floor(Number(i.quantity) || 0) }))
      .filter((i) => i.quantity > 0);
    const maxItems = offer.productSelection === "GRID" ? 4 : 1;
    if (!asked.length || asked.length > maxItems) return json({ error: "Offer not available" }, { status: 400 });

    // Maximum quantity per order: across every product added.
    const maxQty = Math.max(1, Math.min(5, offer.maxQuantity ?? 5));
    if (asked.reduce((n, i) => n + i.quantity, 0) > maxQty) return json({ error: "Too many items" }, { status: 400 });
    // Each product's quantity within the strategy's Quantity settings (at least / exactly / at most).
    const range = quantityRange(offer, true, maxQty);
    if (asked.some((i) => i.quantity < range.min || i.quantity > range.max))
      return json({ error: "Quantity not allowed" }, { status: 400 });

    const modules = parseModules(offer.modules);
    // Rule modules (best sellers, from the cart, …): the products they pick for this purchase.
    const rules = parseRules(offer.modules);
    const ruled = rules.length
      ? await resolveRules(shop, rules, { productIds: bought }, "POST_PURCHASE").catch(() => [])
      : [];
    const candidates = [
      ...(modules.length || ruled.length ? modules : [{ productId: offer.productId, variantId: offer.variantId }]),
      ...ruled,
    ];
    const [settings, { admin }] = await Promise.all([getSettings(shop), unauthenticated.admin(shop)]);

    const changes: Array<Record<string, unknown>> = [];
    for (const item of asked) {
      const vid = item.variantId || gidToId(candidates[0]?.variantId ?? "");
      if (!/^\d+$/.test(vid)) return json({ error: "Offer not available" }, { status: 404 });
      const res = await admin.graphql(
        `#graphql
        query SignChangesetVariant($id: ID!) { productVariant(id: $id) { price compareAtPrice availableForSale product { id } } }`,
        { variables: { id: `gid://shopify/ProductVariant/${vid}` } },
      );
      const variant = (await res.json()).data?.productVariant;
      if (!variant || !variant.availableForSale) return json({ error: "Offer not available" }, { status: 404 });
      const pick = candidates.find((m) => m.variantId && gidToId(m.variantId) === vid);
      // Not a module: only "Any product" free-shipping picks, and never discounted.
      if (!pick && offer.freeShippingPick !== "ANY") return json({ error: "Offer not available" }, { status: 404 });
      const pct = pick
        ? lineDiscountPercent(
            Number(variant.price),
            item.quantity,
            resolveDiscount(offer, pick.productId, settings),
            variant.compareAtPrice ? Number(variant.compareAtPrice) : null,
          )
        : 0;
      const change: Record<string, unknown> = { type: "add_variant", variantID: Number(vid), quantity: item.quantity };
      if (pct > 0) {
        change.discount = { value: pct, valueType: "percentage", title: offer.discountCode || "Post-purchase offer" };
      }
      changes.push(change);
    }

    return json({ token: signChangeset(body.referenceId, changes) });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("sign-changeset error", error);
    return json({ error: "Could not sign changeset" }, { status: 500 });
  }
});
