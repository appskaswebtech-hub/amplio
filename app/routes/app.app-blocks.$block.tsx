import { useEffect, type ReactNode } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { form, getSettings, updateSettings } from "../models/settings.server";
import { syncUpsellDiscount } from "../lib/thank-you-upsell.server";
import { blockByKey } from "../lib/app-blocks";
import { PageTitle, Card } from "../components/ui";

/** Page copy per block: subtitle, section title/text, and the main toggle. */
const COPY: Record<string, { subtitle: string; section: string; sectionText: string; toggle: string; toggleText: string }> = {
  "upsell-grid": {
    subtitle: "Configure the grid upsell block for your customers.",
    section: "Grid Upsell Display",
    sectionText: "Show upsell products in a grid layout on the thank-you and order status pages.",
    toggle: "Enable upsell products grid",
    toggleText: "When enabled, customers will see a grid of recommended products they can add to their order after checkout.",
  },
  "upsell-list": {
    subtitle: "Configure the list upsell block for your customers.",
    section: "List Upsell Display",
    sectionText: "Show upsell products in a list layout on the thank-you and order status pages.",
    toggle: "Enable upsell products list",
    toggleText: "When enabled, customers will see a list of recommended products they can add to their order after checkout.",
  },
  contact: {
    subtitle: "Configure contact information editing for your customers.",
    section: "Contact Information",
    sectionText: "Let customers provide you with a different email or phone to receive shipping updates.",
    toggle: "Allow customers to edit their contact information",
    toggleText: "When enabled, customers can update their email or phone number from the thank-you page and customer account.",
  },
  address: {
    subtitle: "Configure shipping address editing for your customers.",
    section: "Address Editing",
    sectionText: "Allow customers to edit their shipping address after placing an order.",
    toggle: "Allow customers to edit their shipping address",
    toggleText: "When enabled, customers can update their shipping address from the thank-you page and customer account.",
  },
  quantities: {
    subtitle: "Configure quantity editing for your customers.",
    section: "Quantity Edits",
    sectionText: "Let customers increase or decrease product quantities in their order.",
    toggle: "Allow customers to change product quantities",
    toggleText: "When enabled, customers can adjust quantities of items in their order from the thank-you page and customer account.",
  },
  options: {
    subtitle: "Configure product option swapping for your customers.",
    section: "Product Options",
    sectionText: "Let customers swap size, color, or other options.",
    toggle: "Allow customers to change product options",
    toggleText:
      "When enabled, customers can swap size, color, or other options for items in their order from the thank-you and order status pages.",
  },
  discount: {
    subtitle: "Configure the forgotten-discount-code recovery flow.",
    section: "Forgotten discount code",
    sectionText:
      "When enabled, the post-purchase surfaces invite a customer who missed a code at checkout to enter it. If the code is valid and legitimately applies to their order, they receive the equivalent credit.",
    toggle: "Enable forgotten-discount-code recovery",
    toggleText:
      "This flow is off by default because it pays out real credit. Set sensible caps and an exclusion list below before turning it on.",
  },
  cancel: {
    subtitle: "Configure self-service order cancellation.",
    section: "Order Cancellation",
    sectionText: "Allow customers to cancel their order and receive a full refund.",
    toggle: "Allow customers to cancel their order",
    toggleText:
      "When enabled, customers can cancel unfulfilled orders from the thank-you page and order status page. Cancellation is irreversible and triggers a full refund.",
  },
  pickup: {
    subtitle: "Configure pickup point changes for your customers.",
    section: "Pickup Point",
    sectionText: "Let customers move a parcel-shop order to another parcel shop.",
    toggle: "Allow customers to change their pickup point",
    toggleText: "Needs a Webshipper connection (Integrations → Webshipper). Off until you turn it on.",
  },
  "contact-us": {
    subtitle: "Let customers write to you while they edit or cancel an order.",
    section: "Contact Form",
    sectionText:
      "A short form (message and email) on the thank-you and order status pages, also offered in the cancellation flow and when an order can no longer be changed.",
    toggle: "Show the contact form",
    toggleText:
      "Messages are emailed to you (reply straight to the customer), posted to Slack when it's connected, and listed in Analytics → Support messages.",
  },
  rating: {
    subtitle: "Ask customers how easy it was to change their order.",
    section: "Rating After Edits",
    sectionText: "After a customer changes or cancels their order, they can rate it from 1 to 5 stars and add a comment.",
    toggle: "Ask for a rating after an edit",
    toggleText: "Asked once per order. Ratings and comments show in Analytics → NPS Score Impact.",
  },
  invoice: {
    subtitle: "Let customers download an invoice for their order.",
    section: "Invoice Download",
    sectionText:
      "A \"Download invoice\" button on the order status page opens a printable invoice the customer can print or save as a PDF.",
    toggle: "Show the Download invoice button",
    toggleText:
      "The invoice uses your store name and address from Shopify (Settings → Store details) plus the company details below. Downloads show in Analytics → Invoice Downloads.",
  },
};

