import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { unauthenticated } from "../shopify.server";
import { gidToId, matchOffer } from "../models/offers.server";
import { lineDiscountPercent } from "../lib/shared";
import { json, preflight, verifyPostPurchaseToken } from "../lib/post-purchase.server";
import { withDebug } from "../lib/debug-log.server";

export const loader = withDebug("pp-offer:loader", ({ request }: LoaderFunctionArgs) => preflight(request));

/**
 * Called from the post-purchase extension's ShouldRender step.
 * Body: { productIds: number[] | string[], total: number }
 * Returns { offer: null } when nothing should be shown.
 */
export const action = withDebug("pp-offer:action", async ({ request }: ActionFunctionArgs) => {
  if (request.method === "OPTIONS") return preflight(request);

  try {
    const { shop } = verifyPostPurchaseToken(request);
    const body = (await request.json().catch(() => ({}))) as {
      productIds?: Array<string | number>;
      total?: number;
      countryCode?: string | null;
      referenceId?: string | null;
    };


    const productIds = (body.productIds ?? []).map((id) =>
      String(id).startsWith("gid://") ? String(id) : `gid://shopify/Product/${id}`,
    );
    const offer = await matchOffer(shop, {
      productIds,
      total: Number(body.total) || 0,
      countryCode: typeof body.countryCode === "string" ? body.countryCode.toUpperCase() : null,
      referenceId: typeof body.referenceId === "string" ? body.referenceId.slice(0, 200) : null,
    });
    if (!offer) return json({ offer: null });

    // Read the live price/stock so the offer never shows a stale price.
    const { admin } = await unauthenticated.admin(shop);
    const res = await admin.graphql(
      `#graphql
      query PostPurchaseVariant($id: ID!) {
        productVariant(id: $id) {
          id
          title
          price
          compareAtPrice
          availableForSale
          image { url }
          product { title featuredMedia { preview { image { url } } } }
        }
      }`,
      { variables: { id: offer.variantId } },
    );
    const { data } = await res.json();
    const variant = data?.productVariant;
    if (!variant || !variant.availableForSale) return json({ offer: null });

    const price = Number(variant.price);
    const compareAt = variant.compareAtPrice ? Number(variant.compareAtPrice) : null;
    // Quantities the customer may pick (strategy limit, max 5), with the
    // discount % for each - Buy X, get Y depends on the quantity.
    const maxQty = Math.max(1, Math.min(5, offer.maxQuantity ?? 5));
    const lineDiscounts = Object.fromEntries(
      Array.from({ length: maxQty }, (_, i) => [i + 1, lineDiscountPercent(price, i + 1, offer, compareAt)]),
    );
    const pct1 = lineDiscounts[1] ?? 0;
    const image =
      variant.image?.url ||
      variant.product.featuredMedia?.preview?.image?.url ||
      offer.productImage ||
      null;

    return json({
      offer: {
        id: offer.id,
        headline: offer.headline,
        description: offer.description,
        buttonText: offer.buttonText,
        productTitle: variant.product.title,
        variantTitle: variant.title === "Default Title" ? "" : variant.title,
        image,
        variantId: Number(gidToId(offer.variantId)),
        originalPrice: price,
        discountedPrice: Math.round(price * (1 - pct1 / 100) * 100) / 100,
        // Sent as a percentage of the current price; the server signs the same numbers.
        discountType: "PERCENTAGE",
        discountValue: pct1,
        lineDiscounts,
        maxQuantity: maxQty,
      },
    });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("post-purchase offer error", error);
    return json({ offer: null });
  }
});
