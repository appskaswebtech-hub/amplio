import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { recentTrackerOn, TRACKER_HANDLE } from "../lib/recent-tracker.server";

/**
 * Strategy editor → Recently Viewed: is the Recently Viewed Tracker app embed
 * on in the live theme? Plus the theme editor link that switches it on.
 *   GET → { on: boolean | null, activateUrl }
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const on = await recentTrackerOn(admin);
  // Shopify's app embed deep link: opens the theme editor with the embed ready to save.
  const activateUrl = `https://${session.shop}/admin/themes/current/editor?context=apps&activateAppId=${encodeURIComponent(
    process.env.SHOPIFY_API_KEY ?? "",
  )}/${TRACKER_HANDLE}`;
  return { on, activateUrl };
};