const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const block = blockByKey(params.block ?? "");
  if (!block) throw new Response("Block not found", { status: 404 });
  const s = await getSettings(session.shop);

  const res = await admin.graphql(`#graphql
    query BlockShop { shop { currencyCode } }`);
  const { data } = await res.json();

  return {
    block,
    enabled: Boolean(s[block.field]),
    currency: (data?.shop?.currencyCode as string) || "USD",
    settings: {
      tyUpsellCompact: s.tyUpsellCompact,
      tyUpsellFillBestSellers: s.tyUpsellFillBestSellers,
      discountMaxCredit: s.discountMaxCredit,
      discountMaxPercent: s.discountMaxPercent,
      discountExcludedCodes: s.discountExcludedCodes,
      discountRefundMethod: s.discountRefundMethod,
      cancelGiftCardBonus: s.cancelGiftCardBonus,
      supportInboxEmail: s.supportInboxEmail,
      invoiceCompanyNumber: s.invoiceCompanyNumber,
      invoiceFooter: s.invoiceFooter,
    },
    webshipperConnected: !!s.webshipperToken && !!s.webshipperAccount,
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const block = blockByKey(params.block ?? "");
  if (!block) return { ok: false, message: "Unknown block" };
  const fd = await request.formData();
  const data: Record<string, unknown> = { [block.field]: form.bool(fd, "enabled") };
  if (block.key === "upsell-grid") {
    data.tyUpsellCompact = form.bool(fd, "tyUpsellCompact");
    data.tyUpsellFillBestSellers = form.bool(fd, "tyUpsellFillBestSellers");
    // Products are no longer hand-picked (the grid shows strategy products and best
    // sellers). Clearing old picks also removes their discount code below.
    data.tyUpsellProductIds = "[]";
  }
  if (block.key === "discount") {
    const credit = optionalNumber(fd, "discountMaxCredit");
    const percent = optionalNumber(fd, "discountMaxPercent");
    if (credit !== null && credit < 0) return { ok: false, message: "Max credit can't be negative" };
    if (percent !== null && (percent < 0 || percent > 100)) return { ok: false, message: "Max percent must be 0–100" };
    data.discountMaxCredit = credit;
    data.discountMaxPercent = percent === null ? null : Math.round(percent);
    data.discountExcludedCodes = form
      .str(fd, "discountExcludedCodes")
      .split(/\r?\n/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean)
      .filter((c, i, all) => all.indexOf(c) === i)
      .slice(0, 500)
      .join("\n");
    data.discountRefundMethod = fd.get("discountRefundMethod") === "ORIGINAL_PAYMENT" ? "ORIGINAL_PAYMENT" : "STORE_CREDIT";
  }
  if (block.key === "cancel") {
    // Stored in minor units (5000 = 50.00), as entered on the page.
    const bonus = optionalNumber(fd, "cancelGiftCardBonus");
    if (bonus !== null && (bonus < 0 || !Number.isInteger(bonus)))
      return { ok: false, message: "Enter the bonus as a whole number in minor units, e.g. 5000" };
    data.cancelGiftCardBonus = bonus;
  }
  if (block.key === "contact-us") {
    const inbox = form.str(fd, "supportInboxEmail").trim();
    if (inbox && !EMAIL_RE.test(inbox)) return { ok: false, message: "Enter a valid email address, or leave it empty" };
    data.supportInboxEmail = inbox.slice(0, 200);
  }
  if (block.key === "invoice") {
    data.invoiceCompanyNumber = form.str(fd, "invoiceCompanyNumber").trim().slice(0, 100);
    data.invoiceFooter = form.str(fd, "invoiceFooter").trim().slice(0, 1000);
  }
  const settings = await updateSettings(shop, data);

  // The grid upsell owns a discount code: create/remove it with the block.
  if (block.key === "upsell-grid") {
    const r = await syncUpsellDiscount(admin, settings);
    if (!r.ok) return { ok: false, message: `Saved, but the discount failed: ${r.error}` };
  }
  return { ok: true, message: "Block saved" };
};

