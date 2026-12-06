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

/** Tells the merchant's Slack channel about a customer edit. Never throws. */
export async function notifyMerchant(shop: string, kind: "edit" | "cancel", text: string) {
  try {
    const s = await getSettings(shop);
    if (!s.slackWebhookUrl) return;
    if (kind === "edit" && !s.notifyOnEdit) return;
    if (kind === "cancel" && !s.notifyOnCancel) return;
    const r = await postToSlack(decryptToken(s.slackWebhookUrl), text);
    if (!r.ok) console.error("slack notify failed", r.error);
  } catch (e) {
    console.error("slack notify failed", e);
  }
}
