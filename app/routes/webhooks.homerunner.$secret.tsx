import type { ActionFunctionArgs } from "react-router";
import db from "../db.server";
import { getIntegrationData } from "../lib/integrations.server";
import { sameSecret } from "../lib/carrier-checks.server";

/**
 * Homerunner's tracking webhook (Integrations → Homerunner → Webhook):
 *   POST /webhooks/homerunner/<secret>
 * The secret in the URL says which shop it is for. Accepted only for a shop that has
 * Homerunner enabled with that secret. The events are not stored until live tracking
 * is switched on; Homerunner only needs a 200 so it keeps sending.
 */
export const action = async ({ request, params }: ActionFunctionArgs) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const secret = String(params.secret ?? "");
  if (!/^[a-f0-9]{24,64}$/.test(secret)) return new Response("Not found", { status: 404 });
  const rows = await db.integrationConnection.findMany({
    where: { provider: "homerunner" },
    select: { shop: true },
  });
  for (const { shop } of rows) {
    const data = await getIntegrationData(shop, "homerunner");
    if (data.enabled === "1" && data.webhookSecret && sameSecret(data.webhookSecret, secret))
      return Response.json({ ok: true });
  }
  return new Response("Not found", { status: 404 });
};

export const loader = () => new Response("Method not allowed", { status: 405 });
