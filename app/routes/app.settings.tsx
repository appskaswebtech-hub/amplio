import { useEffect, useRef, useState } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useFetcher, useLoaderData, useLocation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { IconTile } from "../components/ui";
import { AppDialog } from "../components/app-dialog-ui";
import { DIALOG_CSS } from "../components/app-dialog";
import { SUPPORT_LIMITS, formatBytes } from "../lib/support-limits";
import type { action as supportAction, loader as supportLoader } from "./app.support";

// s-button supports inlineSize="fill" at runtime; the React typings omit it.
const FILL = { inlineSize: "fill" } as Record<string, string>;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  return { handle: session.shop.replace(/\.myshopify\.com$/, "") };
};

const NAV = [
  { href: "/app/settings", label: "General", icon: "settings" },
  { href: "/app/settings/post-purchase", label: "Post-Purchase Editing", icon: "edit" },
  { href: "/app/settings/checkout", label: "Checkout", icon: "credit-card" },
  { href: "/app/settings/customize", label: "Customize", icon: "paint-brush-flat" },
  { href: "/app/settings/analytics", label: "Analytics", icon: "check-circle" },
  { href: "/app/settings/address-validation", label: "Address Validation", icon: "location" },
  { href: "/app/settings/plan", label: "Plan", icon: "chevron-right" },
] as const;

const COLUMNS = "@container (inline-size > 760px) 236px 1fr, 1fr";

/** Attachment chips and the drop area, inside the app's own dialog. */
const SUPPORT_CSS = [
  `.sp-drop{border:1px dashed #c9cccf;border-radius:12px;padding:14px;text-align:center;color:#616161;font-size:13px;line-height:20px}`,
  `.sp-drop.over{border-color:#005bd3;background:#f2f7fe}`,
  `.sp-files{display:flex;flex-wrap:wrap;gap:8px}`,
  `.sp-chip{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:4px 4px 4px 10px;border-radius:999px;background:#f1f1f1;font-size:12px;line-height:16px;color:#303030}`,
  `.sp-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px}`,
  `.sp-chip button{all:unset;display:grid;place-items:center;width:20px;height:20px;border-radius:50%;cursor:pointer}`,
  `.sp-chip button:hover{background:#e3e3e3}`,
  `.sp-fields{display:grid;gap:12px}`,
].join("");

const DIALOG_ID = "support-dialog";

