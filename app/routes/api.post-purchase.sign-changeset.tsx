import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { unauthenticated } from "../shopify.server";
import { getSettings } from "../models/settings.server";
import { gidToId, isLive, resolveDiscount } from "../models/offers.server";
import { isRunningVariant } from "../models/split-tests.server";
import { lineDiscountPercent } from "../lib/shared";
import { parseModules } from "../lib/strategy-config";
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
 * Body: { referenceId: string, offerId: string, variantId?: number, quantity: number }
 */
export const action = withDebug("pp-sign:action", async ({ request }: ActionFunctionArgs) => {
  if (request.method === "OPTIONS") return preflight(request);

  try {
    const { shop } = verifyPostPurchaseToken(request);
    const body = (await request.json()) as {
      referenceId: string;
      offerId: string;
      variantId?: number | string;
      quantity?: number;
    };

    const offer = await db.offer.findFirst({
      where: { id: body.offerId, shop },
    });
    // Live strategies, plus Variant B of a running split test (kept as a draft).
    if (!offer || !body.referenceId || !(isLive(offer, new Date(), 15 * 60_000) || (await isRunningVariant(shop, offer.id)))) {
      return json({ error: "Offer not available" }, { status: 404 });
    }

    // Which of the strategy's products the customer was shown (default: the first).
    const modules = parseModules(offer.modules);
    const candidates = modules.length ? modules : [{ productId: offer.productId, variantId: offer.variantId }];
    const asked = body.variantId ? String(gidToId(String(body.variantId))) : gidToId(candidates[0]?.variantId ?? "");
    const pick = candidates.find((m) => m.variantId && gidToId(m.variantId) === asked);
    if (!pick) return json({ error: "Offer not available" }, { status: 404 });

    const maxQty = Math.max(1, Math.min(5, offer.maxQuantity ?? 5));
    const quantity = Math.min(Math.max(Math.floor(body.quantity || 1), 1), maxQty);

    const [settings, { admin }] = await Promise.all([getSettings(shop), unauthenticated.admin(shop)]);
    const res = await admin.graphql(
      `#graphql
      query SignChangesetVariant($id: ID!) { productVariant(id: $id) { price compareAtPrice } }`,
      { variables: { id: pick.variantId } },
    );
    const variant = (await res.json()).data?.productVariant;
    if (!variant) return json({ error: "Offer not available" }, { status: 404 });
    const rule = resolveDiscount(offer, pick.productId, settings);
    const pct = lineDiscountPercent(
      Number(variant.price),
      quantity,
      rule,
      variant.compareAtPrice ? Number(variant.compareAtPrice) : null,
    );

    const change: Record<string, unknown> = {
      type: "add_variant",
      variantID: Number(gidToId(pick.variantId)),
      quantity,
    };
    if (pct > 0) {
      change.discount = {
        value: pct,
        valueType: "percentage",
        title: offer.discountCode || "Post-purchase offer",
      };
    }

    return json({ token: signChangeset(body.referenceId, [change]) });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("sign-changeset error", error);
    return json({ error: "Could not sign changeset" }, { status: 500 });
  }
});
