import {
  GeneralIcon,
  GeneralCard,
  GeneralRow,
  GENERAL_STYLE,
} from "../components/settings-theme";
import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [s, res] = await Promise.all([
    getSettings(session.shop),
    admin.graphql(`#graphql
      query SettingsGeneralShop { shop { name currencyCode ianaTimezone timezoneOffset } }`),
  ]);
  const shop = (await res.json()).data?.shop;
  return {
    shopName: (shop?.name as string) || session.shop,
    currency: (shop?.currencyCode as string) || "USD",
    timeZone: (shop?.ianaTimezone as string) || "UTC",
    offset: (shop?.timezoneOffset as string) || "+0000",
    contactName: s.contactName,
    contactEmail: s.contactEmail,
    supportEmail: s.supportEmail,
    supportPhone: s.supportPhone,
    slackConnected: !!s.slackWebhookUrl,
  };
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const str = (k: string, max = 120) =>
    String(fd.get(k) ?? "")
      .trim()
      .slice(0, max);
  const intent = fd.get("intent");

  if (intent === "contact") {
    const email = str("contactEmail");
    if (email && !EMAIL_RE.test(email))
      return { ok: false, message: "Enter a valid email address" };
    await updateSettings(session.shop, {
      contactName: str("contactName"),
      contactEmail: email,
    });
    return { ok: true, message: "Contact person saved" };
  }
  if (intent === "support") {
    const email = str("supportEmail");
    if (email && !EMAIL_RE.test(email))
      return { ok: false, message: "Enter a valid email address" };
    await updateSettings(session.shop, {
      supportEmail: email,
      supportPhone: str("supportPhone", 40),
    });
    return { ok: true, message: "Support information saved" };
  }
  return { ok: false, message: "Unknown action" };
};

/** "+0100" → "GMT+01:00". */
const gmt = (offset: string) => `GMT${offset.slice(0, 3)}:${offset.slice(3)}`;

function EditModal({
  id,
  heading,
  intent,
  children,
}: {
  id: string;
  heading: string;
  intent: string;
  children: React.ReactNode;
}) {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const saving = fetcher.state !== "idle";

  useEffect(() => {
    if (!fetcher.data) return;
    shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
    if (fetcher.data.ok)
      (
        document.getElementById(id) as
          (HTMLElement & { hideOverlay?: () => void }) | null
      )?.hideOverlay?.();
  }, [fetcher.data, id, shopify]);

  function save() {
    const formEl = document.getElementById(
      `${id}-form`,
    ) as HTMLFormElement | null;
    const fd = formEl ? new FormData(formEl) : new FormData();
    fd.set("intent", intent);
    fetcher.submit(fd, { method: "post" });
  }

  return (
    <s-modal id={id} heading={heading}>
      <form
        id={`${id}-form`}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <s-stack gap="base">{children}</s-stack>
      </form>
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={save}
        {...(saving ? { loading: true } : {})}
      >
        Save
      </s-button>
      <s-button slot="secondary-actions" commandFor={id} command="--hide">
        Cancel
      </s-button>
    </s-modal>
  );
}

