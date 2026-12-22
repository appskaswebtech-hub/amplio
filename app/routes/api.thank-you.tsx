import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getSettings, markBlockSeen, parseJsonArray } from "../models/settings.server";
import { loadProductCards, normalizeShop } from "../lib/shopify-data.server";
import { withDebug } from "../lib/debug-log.server";
import { sendKlaviyoEvent } from "../lib/klaviyo.server";
import { notifyMerchant } from "../lib/notify.server";

/**
 * Backend for the thank-you page extension (purchase.thank-you.block.render).
 * GET  ?orderId=gid://shopify/OrderIdentity/...  → widget config
 * POST { orderId, answer }                        → save survey answer
 */
export const loader = withDebug("thank-you:loader", async ({ request }: LoaderFunctionArgs) => {
  const { sessionToken, cors } = await authenticate.public.checkout(request);
  const shop = normalizeShop(sessionToken.dest);
  const orderId = new URL(request.url).searchParams.get("orderId") || "";

  const settings = await getSettings(shop);
  await markBlockSeen(settings, "thankYou");
  // On/off is controlled by adding or removing the block in Customize.

  const [answered, products] = await Promise.all([
    orderId
      ? db.surveyResponse.findUnique({ where: { shop_orderId: { shop, orderId } } })
      : null,
    settings.recommendEnabled
      ? loadProductCards(shop, parseJsonArray(settings.recommendProductIds)).catch(() => [])
      : [],
  ]);

  return cors(
    Response.json({
      enabled: true,
      survey: settings.surveyEnabled
        ? {
            question: settings.surveyQuestion,
            options: parseJsonArray(settings.surveyOptions),
            answered: answered?.answer ?? null,
          }
        : null,
      reward:
        settings.rewardEnabled && settings.rewardCode
          ? {
              heading: settings.rewardHeading,
              code: settings.rewardCode,
              text: settings.rewardText,
            }
          : null,
      recommendations:
        settings.recommendEnabled && products.length
          ? { heading: settings.recommendHeading, products }
          : null,
      trackingUrl: settings.trackingEnabled ? `https://${shop}/apps/track` : null,
    }),
  );
});

export const action = withDebug("thank-you:action", async ({ request }: ActionFunctionArgs) => {
  const { sessionToken, cors } = await authenticate.public.checkout(request);
  const shop = normalizeShop(sessionToken.dest);
  const body = (await request.json().catch(() => ({}))) as {
    orderId?: string;
    answer?: string;
  };

  const answer = String(body.answer ?? "").trim().slice(0, 200);
  const orderId = String(body.orderId ?? "").slice(0, 200);
  if (!answer || !orderId) {
    return cors(Response.json({ ok: false, error: "Missing answer" }, { status: 400 }));
  }

  await db.surveyResponse.upsert({
    where: { shop_orderId: { shop, orderId } },
    update: { answer },
    create: { shop, orderId, answer },
  });
  void notifyMerchant(
    shop,
    "survey",
    `Order ${orderId.split("/").pop()}: the customer answered the post-purchase survey: ${answer}`,
  );
  void sendKlaviyoEvent(shop, "SURVEY_ANSWERED", {
    orderId,
    properties: { order_id: orderId, question: "Post-purchase survey", answer, page: "thank_you" },
    uniqueId: `${orderId}:survey:${answer}`,
  });
  return cors(Response.json({ ok: true }));
});
