import { useEffect, type ReactNode } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  Form,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { form, getSettings, updateSettings } from "../models/settings.server";
import { syncUpsellDiscount } from "../lib/thank-you-upsell.server";
import { blockByKey } from "../lib/app-blocks";
import { GeneralIcon } from "../components/settings-theme";

/** Page copy per block: subtitle, section title/text, and the main toggle. */
const COPY: Record<
  string,
  {
    subtitle: string;
    section: string;
    sectionText: string;
    toggle: string;
    toggleText: string;
  }
> = {
  "upsell-grid": {
    subtitle: "Configure the grid upsell block for your customers.",
    section: "Grid Upsell Display",
    sectionText:
      "Show upsell products in a grid layout on the thank-you and order status pages.",
    toggle: "Enable upsell products grid",
    toggleText:
      "When enabled, customers will see a grid of recommended products they can add to their order after checkout.",
  },
  "upsell-list": {
    subtitle: "Configure the list upsell block for your customers.",
    section: "List Upsell Display",
    sectionText:
      "Show upsell products in a list layout on the thank-you and order status pages.",
    toggle: "Enable upsell products list",
    toggleText:
      "When enabled, customers will see a list of recommended products they can add to their order after checkout.",
  },
  contact: {
    subtitle: "Configure contact information editing for your customers.",
    section: "Contact Information",
    sectionText:
      "Let customers provide you with a different email or phone to receive shipping updates.",
    toggle: "Allow customers to edit their contact information",
    toggleText:
      "When enabled, customers can update their email or phone number from the thank-you page and customer account.",
  },
  address: {
    subtitle: "Configure shipping address editing for your customers.",
    section: "Address Editing",
    sectionText:
      "Allow customers to edit their shipping address after placing an order.",
    toggle: "Allow customers to edit their shipping address",
    toggleText:
      "When enabled, customers can update their shipping address from the thank-you page and customer account.",
  },
  quantities: {
    subtitle: "Configure quantity editing for your customers.",
    section: "Quantity Edits",
    sectionText:
      "Let customers increase or decrease product quantities in their order.",
    toggle: "Allow customers to change product quantities",
    toggleText:
      "When enabled, customers can adjust quantities of items in their order from the thank-you page and customer account.",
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
    sectionText:
      "Allow customers to cancel their order and receive a full refund.",
    toggle: "Allow customers to cancel their order",
    toggleText:
      "When enabled, customers can cancel unfulfilled orders from the thank-you page and order status page. Cancellation is irreversible and triggers a full refund.",
  },
  pickup: {
    subtitle: "Configure pickup point changes for your customers.",
    section: "Pickup Point",
    sectionText:
      "Let customers move a parcel-shop order to another parcel shop.",
    toggle: "Allow customers to change their pickup point",
    toggleText:
      "Needs a Webshipper connection (Integrations → Webshipper). Off until you turn it on.",
  },
};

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
  const data: Record<string, unknown> = {
    [block.field]: form.bool(fd, "enabled"),
  };
  if (block.key === "upsell-grid") {
    data.tyUpsellCompact = form.bool(fd, "tyUpsellCompact");
    data.tyUpsellFillBestSellers = form.bool(fd, "tyUpsellFillBestSellers");
  }
  if (block.key === "discount") {
    const credit = optionalNumber(fd, "discountMaxCredit");
    const percent = optionalNumber(fd, "discountMaxPercent");
    if (credit !== null && credit < 0)
      return { ok: false, message: "Max credit can't be negative" };
    if (percent !== null && (percent < 0 || percent > 100))
      return { ok: false, message: "Max percent must be 0–100" };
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
    data.discountRefundMethod =
      fd.get("discountRefundMethod") === "ORIGINAL_PAYMENT"
        ? "ORIGINAL_PAYMENT"
        : "STORE_CREDIT";
  }
  if (block.key === "cancel") {
    // Stored in minor units (5000 = 50.00), as entered on the page.
    const bonus = optionalNumber(fd, "cancelGiftCardBonus");
    if (bonus !== null && (bonus < 0 || !Number.isInteger(bonus)))
      return {
        ok: false,
        message: "Enter the bonus as a whole number in minor units, e.g. 5000",
      };
    data.cancelGiftCardBonus = bonus;
  }
  const settings = await updateSettings(shop, data);

  // The grid upsell owns a discount code: create/remove it with the block.
  if (block.key === "upsell-grid") {
    const r = await syncUpsellDiscount(admin, settings);
    if (!r.ok)
      return {
        ok: false,
        message: `Saved, but the discount failed: ${r.error}`,
      };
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
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: code,
        currencyDisplay: "narrowSymbol",
      })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value ?? code
    );
  } catch {
    return code;
  }
}