export default function SettingsGeneral() {
  const d = useLoaderData<typeof loader>();
  // Clock for "Current time in selected location", set after mount (no Date in render).
  const [now, setNow] = useState<string>("");
  useEffect(() => {
    const tick = () =>
      setNow(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: d.timeZone,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          timeZoneName: "short",
        }).format(new Date()),
      );
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [d.timeZone]);

  const city = d.timeZone.split("/").pop()?.replace(/_/g, " ") ?? d.timeZone;
  const contactText = d.contactName
    ? [d.contactName, d.contactEmail].filter(Boolean).join(" · ")
    : "Add a contact person";
  const supportText =
    d.supportEmail || d.supportPhone
      ? [d.supportEmail, d.supportPhone].filter(Boolean).join(" · ")
      : "Add support contact";

  return (
    <div className="gs-page">
      <style>{GENERAL_STYLE}</style>
      <svg
        className="gs-wave"
        viewBox="0 0 900 140"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M-20 140C246 132 285 59 410 86S575 67 671 10 795-13 920-20V140Z"
          fill="#bac6ff"
          opacity=".75"
        />
        <path
          d="M-20 140C346 138 340 96 473 112S695 55 920 47V140Z"
          fill="#dfe5ff"
          opacity=".75"
        />
      </svg>
      <header className="gs-heading">
        <span className="gs-logo">
          <GeneralIcon name="settings" />
        </span>
        <h1>General</h1>
      </header>
      <GeneralCard heading="Contact Information">
        <GeneralRow
          kind="edit"
          icon="store"
          title={d.shopName}
          text={contactText}
          commandFor="contact-modal"
        />
      </GeneralCard>
      <GeneralCard heading="Admin Notifications">
        <GeneralRow
          icon="notification"
          title="Manage Notifications"
          text="Slack and Klaviyo integrations for merchant notifications."
          href="/app/settings/notifications"
          right={
            d.slackConnected ? <s-badge tone="success">Slack on</s-badge> : null
          }
        />
      </GeneralCard>
      <GeneralCard
        heading="App Standards"
        description="Settings here only affect your Amplio reporting and app experience."
      >
        <div className="gs-standard-fields">
          <label className="gs-standard-row">
            <span>Currency</span>
            <span className="gs-standard-control">
              <GeneralIcon name="currency" />
              <input aria-label="Currency" value={d.currency} readOnly />
            </span>
          </label>
          <label className="gs-standard-row">
            <span>Language</span>
            <span className="gs-standard-control">
              <GeneralIcon name="language" />
              <select aria-label="Language" value="en" disabled>
                <option value="en">English</option>
              </select>
            </span>
          </label>
          <label className="gs-standard-row">
            <span>Timezone</span>
            <span className="gs-standard-control">
              <GeneralIcon name="clock" />
              <select aria-label="Timezone" value={d.timeZone} disabled>
                <option value={d.timeZone}>
                  {city} ({gmt(d.offset)})
                </option>
              </select>
            </span>
          </label>
        </div>
        {now ? (
          <p className="gs-current-time">
            <GeneralIcon name="info" />
            <span>
              Current time in selected location: <strong>{now}</strong>
            </span>
          </p>
        ) : null}
      </GeneralCard>
      <GeneralCard heading="Shop Information">
        <GeneralRow
          kind="edit"
          icon="question-circle"
          title="Support Information"
          text={supportText}
          commandFor="support-modal"
        />
      </GeneralCard>
      <GeneralCard heading="Billing">
        <GeneralRow
          kind="static"
          icon="credit-card"
          title="No payment method on file"
          right={
            <>
              <span className="gs-coming">Coming soon</span>
              <button type="button" className="gs-add-card" disabled>
                Add card
              </button>
            </>
          }
        />
        <GeneralRow
          icon="cash-dollar"
          title="Overview"
          text="Your plan and trial status."
          href="/app/settings/plan"
        />
      </GeneralCard>

      <EditModal id="contact-modal" heading="Contact person" intent="contact">
        <s-text color="subdued">
          Who we contact about your store. Not shown to customers.
        </s-text>
        <s-text-field
          name="contactName"
          label="Name"
          defaultValue={d.contactName}
          autocomplete="name"
        />
        <s-email-field
          name="contactEmail"
          label="Email"
          defaultValue={d.contactEmail}
          autocomplete="email"
        />
      </EditModal>

      <EditModal
        id="support-modal"
        heading="Support information"
        intent="support"
      >
        <s-text color="subdued">
          Where customers can reach you when they can&apos;t change an order
          themselves.
        </s-text>
        <s-email-field
          name="supportEmail"
          label="Support email"
          defaultValue={d.supportEmail}
          autocomplete="email"
        />
        <s-text-field
          name="supportPhone"
          label="Support phone"
          defaultValue={d.supportPhone}
        />
      </EditModal>
    </div>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
