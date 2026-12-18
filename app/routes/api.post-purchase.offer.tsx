import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { unauthenticated } from "../shopify.server";
import { gidToId, matchStrategy, resolveDiscount } from "../models/offers.server";
import { fillVariables, lineDiscountPercent, quantityRange } from "../lib/shared";
import { json, preflight, verifyPostPurchaseToken } from "../lib/post-purchase.server";
import { withDebug } from "../lib/debug-log.server";

const GRID_SIZE = 4;
const NO_DISCOUNT = { discountType: "PERCENTAGE", discountValue: 0, stackWithSale: false, buyQty: 1, getQty: 1, getPercent: 0 };

export const loader = withDebug("pp-offer:loader", ({ request }: LoaderFunctionArgs) => preflight(request));

/**
 * Called from the post-purchase extension's ShouldRender step.
 * Body: { productIds, total, countryCode, referenceId, customerId, currencyCode }
 * Returns { offer: null } when nothing should be shown.
 */
export const action = withDebug("pp-offer:action", async ({ request }: ActionFunctionArgs) => {
  if (request.method === "OPTIONS") return preflight(request);

  try {
    const { shop, quantities, variantIds } = verifyPostPurchaseToken(request);
    const body = (await request.json().catch(() => ({}))) as {
      productIds?: Array<string | number>;
      total?: number;
      countryCode?: string | null;
      referenceId?: string | null;
      customerId?: string | number | null;
      currencyCode?: string | null;
    };


    const productIds = (body.productIds ?? []).map((id) =>
      String(id).startsWith("gid://") ? String(id) : `gid://shopify/Product/${id}`,
    );
    const found = await matchStrategy(shop, {
      productIds,
      total: Number(body.total) || 0,
      countryCode: typeof body.countryCode === "string" ? body.countryCode.toUpperCase() : null,
      referenceId: typeof body.referenceId === "string" ? body.referenceId.slice(0, 200) : null,
      customerRef: body.customerId ? String(body.customerId).slice(0, 100) : null,
      currencyCode: typeof body.currencyCode === "string" ? body.currencyCode.toUpperCase() : null,
      quantities,
      variantIds,
      // First order filter: count the initial purchase as placed, so a
      // first-time buyer is never hidden whether or not Shopify counted it yet.
      placed: true,
    }, "POST_PURCHASE");
    if (!found) return json({ offer: null });
    const { strategy: offer, settings } = found;

    // "Highlight the first offer" = one product; "Show all products in a grid" = up to 4.
    const grid = offer.productSelection === "GRID";
    const picks = found.picks.slice(0, grid ? GRID_SIZE : 1);

    // Read live prices/stock so the offer never shows a stale price.
    const { admin } = await unauthenticated.admin(shop);
    const res = await admin.graphql(
      `#graphql
      query PostPurchaseVariants($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on ProductVariant {
            id
            title
            price
            compareAtPrice
            availableForSale
            image { url }
            product { title featuredMedia { preview { image { url } } } }
          }
        }
      }`,
      { variables: { ids: picks.map((p) => p.variantId) } },
    );
    const { data } = await res.json();
    type V = {
      id?: string;
      title: string;
      price: string;
      compareAtPrice: string | null;
      availableForSale: boolean;
      image: { url: string } | null;
      product: { title: string; featuredMedia: { preview: { image: { url: string } | null } | null } | null };
    };
    const byId = new Map(((data?.nodes ?? []) as Array<V | null>).filter((v): v is V => !!v?.id).map((v) => [v.id!, v]));

    // Quantities the customer may pick (strategy limit, max 5), with the
    // discount % for each - Buy X, get Y depends on the quantity.
    const maxQty = Math.max(1, Math.min(5, offer.maxQuantity ?? 5));
    const products = picks
      .map((pick) => {
        const variant = byId.get(pick.variantId);
        if (!variant || !variant.availableForSale) return null;
        const price = Number(variant.price);
        const compareAt = variant.compareAtPrice ? Number(variant.compareAtPrice) : null;
        // A product found only to reach free shipping gets no strategy discount.
        const rule = pick.freeShipping ? NO_DISCOUNT : resolveDiscount(offer, pick.productId, settings);
        const lineDiscounts = Object.fromEntries(
          Array.from({ length: maxQty }, (_, i) => [i + 1, lineDiscountPercent(price, i + 1, rule, compareAt)]),
        );
        const pct1 = lineDiscounts[1] ?? 0;
        return {
          productId: pick.productId,
          productTitle: variant.product.title,
          variantTitle: variant.title === "Default Title" ? "" : variant.title,
          image: variant.image?.url || variant.product.featuredMedia?.preview?.image?.url || pick.image || null,
          variantId: Number(gidToId(pick.variantId)),
          originalPrice: price,
          discountedPrice: Math.round(price * (1 - pct1 / 100) * 100) / 100,
          discountType: "PERCENTAGE",
          discountValue: pct1,
          lineDiscounts,
        };
      })
      .filter((p): p is NonNullable<typeof p> => !!p);
    if (!products.length) return json({ offer: null });
    // Message variables ({product_name} …) from the first product.
    const vars = {
      product_name: products[0].productTitle,
      product_price: products[0].originalPrice.toFixed(2),
      discount: products[0].discountValue ? `${Math.round(products[0].discountValue)}%` : "",
    };

    return json({
      offer: {
        // The first product's fields stay at the top level for older extension builds.
        ...products[0],
        id: offer.id,
        headline: fillVariables(offer.headline, vars),
        description: fillVariables(offer.description, vars),
        buttonText: fillVariables(offer.buttonText, vars),
        maxQuantity: maxQty,
        // Per product: where the quantity starts and what it allows (Quantity settings, up to 5).
        quantity: quantityRange(offer, true, maxQty),
        grid: grid && products.length > 1,
        products,
        countdownMinutes: offer.countdownMinutes ?? null,
      },
    });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("post-purchase offer error", error);
    return json({ offer: null });
  }
});
