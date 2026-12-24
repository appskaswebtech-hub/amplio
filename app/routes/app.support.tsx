import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { emailReady, sendEmail, supportAddress } from "../lib/email.server";
import { SUPPORT_LIMITS } from "../lib/support-limits";

/**
 * Settings → Contact support: the merchant writes to the Amplio team (SUPPORT_EMAIL,
 * soren@amplioapp.com by default) with optional attachments.
 *   GET  → { email, ready }   the store's email to prefill, and whether email is set up
 *   POST multipart { email, subject, message, files[] } → { ok, message }
 */

const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const res = await admin.graphql(`#graphql
    query SupportDialogShop { shop { email } }`);
  const email = ((await res.json()).data?.shop?.email as string | undefined) ?? "";
  return { email, ready: emailReady() };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const from = String(fd.get("email") ?? "").trim();
  const subject = String(fd.get("subject") ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 150);
  const message = String(fd.get("message") ?? "").trim();
  if (!EMAIL_RE.test(from)) return { ok: false, message: "Enter the email address we should reply to" };
  if (!subject) return { ok: false, message: "Add a subject" };
  if (message.length < 2) return { ok: false, message: "Write your message" };
  if (message.length > 10_000) return { ok: false, message: "Keep the message under 10,000 characters" };

  const files = fd
    .getAll("files")
    .filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f && f.size > 0);
  if (files.length > SUPPORT_LIMITS.files) return { ok: false, message: `Attach up to ${SUPPORT_LIMITS.files} files` };
  if (files.some((f) => f.size > SUPPORT_LIMITS.fileBytes))
    return { ok: false, message: "Each file can be up to 10 MB" };
  if (files.reduce((n, f) => n + f.size, 0) > SUPPORT_LIMITS.totalBytes)
    return { ok: false, message: "Attachments can be up to 20 MB in total" };

  const attachments = await Promise.all(
    files.map(async (f) => ({
      filename: f.name.replace(/[\r\n"\\/]/g, "").slice(0, 120) || "attachment",
      content: Buffer.from(await f.arrayBuffer()),
      contentType: f.type || undefined,
    })),
  );
  const r = await sendEmail({
    to: supportAddress(),
    replyTo: from,
    subject: `[Amplio support] ${subject} (${session.shop})`,
    text: [
      `From: ${from}`,
      `Store: ${session.shop}`,
      attachments.length ? `Attachments: ${attachments.map((a) => a.filename).join(", ")}` : "",
      "",
      message,
    ]
      .filter((l, i) => l || i > 2)
      .join("\n"),
    attachments,
  });
  return r.ok ? { ok: true, message: "Message sent. We'll reply by email." } : { ok: false, message: r.error };
};
