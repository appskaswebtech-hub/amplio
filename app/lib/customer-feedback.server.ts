import db from "../db.server";
import { unauthenticated } from "../shopify.server";
import type { ShopSettings } from "@prisma/client";
import type { CustomerOrder } from "./order-edit.server";
import {
  MESSAGES_PER_DAY,
  cleanRatingInput,
  cleanSupportInput,
  type FeedbackSource,
} from "./customer-feedback";
import { notifyMerchant } from "./notify.server";
import { sendEmail } from "./email.server";

/**
 * Contact-form messages, 1–5 star ratings and cancellation outcomes from the
 * thank-you and order status pages (Analytics: Support messages, NPS Score Impact,
 * Cancellation outcomes by reason).
 */

const DAY = 24 * 60 * 60 * 1000;

/** Saves a customer's message, then emails the store and posts to Slack in the background. */
export async function saveSupportMessage(
  shop: string,
  order: CustomerOrder,
  settings: ShopSettings,
  raw: { message?: unknown; email?: unknown; context?: unknown },
  source: FeedbackSource,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const input = cleanSupportInput(raw);
  if (!input.ok) return input;
  const recent = await db.supportMessage.count({
    where: { shop, orderId: order.id, createdAt: { gte: new Date(Date.now() - DAY) } },
  });
  if (recent >= MESSAGES_PER_DAY)
    return { ok: false, error: "You've sent us several messages already. We'll reply by email as soon as we can." };
  const row = await db.supportMessage.create({
    data: {
      shop,
      orderId: order.id,
      orderName: order.name,
      email: input.email,
      message: input.message,
      context: input.context,
      source,
    },
  });
  // The customer shouldn't wait for email or Slack.
  void deliver(shop, settings, row).catch((e) => console.error("support message delivery failed", e));
  return { ok: true };
}

const CONTEXT_TEXT = { EDIT: "while editing the order", CANCEL: "while cancelling the order", GENERAL: "" } as const;

async function deliver(
  shop: string,
  settings: ShopSettings,
  row: { id: string; orderName: string; email: string; message: string; context: string; source: string },
) {
  const where = row.source === "THANK_YOU" ? "the thank-you page" : "the order status page";
  const when = CONTEXT_TEXT[row.context as keyof typeof CONTEXT_TEXT] ?? "";
  void notifyMerchant(
    shop,
    "support",
    `Order ${row.orderName}: ${row.email} sent a message${when ? ` ${when}` : ""}: ${row.message.slice(0, 600)}`,
  );
  const to = settings.supportInboxEmail.trim() || (await storeEmail(shop));
  if (!to) return;
  const r = await sendEmail({
    to,
    replyTo: row.email,
    subject: `Message from a customer about order ${row.orderName}`,
    text: [
      `${row.email} sent this message from ${where}${when ? ` ${when}` : ""} (order ${row.orderName}):`,
      "",
      row.message,
      "",
      "Reply to this email to answer the customer.",
      "",
      "Sent by Amplio. Turn the contact form off in Amplio → App Blocks → Contact Form.",
    ].join("\n"),
  });
  if (r.ok) await db.supportMessage.update({ where: { id: row.id }, data: { emailed: true } });
  else console.error("support message email failed", r.error);
}

/** The store's customer-facing email (its contact email, else the owner's). */
async function storeEmail(shop: string) {
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(`#graphql
    query SupportStoreEmail { shop { email contactEmail } }`);
  const s = (await res.json()).data?.shop as { email?: string; contactEmail?: string } | undefined;
  return s?.contactEmail || s?.email || "";
}

/** A customer's rating of changing their order: one per order, the latest counts. */
export async function saveRating(
  shop: string,
  order: CustomerOrder,
  raw: { stars?: unknown; comment?: unknown },
  source: FeedbackSource,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const input = cleanRatingInput(raw);
  if (!input.ok) return input;
  await db.editRating.upsert({
    where: { shop_orderId: { shop, orderId: order.id } },
    create: { shop, orderId: order.id, orderName: order.name, stars: input.stars, comment: input.comment, source },
    update: { stars: input.stars, comment: input.comment, source },
  });
  return { ok: true };
}

/** Ask for a rating: the block is on and this order hasn't been rated. */
export async function shouldAskRating(shop: string, settings: ShopSettings, orderId: string) {
  if (!settings.askEditRating) return false;
  return (await db.editRating.count({ where: { shop, orderId } })) === 0;
}

/**
 * How a cancellation went. KEPT: the customer opened the cancel form, then kept the
 * order (once per order and day; the last reason counts). CANCELLED: the order was
 * cancelled; an earlier "kept" for it no longer counts as retained. Never throws.
 */
export async function recordCancelOutcome(
  shop: string,
  order: CustomerOrder,
  outcome: "KEPT" | "CANCELLED",
  rawReason: unknown,
) {
  const reason = String(rawReason ?? "")
    .trim()
    .slice(0, 200);
  try {
    if (outcome === "KEPT") {
      const had = await db.cancelOutcome.findFirst({
        where: { shop, orderId: order.id, outcome: "KEPT", createdAt: { gte: new Date(Date.now() - DAY) } },
        select: { id: true },
      });
      if (had) {
        if (reason) await db.cancelOutcome.update({ where: { id: had.id }, data: { reason } });
        return;
      }
    } else {
      await db.cancelOutcome.deleteMany({ where: { shop, orderId: order.id, outcome: "KEPT" } });
    }
    await db.cancelOutcome.create({
      data: {
        shop,
        orderId: order.id,
        orderName: order.name,
        reason,
        outcome,
        customerId: order.customerId,
        email: order.email,
      },
    });
  } catch (e) {
    console.error("cancel outcome", e);
  }
}
