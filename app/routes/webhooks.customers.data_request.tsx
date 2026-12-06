import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

/**
 * GDPR: a customer asked the store for their data. Amplio only stores
 * order IDs with survey answers / edit logs, no names, emails or addresses.
 * Log the request so the merchant can respond from the admin data if needed.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  console.log(`Received ${topic} for ${shop}`, {
    customer: (payload as { customer?: { id?: number } })?.customer?.id,
  });
  return new Response();
};