const BLOCK_STYLE = `
body:has(.pp-block-editor) { background:radial-gradient(ellipse at 78% 0,#d6ddff99,transparent 48%),linear-gradient(125deg,#fcfcff,#f3f5ff 60%,#f4f9ff); }
.pp-block-editor { position:relative; isolation:isolate; width:100%; max-width:1200px; box-sizing:border-box; margin:0 auto; padding:26px 24px 42px; color:#080b35; font:14px/1.5 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.pp-block-editor * { box-sizing:border-box; }
.be-breadcrumb { display:inline-flex; align-items:center; gap:8px; margin-bottom:18px; color:#0648e8; text-decoration:none; font-size:13px; font-weight:600; }
.be-header { display:flex; align-items:center; gap:18px; margin-bottom:28px; }
.be-header-icon { display:grid; place-items:center; width:60px; height:60px; flex:none; border-radius:17px; background:linear-gradient(140deg,#35a3ff,#0750ff 65%,#0035ca); color:white; box-shadow:0 6px 12px #2452d533,inset 0 1px 1px #ffffffa0; }
.be-header-icon svg { width:32px; height:32px; }
.be-header h1 { margin:0 0 4px; font-size:26px; line-height:1.2; letter-spacing:-.7px; font-weight:800; }
.be-header p { margin:0; font-size:14px; color:#394870; }
.be-sections { display:flex; flex-direction:column; gap:20px; }
.be-section { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.8fr); align-items:start; gap:26px; padding:22px; border:1px solid #d8e0ff; border-top-color:white; border-radius:21px; background:linear-gradient(130deg,#ffffffed,#f7f9ffcc); box-shadow:0 5px 12px #365ad014,inset 0 1px 0 white; }
.be-section-copy h2 { margin:0 0 7px; font-size:17px; line-height:1.3; font-weight:750; letter-spacing:-.3px; }
.be-section-copy p { margin:0; color:#465477; font-size:13px; line-height:1.6; }
.be-section-content { min-width:0; padding:17px 18px; border:1px solid #dce4ff; border-radius:15px; background:linear-gradient(115deg,#f4f7ff,#e8efff99); }
.be-setting { display:flex; align-items:center; justify-content:space-between; gap:20px; }
.be-setting-copy { min-width:0; }
.be-setting-label { margin:0 0 5px; font-size:14px; font-weight:700; line-height:1.4; }
.be-setting-help { color:#465477; font-size:13px; line-height:1.6; }
.be-setting> s-checkbox,.be-setting> s-switch { flex:none; }
.pp-block-editor s-checkbox,.pp-block-editor s-switch,.pp-block-editor s-choice-list { --p-color-bg-fill-brand:#0751ff; --p-color-text:#080b35; --p-color-text-secondary:#465477; }
.pp-block-editor a:focus-visible { outline:3px solid #0751ff; outline-offset:4px; border-radius:5px; }
@media(max-width:760px) { .pp-block-editor { padding:22px 16px 32px; }.be-section { grid-template-columns:minmax(0,1fr); gap:16px; padding:18px; }.be-header h1 { font-size:23px; }.be-header { gap:14px; margin-bottom:22px; }.be-header-icon { width:52px; height:52px; border-radius:15px; }.be-sections { gap:16px; } }
@media(max-width:420px) { .pp-block-editor { padding:18px 12px 28px; }.be-section { padding:15px; border-radius:18px; }.be-section-content { padding:14px; }.be-header h1 { font-size:21px; }.be-setting { gap:12px; } }
`;

/** Left: title + help text. Right: a card with the settings. */
function Annotated({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <section className="be-section">
      <div className="be-section-copy">
        <h2>{title}</h2>
        <p>{text}</p>
      </div>
      <div className="be-section-content">{children}</div>
    </section>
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
      <s-checkbox
        name={name}
        value="true"
        label={label}
        details={typeof help === "string" ? help : undefined}
        defaultChecked={checked}
      />
    );
  }
  return (
    <div className="be-setting">
      <div className="be-setting-copy">
        <p className="be-setting-label">{label}</p>
        <div className="be-setting-help">{help}</div>
      </div>
      {control === "checkbox" ? (
        <s-checkbox
          name={name}
          value="true"
          accessibilityLabel={label}
          defaultChecked={checked}
        />
      ) : (
        <s-switch
          name={name}
          value="true"
          label={label}
          labelAccessibilityVisibility="exclusive"
          defaultChecked={checked}
        />
      )}
    </div>
  );
}

