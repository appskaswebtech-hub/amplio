/**
 * What customers send from the thank-you and order status pages besides edits:
 * contact-form messages and 1–5 star ratings. Input checks only (client-safe, testable).
 */

export const SUPPORT_CONTEXTS = ["EDIT", "CANCEL", "GENERAL"] as const;
export type SupportContext = (typeof SUPPORT_CONTEXTS)[number];
export type FeedbackSource = "THANK_YOU" | "ORDER_STATUS";

/** Longest message, and how many one order may send in 24 hours. */
export const MAX_MESSAGE = 2000;
export const MESSAGES_PER_DAY = 5;
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

export function cleanSupportInput(raw: { message?: unknown; email?: unknown; context?: unknown }):
  | { ok: true; message: string; email: string; context: SupportContext }
  | { ok: false; error: string } {
  const message = String(raw.message ?? "")
    .replace(/\r\n?/g, "\n")
    .trim();
  const email = String(raw.email ?? "").trim();
  if (message.length < 2) return { ok: false, error: "Write your message first." };
  if (message.length > MAX_MESSAGE) return { ok: false, error: `Keep your message under ${MAX_MESSAGE} characters.` };
  if (email.length > 200 || !EMAIL.test(email)) return { ok: false, error: "Enter a valid email address so we can reply." };
  const context = (SUPPORT_CONTEXTS as readonly string[]).includes(String(raw.context))
    ? (raw.context as SupportContext)
    : "GENERAL";
  return { ok: true, message, email, context };
}

export function cleanRatingInput(raw: { stars?: unknown; comment?: unknown }):
  | { ok: true; stars: number; comment: string }
  | { ok: false; error: string } {
  const stars = Number(raw.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return { ok: false, error: "Choose from 1 to 5 stars." };
  const comment = String(raw.comment ?? "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, 1000);
  return { ok: true, stars, comment };
}
