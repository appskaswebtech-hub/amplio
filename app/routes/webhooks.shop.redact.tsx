import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

/** GDPR: 48h after uninstall, delete everything stored for the shop. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await authenticate.webhook(request);

  await db.$transaction([
    db.offerEvent.deleteMany({ where: { shop } }),
    db.splitTest.deleteMany({ where: { shop } }),
    db.offer.deleteMany({ where: { shop } }),
    db.surveyResponse.deleteMany({ where: { shop } }),
    db.orderEditLog.deleteMany({ where: { shop } }),
    db.thankYouUpsellEvent.deleteMany({ where: { shop } }),
    db.trackingLookup.deleteMany({ where: { shop } }),
    db.savedBlock.deleteMany({ where: { shop } }),
    db.shopSettings.deleteMany({ where: { shop } }),
    db.session.deleteMany({ where: { shop } }),
  ]);
  return new Response();
};