/** Empty field → null ("no cap"), otherwise a number. */
function optionalNumber(fd: FormData, key: string) {
  const raw = String(fd.get(key) ?? "")
    .trim()
    .replace(",", ".");
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** "DKK" → "kr.", "USD" → "$" (falls back to the code). */
function currencySymbol(code: string) {
  try {
    return (
      new Intl.NumberFormat(undefined, { style: "currency", currency: code, currencyDisplay: "narrowSymbol" })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value ?? code
    );
  } catch {
    return code;
  }
}

const ANNOTATED = "@container (inline-size > 720px) 1fr 1.9fr, 1fr";

/** Left: title + help text. Right: a card with the settings. */
function Annotated({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <s-query-container>
      <s-grid gridTemplateColumns={ANNOTATED} gap="base" alignItems="start">
        <s-stack gap="small-200">
          <s-heading>{title}</s-heading>
          <s-text color="subdued">{text}</s-text>
        </s-stack>
        <Card padding={16}>{children}</Card>
      </s-grid>
    </s-query-container>
  );
}

/** One setting: bold label + explanation on the left, control on the right. */
function SettingRow({
  name,
  label,
  help,
  checked,
  control,
}: {
  name: string;
  label: string;
  help: ReactNode;
  checked: boolean;
  control: "checkbox" | "switch" | "checkbox-left";
}) {
  if (control === "checkbox-left") {
    return (
      <s-checkbox name={name} value="true" label={label} details={typeof help === "string" ? help : undefined} defaultChecked={checked} />
    );
  }
  return (
    <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="large" alignItems="center">
      <s-stack gap="small-200">
        <s-text type="strong">{label}</s-text>
        <s-text color="subdued">{help}</s-text>
      </s-stack>
      {control === "checkbox" ? (
        <s-checkbox name={name} value="true" accessibilityLabel={label} defaultChecked={checked} />
      ) : (
        <s-switch name={name} value="true" label={label} labelAccessibilityVisibility="exclusive" defaultChecked={checked} />
      )}
    </s-grid>
  );
}

export default function EditBlock() {
  const { block, enabled, currency, settings: s, webshipperConnected } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();

  const navigation = useNavigation();
  const shopify = useAppBridge();
  const copy = COPY[block.key];

  useEffect(() => {
    const d = actionData;
    if (d?.message) shopify.toast.show(d.message, { isError: !d.ok });
  }, [actionData, shopify]);

  return (
    <s-page heading={block.title}>
      <s-link slot="breadcrumb-actions" href="/app/app-blocks">
        App Blocks
      </s-link>

      <s-stack gap="large-200">
        <PageTitle title={block.title} subtitle={copy.subtitle} />

        <Form method="post" data-save-bar data-discard-confirmation>
          <s-stack gap="large-200">
            <Annotated title={copy.section} text={copy.sectionText}>
              <SettingRow
                name="enabled"
                label={copy.toggle}
                help={copy.toggleText}
                checked={enabled}
                control={block.key === "discount" ? "checkbox-left" : ["upsell-grid", "cancel"].includes(block.key) ? "checkbox" : "switch"}
              />
            </Annotated>

            {block.key === "upsell-grid" ? (
              <>
                <Annotated title="Card Layout" text="Control the visual layout of upsell product cards.">
                  <SettingRow
                    name="tyUpsellCompact"
                    label="Compact card spacing"
                    help="Remove extra spacing between the price and quantity selector. Best for stores where product titles are similar in length."
                    checked={s.tyUpsellCompact}
                    control="checkbox"
                  />
                </Annotated>

                <Annotated title="Which products appear" text="Choose whether the app may fill empty slots on its own.">
                  <SettingRow
                    name="tyUpsellFillBestSellers"
                    label="Fill empty slots with best sellers"
                    help={
                      <>
                        On by default. When a strategy doesn&apos;t produce enough cards, the app tops the grid up with your best sellers.
                        Turn this off and the grid shows your strategies&apos; own products only — an order no strategy matches will then
                        show no cards at all. Note: the block&apos;s customer <em>search</em> box always searches your full catalogue — this
                        setting does not change that.
                      </>
                    }
                    checked={s.tyUpsellFillBestSellers}
                    control="checkbox"
                  />
                </Annotated>
              </>
            ) : null}

            {block.key === "discount" ? (
              <>
                <Annotated
                  title="Credit caps"
                  text="Limit how much credit a single order can receive. Both caps apply together - the lower of the two wins. Leave a field blank to skip that cap."
                >
                  <s-stack gap="base">
                    <s-number-field
                      name="discountMaxCredit"
                      label={`Max credit value (${currencySymbol(currency)})`}
                      placeholder="No cap"
                      min={0}
                      step={1}
                      defaultValue={s.discountMaxCredit === null ? "" : String(s.discountMaxCredit)}
                      details={`The most credit any one order can receive, in ${currency}. Leave blank for no absolute cap.`}
                    />
                    <s-number-field
                      name="discountMaxPercent"
                      label="Max percent of order"
                      placeholder="No cap"
                      min={0}
                      max={100}
                      step={1}
                      defaultValue={s.discountMaxPercent === null ? "" : String(s.discountMaxPercent)}
                      details="Credit is capped at this percent of the order subtotal (0-100). Leave blank for no percent cap."
                    />
                  </s-stack>
                </Annotated>

                <Annotated
                  title="Excluded codes"
                  text="Codes that should never be honored through this post-purchase flow - staff discounts, influencer codes, internal/test codes. One code per line."
                >
                  <s-stack gap="base">
                    <s-banner tone="info">
                      Any active code a customer enters will be honored if it legitimately applies to their order - except the codes you
                      list here. Put staff, influencer, and internal codes in this list so they can&apos;t be claimed after checkout.
                    </s-banner>
                    <s-text-area
                      name="discountExcludedCodes"
                      label="Excluded codes"
                      labelAccessibilityVisibility="exclusive"
                      rows={5}
                      placeholder={"STAFF20\nINFLUENCER\nINTERNAL-TEST"}
                      defaultValue={s.discountExcludedCodes}
                      details="One code per line. Codes are matched case-insensitively, so capitalization doesn't matter."
                    />
                  </s-stack>
                </Annotated>

                <Annotated
                  title="Default refund method"
                  text="How the credit is delivered to the customer when their forgotten code is approved."
                >
                  <s-choice-list
                    name="discountRefundMethod"
                    label="Refund method"
                    labelAccessibilityVisibility="exclusive"
                    values={[s.discountRefundMethod]}
                  >
                    <s-choice value="STORE_CREDIT">
                      Store credit (recommended)
                      <s-text slot="details">
                        Issue the credit as store credit the customer can spend on a future order. Works regardless of the gateway used at
                        checkout. Requires Store Credit to be enabled on your store (Settings → Customer accounts) and the order to have a
                        customer - if it isn&apos;t available, we automatically fall back to refunding the original payment.
                      </s-text>
                    </s-choice>
                    <s-choice value="ORIGINAL_PAYMENT">
                      Original payment method
                      <s-text slot="details">
                        Refund the credit back to the card or wallet used at checkout. Whether this is possible depends on your payment
                        gateway - some redirect/wallet gateways can&apos;t refund programmatically. If the refund can&apos;t be issued
                        automatically, the discount is still applied and you&apos;ll need to refund it manually.
                      </s-text>
                    </s-choice>
                  </s-choice-list>
                </Annotated>
              </>
            ) : null}

            {block.key === "cancel" ? (
              <Annotated
                title="Gift Card Offer"
                text="Offer customers a gift card with a bonus instead of cancelling. This only applies to non-fixable reasons (e.g. 'Changed my mind')."
              >
                <s-stack gap="base">
                  <s-text-field
                    name="cancelGiftCardBonus"
                    label="Gift card bonus amount (in minor units)"
                    placeholder={`e.g. 5000 = 50 ${currencySymbol(currency)}`}
                    defaultValue={s.cancelGiftCardBonus === null ? "" : String(s.cancelGiftCardBonus)}
                    details={`Enter the bonus in minor units (e.g. 5000 = 50 ${currencySymbol(currency)}, 1000 = 10 ${currencySymbol(currency)}). When a customer tries to cancel for a non-fixable reason, they'll be offered a gift card for their order value plus this bonus. Leave empty to skip the gift card offer.`}
                  />
                  <s-banner tone="info">
                    Offering a gift card with a bonus is a proven strategy to retain revenue. Customers who accept a gift card keep their
                    value in your store instead of requesting a refund.
                  </s-banner>
                </s-stack>
              </Annotated>
            ) : null}

            {block.key === "contact-us" ? (
              <Annotated
                title="Where messages go"
                text="Each message is emailed with the customer's address as Reply-To, so you can answer straight from your inbox."
              >
                <s-email-field
                  name="supportInboxEmail"
                  label="Send messages to"
                  placeholder="Your store's contact email"
                  defaultValue={s.supportInboxEmail}
                  details="Leave empty to use the contact email in Shopify (Settings → Store details)."
                />
              </Annotated>
            ) : null}

            {block.key === "invoice" ? (
              <Annotated
                title="Company details"
                text="Printed on every invoice next to your store name and address. Many countries require your company or VAT number on invoices."
              >
                <s-stack gap="base">
                  <s-text-field
                    name="invoiceCompanyNumber"
                    label="Company / VAT number"
                    placeholder="e.g. DK12345678"
                    defaultValue={s.invoiceCompanyNumber}
                  />
                  <s-text-area
                    name="invoiceFooter"
                    label="Invoice footer"
                    rows={3}
                    placeholder="e.g. bank details, payment terms or a thank-you note"
                    defaultValue={s.invoiceFooter}
                    details="Shown at the bottom of the invoice."
                  />
                </s-stack>
              </Annotated>
            ) : null}

            {block.key === "pickup" ? (
              <Annotated
                title="Webshipper"
                text="Pickup point changes are written to the Webshipper order, so the label prints with the new shop."
              >
                <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-badge tone={webshipperConnected ? "success" : "warning"}>
                      {webshipperConnected ? "Connected" : "Not connected"}
                    </s-badge>
                    <s-text color="subdued">
                      {webshipperConnected ? "Webshipper is ready." : "Connect Webshipper before turning this on."}
                    </s-text>
                  </s-stack>
                  <s-button href="/app/integrations/webshipper">{webshipperConnected ? "Manage" : "Connect"}</s-button>
                </s-stack>
              </Annotated>
            ) : null}

            {navigation.state === "submitting" ? <s-spinner accessibilityLabel="Saving" /> : null}
          </s-stack>
        </Form>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
