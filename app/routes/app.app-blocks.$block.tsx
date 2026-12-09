import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { form, getSettings, parseJsonArray, updateSettings } from "../models/settings.server";
import { syncUpsellDiscount } from "../lib/thank-you-upsell.server";
import { blockByKey } from "../lib/app-blocks";
import { Hero } from "../components/ui";
import { StateSaveBar, useResyncOnLoad } from "../components/state-save-bar";

/** Most products the merchant can pick for the upsell grid. */
const MAX_PICKS = 12;

interface PickedProduct {
  id: string;
  title: string;
  image: string | null;
}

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
};

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const block = blockByKey(params.block ?? "");
  if (!block) throw new Response("Block not found", { status: 404 });
  const s = await getSettings(session.shop);

  const res = await admin.graphql(`#graphql
    query BlockShop { shop { currencyCode } }`);
  const { data } = await res.json();

  // Products picked for the upsell grid, in the merchant's order.
  let picks: PickedProduct[] = [];
  const pickIds = block.key === "upsell-grid" ? parseJsonArray(s.tyUpsellProductIds) : [];
  if (pickIds.length) {
    const r = await admin.graphql(
      `#graphql
      query BlockPickedProducts($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Product { id title featuredMedia { preview { image { url(transform: { maxWidth: 80, maxHeight: 80 }) } } } }
        }
      }`,
      { variables: { ids: pickIds } },
    );
    const nodes = ((await r.json()).data?.nodes ?? []) as Array<{
      id?: string;
      title?: string;
      featuredMedia?: { preview?: { image?: { url: string } | null } | null } | null;
    } | null>;
    // Deleted products drop out here.
    picks = nodes
      .filter((n): n is NonNullable<typeof n> & { id: string } => !!n?.id)
      .map((n) => ({ id: n.id, title: n.title ?? "", image: n.featuredMedia?.preview?.image?.url ?? null }));
  }

  return {
    block,
    enabled: Boolean(s[block.field]),
    currency: (data?.shop?.currencyCode as string) || "USD",
    settings: {
      tyUpsellCompact: s.tyUpsellCompact,
      tyUpsellFillBestSellers: s.tyUpsellFillBestSellers,
      tyUpsellDiscount: s.tyUpsellDiscount,
      picks,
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
  const data: Record<string, unknown> = { [block.field]: form.bool(fd, "enabled") };
  if (block.key === "upsell-grid") {
    data.tyUpsellCompact = form.bool(fd, "tyUpsellCompact");
    data.tyUpsellFillBestSellers = form.bool(fd, "tyUpsellFillBestSellers");
    let ids: unknown = [];
    try {
      ids = JSON.parse(String(fd.get("tyUpsellProductIds") ?? "[]"));
    } catch {
      ids = [];
    }
    data.tyUpsellProductIds = JSON.stringify(
      [...new Set((Array.isArray(ids) ? ids : []).map(String).filter((id) => /^gid:\/\/shopify\/Product\/\d+$/.test(id)))].slice(
        0,
        MAX_PICKS,
      ),
    );
    const percent = optionalNumber(fd, "tyUpsellDiscount") ?? 0;
    if (percent < 0 || percent > 90) return { ok: false, message: "Discount must be 0–90%" };
    data.tyUpsellDiscount = Math.round(percent);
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
        <s-box background="base" border="base" borderRadius="large-100" padding="base">
          {children}
        </s-box>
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
    <s-grid gridTemplateColumns="1fr auto" gap="large" alignItems="center">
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

/**
 * Product picker for the upsell grid. The list lives in React state and is
 * posted as JSON; a change event tells the page's save bar about it.
 */
function ProductPicks({ saved }: { saved: PickedProduct[] }) {
  const shopify = useAppBridge();
  const [picks, setPicks] = useState(saved);
  const input = useRef<HTMLInputElement>(null);
  useResyncOnLoad(saved, setPicks);

  // Discard in the save bar resets the form: go back to the saved list.
  useEffect(() => {
    const f = input.current?.form;
    if (!f) return;
    const onReset = () => setPicks(saved);
    f.addEventListener("reset", onReset);
    return () => f.removeEventListener("reset", onReset);
  }, [saved]);

  function change(next: PickedProduct[]) {
    setPicks(next);
    // After React has written the new value, let the save bar know.
    setTimeout(() => input.current?.dispatchEvent(new Event("change", { bubbles: true })), 0);
  }

  async function pick() {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: MAX_PICKS,
      action: "select",
      filter: { variants: false, draft: false, archived: false },
      selectionIds: picks.map((p) => ({ id: p.id })),
    })) as unknown as Array<{ id: string; title: string; images?: Array<{ originalSrc?: string }> }> | undefined;
    if (!selected) return;
    change(
      selected.slice(0, MAX_PICKS).map((p) => ({
        id: p.id,
        title: p.title,
        image: picks.find((x) => x.id === p.id)?.image ?? p.images?.[0]?.originalSrc ?? null,
      })),
    );
  }

  const move = (i: number, by: number) => {
    const next = [...picks];
    const [item] = next.splice(i, 1);
    next.splice(i + by, 0, item);
    change(next);
  };

  // The form's automatic save bar doesn't see picker changes (hidden field),
  // so the picked list has its own: Save submits the whole form.
  const dirty = picks.map((p) => p.id).join() !== saved.map((p) => p.id).join();

  return (
    <s-stack gap="base">
      <StateSaveBar
        id="upsell-picks-save-bar"
        dirty={dirty}
        onSave={() => input.current?.form?.requestSubmit()}
        onDiscard={() => setPicks(saved)}
      />
      <input ref={input} type="hidden" name="tyUpsellProductIds" value={JSON.stringify(picks.map((p) => p.id))} />
      {picks.length ? (
        <s-stack gap="small">
          {picks.map((p, i) => (
            <s-grid key={p.id} gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
              <s-thumbnail src={p.image ?? undefined} alt={p.title} size="small" />
              <s-text>{p.title}</s-text>
              <s-button-group>
                <s-button
                  slot="secondary-actions"
                  icon="arrow-up"
                  accessibilityLabel={`Move ${p.title} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                />
                <s-button
                  slot="secondary-actions"
                  icon="arrow-down"
                  accessibilityLabel={`Move ${p.title} down`}
                  disabled={i === picks.length - 1}
                  onClick={() => move(i, 1)}
                />
                <s-button
                  slot="secondary-actions"
                  icon="delete"
                  tone="critical"
                  accessibilityLabel={`Remove ${p.title}`}
                  onClick={() => change(picks.filter((x) => x.id !== p.id))}
                />
              </s-button-group>
            </s-grid>
          ))}
        </s-stack>
      ) : (
        <s-text color="subdued">No products picked yet. Customers see your best sellers.</s-text>
      )}
      <s-stack direction="inline" gap="base" alignItems="center">
        <s-button onClick={pick}>{picks.length ? "Change products" : "Select products"}</s-button>
        <s-text color="subdued">
          {picks.length} / {MAX_PICKS}
        </s-text>
      </s-stack>
    </s-stack>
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
        <Hero icon={block.icon} title={block.title} subtitle={copy.subtitle} />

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

                <Annotated
                  title="Products"
                  text="The products customers see in the grid and under “Add products to your order” on the thank-you page. Shown in this order."
                >
                  <ProductPicks saved={s.picks} />
                </Annotated>

                <Annotated title="Which products appear" text="Choose whether the app may fill empty slots on its own.">
                  <s-stack gap="base">
                    <SettingRow
                      name="tyUpsellFillBestSellers"
                      label="Fill empty slots with best sellers"
                      help={
                        <>
                          When you pick fewer than 8 products, the app tops the list up with your best sellers of the last 30 days. Turn
                          this off to show only the products you picked.
                        </>
                      }
                      checked={s.tyUpsellFillBestSellers}
                      control="checkbox"
                    />
                    <s-number-field
                      name="tyUpsellDiscount"
                      label="Discount on picked products (%)"
                      details="Applies to the grid's “new order” checkout through an automatic discount code. 0 = no discount. Products added to the existing order are charged at full price."
                      min={0}
                      max={90}
                      step={1}
                      defaultValue={String(s.tyUpsellDiscount)}
                    />
                  </s-stack>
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