export default function EditBlock() {
  const {
    block,
    enabled,
    currency,
    settings: s,
    webshipperConnected,
  } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();

  const navigation = useNavigation();
  const shopify = useAppBridge();
  const copy = COPY[block.key];

  useEffect(() => {
    const d = actionData;
    if (d?.message) shopify.toast.show(d.message, { isError: !d.ok });
  }, [actionData, shopify]);

  return (
    <main className="pp-block-editor">
      <style>{BLOCK_STYLE}</style>
      <a className="be-breadcrumb" href="/app/app-blocks">
        App Blocks
      </a>

      <s-stack gap="large-200">
        <header className="be-header">
          <span className="be-header-icon">
            <GeneralIcon
              name={
                block.key === "contact"
                  ? "contact"
                  : ["address", "pickup"].includes(block.key)
                    ? "location"
                    : block.key === "discount"
                      ? "billing"
                      : "standards"
              }
            />
          </span>
          <div>
            <h1>{block.title}</h1>
            <p>{copy.subtitle}</p>
          </div>
        </header>

        <Form method="post" data-save-bar data-discard-confirmation>
          <div className="be-sections">
            <Annotated title={copy.section} text={copy.sectionText}>
              <SettingRow
                name="enabled"
                label={copy.toggle}
                help={copy.toggleText}
                checked={enabled}
                control={
                  block.key === "discount"
                    ? "checkbox-left"
                    : ["upsell-grid", "cancel"].includes(block.key)
                      ? "checkbox"
                      : "switch"
                }
              />
            </Annotated>

            {block.key === "upsell-grid" ? (
              <>
                <Annotated
                  title="Card Layout"
                  text="Control the visual layout of upsell product cards."
                >
                  <SettingRow
                    name="tyUpsellCompact"
                    label="Compact card spacing"
                    help="Remove extra spacing between the price and quantity selector. Best for stores where product titles are similar in length."
                    checked={s.tyUpsellCompact}
                    control="checkbox"
                  />
                </Annotated>

                <Annotated
                  title="Which products appear"
                  text="Choose whether the app may fill empty slots on its own."
                >
                  <SettingRow
                    name="tyUpsellFillBestSellers"
                    label="Fill empty slots with best sellers"
                    help={
                      <>
                        On by default. When a strategy doesn&apos;t produce
                        enough cards, the app tops the grid up with your best
                        sellers. Turn this off and the grid shows your
                        strategies&apos; own products only — an order no
                        strategy matches will then show no cards at all.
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
                      defaultValue={
                        s.discountMaxCredit === null
                          ? ""
                          : String(s.discountMaxCredit)
                      }
                      details={`The most credit any one order can receive, in ${currency}. Leave blank for no absolute cap.`}
                    />
                    <s-number-field
                      name="discountMaxPercent"
                      label="Max percent of order"
                      placeholder="No cap"
                      min={0}
                      max={100}
                      step={1}
                      defaultValue={
                        s.discountMaxPercent === null
                          ? ""
                          : String(s.discountMaxPercent)
                      }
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
                      Any active code a customer enters will be honored if it
                      legitimately applies to their order - except the codes you
                      list here. Put staff, influencer, and internal codes in
                      this list so they can&apos;t be claimed after checkout.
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
                        Issue the credit as store credit the customer can spend
                        on a future order. Works regardless of the gateway used
                        at checkout. Requires Store Credit to be enabled on your
                        store (Settings → Customer accounts) and the order to
                        have a customer - if it isn&apos;t available, we
                        automatically fall back to refunding the original
                        payment.
                      </s-text>
                    </s-choice>
                    <s-choice value="ORIGINAL_PAYMENT">
                      Original payment method
                      <s-text slot="details">
                        Refund the credit back to the card or wallet used at
                        checkout. Whether this is possible depends on your
                        payment gateway - some redirect/wallet gateways
                        can&apos;t refund programmatically. If the refund
                        can&apos;t be issued automatically, the discount is
                        still applied and you&apos;ll need to refund it
                        manually.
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
                    defaultValue={
                      s.cancelGiftCardBonus === null
                        ? ""
                        : String(s.cancelGiftCardBonus)
                    }
                    details={`Enter the bonus in minor units (e.g. 5000 = 50 ${currencySymbol(currency)}, 1000 = 10 ${currencySymbol(currency)}). When a customer tries to cancel for a non-fixable reason, they'll be offered a gift card for their order value plus this bonus. Leave empty to skip the gift card offer.`}
                  />
                  <s-banner tone="info">
                    Offering a gift card with a bonus is a proven strategy to
                    retain revenue. Customers who accept a gift card keep their
                    value in your store instead of requesting a refund.
                  </s-banner>
                </s-stack>
              </Annotated>
            ) : null}

            {block.key === "pickup" ? (
              <Annotated
                title="Webshipper"
                text="Pickup point changes are written to the Webshipper order, so the label prints with the new shop."
              >
                <s-stack
                  direction="inline"
                  justifyContent="space-between"
                  alignItems="center"
                  gap="base"
                >
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-badge tone={webshipperConnected ? "success" : "warning"}>
                      {webshipperConnected ? "Connected" : "Not connected"}
                    </s-badge>
                    <s-text color="subdued">
                      {webshipperConnected
                        ? "Webshipper is ready."
                        : "Connect Webshipper before turning this on."}
                    </s-text>
                  </s-stack>
                  <s-button href="/app/integrations/webshipper">
                    {webshipperConnected ? "Manage" : "Connect"}
                  </s-button>
                </s-stack>
              </Annotated>
            ) : null}

            {navigation.state === "submitting" ? (
              <s-spinner accessibilityLabel="Saving" />
            ) : null}
          </div>
        </Form>
      </s-stack>
    </main>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
