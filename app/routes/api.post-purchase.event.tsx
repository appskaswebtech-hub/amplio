import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { json, preflight, verifyPostPurchaseToken } from "../lib/post-purchase.server";
import { withDebug } from "../lib/debug-log.server";
import { acceptLinesJson, cleanAcceptLines } from "../lib/analytics-metrics";

export const loader = withDebug("pp-event:loader", ({ request }: LoaderFunctionArgs) => preflight(request));

const TYPES = new Set(["VIEW", "ACCEPT", "DECLINE"]);

/**
 * Body: { offerId, type: VIEW|ACCEPT|DECLINE, revenue?, referenceId?, orderTotal?, customerId?, productIds?, lines? }
 * lines (ACCEPT): [{ productId, quantity, revenue }], the products bought (Analytics).
 */
export const action = withDebug("pp-event:action", async ({ request }: ActionFunctionArgs) => {
  if (request.method === "OPTIONS") return preflight(request);

  try {
    const { shop } = verifyPostPurchaseToken(request);
    const body = (await request.json()) as {
      offerId: string;
      type: string;
      revenue?: number;
      referenceId?: string;
      orderTotal?: number;
      customerId?: string | number | null;
      productIds?: Array<string | number>;
      lines?: unknown;
    };
    if (!TYPES.has(body.type)) return json({ error: "Bad type" }, { status: 400 });

    const offer = await db.offer.findFirst({
      where: { id: body.offerId, shop },
      select: { id: true },
    });
    if (!offer) return json({ error: "Unknown offer" }, { status: 404 });

    await db.offerEvent.create({
      data: {
        shop,
        offerId: offer.id,
        type: body.type,
        orderRef: body.referenceId ?? null,
        revenue: body.type === "ACCEPT" ? Math.max(0, Number(body.revenue) || 0) : 0,
        orderTotal: Math.max(0, Number(body.orderTotal) || 0),
        customerRef: body.customerId ? String(body.customerId).slice(0, 100) : null,
        productIds: (Array.isArray(body.productIds) ? body.productIds : [])
          .map((id) => (String(id).startsWith("gid://") ? String(id) : `gid://shopify/Product/${id}`))
          .slice(0, 20)
          .join(","),
        lines: body.type === "ACCEPT" ? acceptLinesJson(cleanAcceptLines(body.lines)) : "",
        placement: "POST_PURCHASE",
      },
    });
    return json({ ok: true });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("post-purchase event error", error);
    return json({ ok: false }, { status: 500 });
  }
});
