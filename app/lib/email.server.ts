import { createTransport } from "nodemailer";

/**
 * Amplio's own outgoing email (customers' support messages to stores, Settings →
 * Contact support to the Amplio team), over one SMTP login from the environment:
 *   SMTP_HOST, SMTP_PORT (587; 465 = TLS from the start), SMTP_USER, SMTP_PASS,
 *   SMTP_FROM (e.g. "Amplio <no-reply@amplioapp.com>"; defaults to SMTP_USER).
 * Never throws: returns { ok: false, error } when email isn't set up or sending fails.
 */

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface Email {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  attachments?: EmailAttachment[];
}

/** Where Settings → Contact support writes to. */
export const supportAddress = () => process.env.SUPPORT_EMAIL || "soren@amplioapp.com";

/** The SMTP login is in the environment. */
export const emailReady = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

let transport: ReturnType<typeof createTransport> | null = null;
function smtp() {
  if (!emailReady()) return null;
  if (!transport) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transport = createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transport;
}

/** No line breaks in headers (subject), so nothing can be injected. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

export async function sendEmail(mail: Email): Promise<{ ok: true } | { ok: false; error: string }> {
  const t = smtp();
  if (!t) return { ok: false, error: "Email isn't set up on the server yet (SMTP settings are missing)." };
  try {
    await t.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: oneLine(mail.to),
      replyTo: mail.replyTo ? oneLine(mail.replyTo) : undefined,
      subject: oneLine(mail.subject).slice(0, 200),
      text: mail.text,
      attachments: mail.attachments,
    });
    return { ok: true };
  } catch (e) {
    console.error("email send failed", e);
    return { ok: false, error: e instanceof Error ? e.message : "The email couldn't be sent." };
  }
}
