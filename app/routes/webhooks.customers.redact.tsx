import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

/** GDPR: erase data tied to this customer's orders. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  // Stored as Order or OrderIdentity IDs (thank-you page), same number.
  const orderIds = ((payload as { orders_to_redact?: number[] })?.orders_to_redact ?? []).flatMap((id) => [
    `gid://shopify/Order/${id}`,
    `gid://shopify/OrderIdentity/${id}`,
  ]);

  if (orderIds.length) {
    await db.$transaction([
      db.surveyResponse.deleteMany({ where: { shop, orderId: { in: orderIds } } }),
      db.orderEditLog.deleteMany({ where: { shop, orderId: { in: orderIds } } }),
      db.offerEvent.deleteMany({ where: { shop, orderRef: { in: orderIds } } }),
      db.thankYouUpsellEvent.deleteMany({ where: { shop, orderRef: { in: orderIds } } }),
    ]);
  }
  return new Response();
};