/** Settings → Contact support: write to the Amplio team, with images or files attached. */
function ContactSupport() {
  const shopify = useAppBridge();
  const info = useFetcher<typeof supportLoader>();
  const send = useFetcher<typeof supportAction>();
  const imageInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // The reply address starts as the store's email until the merchant types their own.
  const [typedEmail, setTypedEmail] = useState<string | null>(null);
  const email = typedEmail ?? info.data?.email ?? "";
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [over, setOver] = useState(false);

  // A new answer from the server: after a successful send, start a fresh message.
  const [answered, setAnswered] = useState(send.data);
  if (send.data !== answered) {
    setAnswered(send.data);
    if (send.data?.ok) {
      setSubject("");
      setMessage("");
      setFiles([]);
      setNote("");
    }
  }
  const problem = note || (send.data && !send.data.ok ? send.data.message : "");

  // Sent: confirm and close the dialog.
  useEffect(() => {
    if (!send.data?.ok) return;
    shopify.toast.show(send.data.message);
    (document.getElementById(DIALOG_ID) as HTMLDialogElement | null)?.close();
  }, [send.data, shopify]);

  const open = () => {
    setNote("");
    if (info.state === "idle" && !info.data) info.load("/app/support");
    (document.getElementById(DIALOG_ID) as HTMLDialogElement | null)?.showModal();
  };

  /** Adds files within the limits (count, size per file, total). */
  const add = (picked: FileList | null) => {
    if (!picked?.length) return;
    let next = [...files];
    let warning = "";
    for (const f of Array.from(picked)) {
      if (next.length >= SUPPORT_LIMITS.files) {
        warning = `You can attach up to ${SUPPORT_LIMITS.files} files.`;
        break;
      }
      if (f.size > SUPPORT_LIMITS.fileBytes) {
        warning = `${f.name} is larger than 10 MB.`;
        continue;
      }
      if (next.reduce((n, x) => n + x.size, 0) + f.size > SUPPORT_LIMITS.totalBytes) {
        warning = "Attachments can be up to 20 MB in total.";
        continue;
      }
      if (!next.some((x) => x.name === f.name && x.size === f.size)) next = [...next, f];
    }
    setFiles(next);
    setNote(warning);
  };

  const submit = () => {
    setNote("");
    const fd = new FormData();
    fd.set("email", email);
    fd.set("subject", subject);
    fd.set("message", message);
    for (const f of files) fd.append("files", f, f.name);
    send.submit(fd, { method: "post", action: "/app/support", encType: "multipart/form-data" });
  };

  const sending = send.state !== "idle";
  const ready = info.data ? info.data.ready : true;
  const canSend = !sending && ready && !!email.trim() && !!subject.trim() && message.trim().length >= 2;

  return (
    <>
      <s-button variant="primary" {...FILL} onClick={open}>
        Contact support
      </s-button>
      <AppDialog
        id={DIALOG_ID}
        heading="Contact support"
        footer={
          <>
            <button type="button" className="ap-btn" onClick={() => (document.getElementById(DIALOG_ID) as HTMLDialogElement | null)?.close()}>
              Cancel
            </button>
            <button type="button" className="ap-btn primary" disabled={!canSend} onClick={submit}>
              {sending ? "Sending…" : "Send"}
            </button>
          </>
        }
      >
        <div className="sp-fields">
          <s-text color="subdued">Write to the Amplio team. We usually reply within one business day.</s-text>
          {!ready ? (
            <s-banner tone="warning">Email isn&apos;t set up on the server yet, so messages can&apos;t be sent from here.</s-banner>
          ) : null}
          {problem ? <s-banner tone="critical">{problem}</s-banner> : null}
          <s-email-field
            label="Your email"
            value={email}
            onInput={(e) => setTypedEmail(e.currentTarget.value)}
          />
          <s-text-field
            label="Subject"
            maxLength={150}
            value={subject}
            onInput={(e) => setSubject(e.currentTarget.value)}
          />
          <s-text-area
            label="Message"
            rows={6}
            value={message}
            onInput={(e) => setMessage(e.currentTarget.value)}
          />
          {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
          <div
            className={`sp-drop${over ? " over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              add(e.dataTransfer.files);
            }}
          >
            <s-stack gap="small-200" alignItems="center">
              <span>Drag files here, or</span>
              <s-stack direction="inline" gap="small" justifyContent="center">
                <s-button icon="image" onClick={() => imageInput.current?.click()}>
                  Add image
                </s-button>
                <s-button icon="attachment" onClick={() => fileInput.current?.click()}>
                  Add file
                </s-button>
              </s-stack>
              <span>Up to {SUPPORT_LIMITS.files} files, 10 MB each, 20 MB in total.</span>
            </s-stack>
            <input
              ref={imageInput}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                add(e.currentTarget.files);
                e.currentTarget.value = "";
              }}
            />
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                add(e.currentTarget.files);
                e.currentTarget.value = "";
              }}
            />
          </div>
          {files.length ? (
            <div className="sp-files">
              {files.map((f, i) => (
                <span key={`${f.name}-${f.size}`} className="sp-chip" title={f.name}>
                  <span>
                    {f.name} · {formatBytes(f.size)}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => setFiles((all) => all.filter((_, j) => j !== i))}
                  >
                    <s-icon type="x" size="small" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </AppDialog>
    </>
  );
}

export default function SettingsLayout() {
  const { handle } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  const current = (href: string) =>
    href === "/app/settings"
      ? pathname === "/app/settings" || pathname === "/app/settings/" || pathname.startsWith("/app/settings/notifications")
      : pathname.startsWith(href);

  return (
    <s-page inlineSize="base">
      <style>{DIALOG_CSS + SUPPORT_CSS}</style>
      <s-link slot="breadcrumb-actions" href="/app">
        Home
      </s-link>
      <s-query-container>
        <s-grid gridTemplateColumns={COLUMNS} gap="large" alignItems="start">
          <s-section accessibilityLabel="Settings menu" padding="base">
            <s-stack gap="small">
              <s-stack gap="none">
                <s-heading>Settings</s-heading>
                <s-text color="subdued">{handle}</s-text>
              </s-stack>
              <s-divider />
              <s-stack gap="small-500">
                {NAV.map((n) => (
                  <s-clickable
                    key={n.href}
                    href={n.href}
                    padding="small"
                    borderRadius="base"
                    background={current(n.href) ? "subdued" : undefined}
                    accessibilityLabel={n.label}
                  >
                    <s-grid gridTemplateColumns="auto minmax(0, 1fr) auto" gap="small" alignItems="center">
                      <IconTile icon={n.icon} tone={current(n.href) ? "accent" : "neutral"} />
                      <s-text type={current(n.href) ? "strong" : undefined}>{n.label}</s-text>
                      <s-icon type="chevron-right" tone="neutral" />
                    </s-grid>
                  </s-clickable>
                ))}
              </s-stack>
              <ContactSupport />
            </s-stack>
          </s-section>
          <Outlet />
        </s-grid>
      </s-query-container>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
