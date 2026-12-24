import { getSettings } from "../models/settings.server";
import { decryptToken } from "./webshipper.server";

/** Only Slack incoming-webhook URLs are accepted (Settings → Admin Notifications). */
export const SLACK_URL_RE = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+$/;

export async function postToSlack(url: string, text: string) {
  if (!SLACK_URL_RE.test(url)) return { ok: false as const, error: "Not a Slack webhook URL" };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok ? { ok: true as const } : { ok: false as const, error: `Slack answered ${res.status}` };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Request failed" };
  }
}

/** "Order #1001: the customer added X from strategy "Y" - AED 49.00 awaiting payment." */
export function upsellSlackText(
  orderName: string,
  added: string,
  opts: { strategy?: string; amountDue?: number; currency?: string },
) {
  const due =
    opts.amountDue && opts.amountDue > 0
      ? ` - ${new Intl.NumberFormat("en", { style: "currency", currency: opts.currency || "USD" }).format(opts.amountDue)} awaiting payment`
      : "";
  const from = opts.strategy ? ` from strategy "${opts.strategy}"` : "";
  return `Order ${orderName}: the customer added ${added || "products"}${from}${due}.`;
}

/** The Slack events (Integrations → Slack → Events). */
export type SlackEvent = "edit" | "cancel" | "upsell" | "survey" | "support";

/**
 * Tells the merchant's Slack channel about a customer action, when a webhook is saved,
 * Slack is enabled and that event is ticked. Never throws.
 */
export async function notifyMerchant(shop: string, kind: SlackEvent, text: string) {
  try {
    const s = await getSettings(shop);
    if (!s.slackWebhookUrl || !s.slackEnabled) return;
    const ticked = {
      edit: s.notifyOnEdit,
      cancel: s.notifyOnCancel,
      upsell: s.notifyOnUpsell,
      survey: s.notifyOnSurvey,
      support: s.notifyOnSupport,
    }[kind];
    if (!ticked) return;
    const r = await postToSlack(decryptToken(s.slackWebhookUrl), text);
    if (!r.ok) console.error("slack notify failed", r.error);
  } catch (e) {
    console.error("slack notify failed", e);
  }
}
