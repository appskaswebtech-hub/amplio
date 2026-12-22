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
import {
  SettingsCard,
  SettingsHeading,
  SettingsRow,
} from "../components/settings-ui";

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
    contactPhone: s.contactPhone,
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
      contactPhone: str("contactPhone", 40),
    });
    return { ok: true, message: "Contact information saved" };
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
    ? [d.contactName, d.contactPhone, d.contactEmail]
        .filter(Boolean)
        .join(" · ")
    : "Add a contact person";
  const supportText =
    d.supportEmail || d.supportPhone
      ? [d.supportEmail, d.supportPhone].filter(Boolean).join(" · ")
      : "Add support contact";

  return (
    <s-stack gap="base">
      <SettingsHeading>General</SettingsHeading>

      <SettingsCard heading="Contact Information">
        <SettingsRow
          kind="edit"
          icon="store"
          title={d.shopName}
          text={contactText}
          commandFor="contact-modal"
        />
      </SettingsCard>

      <SettingsCard heading="Admin Notifications">
        <SettingsRow
          icon="notification"
          title="Manage Notifications"
          text="Slack messages when customers edit or cancel orders, add upsells or answer surveys."
          href="/app/integrations/slack"
          right={
            d.slackConnected ? <s-badge tone="success">Slack on</s-badge> : null
          }
        />
      </SettingsCard>

      <SettingsCard
        heading="App Standards"
        description="Settings here only affect your Amplio reporting and app experience."
      >
        <s-query-container>
          <s-grid
            gridTemplateColumns="@container (inline-size > 480px) 1fr 1fr, 1fr"
            gap="base"
          >
            <s-text-field label="Currency" value={d.currency} readOnly />
            <s-select label="Language" value="en" disabled>
              <s-option value="en">English</s-option>
            </s-select>
          </s-grid>
        </s-query-container>
        <s-select
          label="Timezone"
          value={d.timeZone}
          disabled
          details={
            now ? `Current time in selected location: ${now}` : undefined
          }
        >
          <s-option value={d.timeZone}>
            {city} ({gmt(d.offset)})
          </s-option>
        </s-select>
      </SettingsCard>

      <SettingsCard heading="Shop Information">
        <SettingsRow
          kind="edit"
          icon="question-circle"
          title="Support Information"
          text={supportText}
          commandFor="support-modal"
        />
      </SettingsCard>

      <SettingsCard heading="Billing">
        <SettingsRow
          kind="static"
          icon="credit-card"
          title="No payment method on file"
          right={
            <>
              <s-badge tone="info">Coming soon</s-badge>
              <s-button disabled>Add card</s-button>
            </>
          }
        />
        <SettingsRow
          icon="cash-dollar"
          title="Overview"
          text="Your plan and trial status."
          href="/app/settings/plan"
        />
      </SettingsCard>

      <EditModal
        id="contact-modal"
        heading="Edit Contact Information"
        intent="contact"
      >
        <s-text color="subdued">
          Contact information will be used for Amplio notifications and
          won&apos;t be shown to customers.
        </s-text>
        <s-query-container>
          <s-grid
            gridTemplateColumns="@container (inline-size > 420px) 1fr 1fr, 1fr"
            gap="base"
          >
            <s-text-field
              name="contactName"
              label="Contact Name"
              defaultValue={d.contactName}
              autocomplete="name"
            />
            <s-text-field
              name="contactPhone"
              label="Contact Phone"
              defaultValue={d.contactPhone}
            />
          </s-grid>
        </s-query-container>
        <s-email-field
          name="contactEmail"
          label="Mail Address"
          defaultValue={d.contactEmail}
          autocomplete="email"
          details="Contact Phone and Email won't be shown to customers."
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
    </s-stack>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
