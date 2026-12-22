import { unauthenticated } from "../shopify.server";
import db from "../db.server";
import type { ShopSettings } from "../models/settings.server";
import { parseLockAttributes, parseStrings, parseTimeWindows, windowFor } from "./edit-rules";
import { notifyMerchant } from "./notify.server";
import { sendKlaviyoEvent } from "./klaviyo.server";
import type { CountryCode } from "../types/admin.types";

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

export interface CustomerOrder {
  id: string;
  name: string;
  /** Shown on the thank-you page; proves the customer placed this order. */
  confirmationNumber: string | null;
  createdAt: string;
  cancelledAt: string | null;
  fulfillmentStatus: string;
  customerId: string | null;
  email: string | null;
  /** Order contact phone. */
  phone: string | null;
  /** Shop currency (prices in this model are in it). */
  currency: string;
  /** Currency the customer paid in (their market's). */
  presentmentCurrency: string;
  shippingAddress: Address | null;
  /** Shipping country, e.g. "DK". */
  countryCode: string | null;
  /** Sales channel the order came from (Order.sourceName). */
  sourceName: string | null;
  tags: string[];
  /** Discount codes used on the order. */
  discountCodes: string[];
  attributes: Array<{ key: string; value: string | null }>;
  /** The store's IANA time zone, for time-of-day windows. */
  timeZone: string;
  /** Current order total (shop currency), for strategy filters. */
  total: number;
  lineItems: Array<{
    id: string;
    /** Product GID, or null for custom items. */
    productId: string | null;
    /** Variant GID, or null for custom items. */
    variantId: string | null;
    /** Unit price (shop currency). */
    price: number;
    /** Unit price in the customer's currency. */
    localPrice: number;
    title: string;
    variantTitle: string | null;
    quantity: number;
    image: string | null;
    /** Unit price is 0 (gift, mystery bag item). */
    free: boolean;
    /** Bought with a selling plan (subscription). */
    subscription?: boolean;
  }>;
}

export interface Address {
  firstName?: string | null;
  lastName?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  province?: string | null;
  provinceCode?: string | null;
  zip?: string | null;
  country?: string | null;
  phone?: string | null;
}

export async function loadOrder(admin: Admin, orderId: string): Promise<CustomerOrder | null> {
  const res = await admin.graphql(
    `#graphql
    query CustomerOrderForEdit($id: ID!) {
      order(id: $id) {
        id
        name
        confirmationNumber
        createdAt
        cancelledAt
        displayFulfillmentStatus
        email
        phone
        currencyCode
        presentmentCurrencyCode
        sourceName
        tags
        discountCodes
        customAttributes { key value }
        customer { id }
        currentTotalPriceSet { shopMoney { amount } }
        shippingAddress {
          firstName lastName address1 address2 city province provinceCode zip country phone countryCodeV2
        }
        lineItems(first: 50) {
          nodes {
            id
            title
            variantTitle
            currentQuantity
            product { id }
            variant { id }
            sellingPlan { name }
            originalUnitPriceSet { shopMoney { amount } presentmentMoney { amount } }
            image { url(transform: { maxWidth: 160, maxHeight: 160 }) }
          }
        }
      }
      shop { ianaTimezone }
    }`,
    { variables: { id: orderId } },
  );
  const { data } = await res.json();
  const o = data?.order;
  if (!o) return null;
  return {
    id: o.id,
    name: o.name,
    confirmationNumber: o.confirmationNumber ?? null,
    createdAt: o.createdAt,
    cancelledAt: o.cancelledAt ?? null,
    fulfillmentStatus: o.displayFulfillmentStatus,
    customerId: o.customer?.id ?? null,
    email: o.email ?? null,
    phone: o.phone ?? null,
    currency: o.currencyCode ?? "USD",
    presentmentCurrency: o.presentmentCurrencyCode ?? o.currencyCode ?? "USD",
    shippingAddress: o.shippingAddress ? withoutCountryCode(o.shippingAddress) : null,
    countryCode: o.shippingAddress?.countryCodeV2 ?? null,
    sourceName: o.sourceName ?? null,
    tags: o.tags ?? [],
    discountCodes: (o.discountCodes ?? []) as string[],
    attributes: (o.customAttributes ?? []).map((a) => ({ key: a.key, value: a.value ?? null })),
    timeZone: data?.shop?.ianaTimezone ?? "UTC",
    total: Number(o.currentTotalPriceSet?.shopMoney?.amount ?? 0),
    lineItems: o.lineItems.nodes
      .filter((l: { currentQuantity: number }) => l.currentQuantity > 0)
      .map(
        (l: {
          id: string;
          title: string;
          variantTitle?: string | null;
          currentQuantity: number;
          product?: { id: string } | null;
          variant?: { id: string } | null;
          image?: { url: string } | null;
          sellingPlan?: { name: string } | null;
          originalUnitPriceSet?: { shopMoney: { amount: string }; presentmentMoney: { amount: string } } | null;
        }) => ({
          id: l.id,
          productId: l.product?.id ?? null,
          variantId: l.variant?.id ?? null,
          price: Number(l.originalUnitPriceSet?.shopMoney.amount ?? 0),
          localPrice: Number(l.originalUnitPriceSet?.presentmentMoney.amount ?? l.originalUnitPriceSet?.shopMoney.amount ?? 0),
          title: l.title,
          variantTitle: l.variantTitle && l.variantTitle !== "Default Title" ? l.variantTitle : null,
          quantity: l.currentQuantity,
          image: l.image?.url ?? null,
          free: Number(l.originalUnitPriceSet?.shopMoney.amount ?? 1) === 0,
          subscription: !!l.sellingPlan,
        }),
      ),
  };
}

function withoutCountryCode(a: Address & { countryCodeV2?: string | null }): Address {
  const copy = { ...a };
  delete copy.countryCodeV2;
  return copy;
}

/** Works out what the customer may still change and until when. */
export function editEligibility(order: CustomerOrder, settings: ShopSettings) {
  const placed = new Date(order.createdAt);
  // A time-of-day window can shorten the edit window (or remove it: 0 minutes).
  const window = windowFor(placed, order.timeZone, parseTimeWindows(settings.timeWindows));
  const minutes = window ? Math.min(window.minutes, settings.editWindowMinutes) : settings.editWindowMinutes;
  const deadline = new Date(placed.getTime() + minutes * 60_000);

  const noCountry = parseStrings(settings.noEditCountries).map((c) => c.toUpperCase());
  const noChannel = parseStrings(settings.noHoldChannels).map((c) => c.toLowerCase());
  const lockTags = parseStrings(settings.lockTags).map((t) => t.toLowerCase());
  const lockAttrs = parseLockAttributes(settings.lockAttributes);
  // Locked orders (e.g. EAN invoices) keep address, contact and items as they are.
  const locked =
    order.tags.some((t) => lockTags.includes(t.toLowerCase())) ||
    lockAttrs.some((a) =>
      order.attributes.some((o) => o.key.toLowerCase() === a.name.toLowerCase() && (o.value ?? "").toLowerCase() === a.value.toLowerCase()),
    );

  const reasons: string[] = [];
  if (!settings.editEnabled) reasons.push("disabled");
  if (order.countryCode && noCountry.includes(order.countryCode.toUpperCase())) reasons.push("country");
  if (order.sourceName && noChannel.includes(order.sourceName.toLowerCase())) reasons.push("channel");
  if (minutes === 0) reasons.push("no_window");
  if (order.cancelledAt) reasons.push("cancelled");
  if (order.fulfillmentStatus !== "UNFULFILLED") reasons.push("fulfilled");
  if (Date.now() > deadline.getTime()) reasons.push("expired");

  const open = reasons.length === 0;
  return {
    open,
    reason: reasons[0] ?? null,
    deadline: deadline.toISOString(),
    locked,
    canChangeAddress: open && !locked && settings.allowAddressChange && !!order.shippingAddress,
    // Customers can only lower quantities here, which locked orders don't allow.
    canChangeQuantity: open && !locked && settings.allowQuantityChange,
    canCancel: open && !locked && settings.allowCancel,
  };
}

const userError = (errors?: Array<{ message: string }> | null) =>
  errors && errors.length ? errors.map((e) => e.message).join(", ") : null;

export async function updateAddress(admin: Admin, order: CustomerOrder, address: Address) {
  const clean = (v: unknown) =>
    String(v ?? "")
      .trim()
      .slice(0, 120);
  // Country and state stay as they were (shipping rates and taxes depend on
  // them); the API takes codes, not names.
  const input = {
    firstName: clean(address.firstName),
    lastName: clean(address.lastName),
    address1: clean(address.address1),
    address2: clean(address.address2),
    city: clean(address.city),
    zip: clean(address.zip),
    phone: clean(address.phone),
    ...(order.countryCode ? { countryCode: order.countryCode as CountryCode } : {}),
    ...(order.shippingAddress?.provinceCode ? { provinceCode: order.shippingAddress.provinceCode } : {}),
  };
  if (!input.address1 || !input.city || !input.zip) {
    return { ok: false, error: "Address, city and PIN/ZIP code are required." };
  }

  const res = await admin.graphql(
    `#graphql
    mutation CustomerUpdateShipping($input: OrderInput!) {
      orderUpdate(input: $input) {
        order { id }
        userErrors { field message }
      }
    }`,
    { variables: { input: { id: order.id, shippingAddress: input } } },
  );
  const { data } = await res.json();
  const err = userError(data?.orderUpdate?.userErrors);
  if (err) return { ok: false, error: err };

  return { ok: true, details: `${input.address1}, ${input.city} ${input.zip}` };
}

/**
 * A content block's answer (Checkbox, Text box, Surveys), saved as one of the
 * order's Additional details. orderUpdate replaces the whole list, so the
 * order's other lines are sent along; an empty value removes the line.
 */
export async function saveOrderAttribute(admin: Admin, order: CustomerOrder, key: string, value: string) {
  const others = order.attributes
    .filter((a) => a.key.trim().toLowerCase() !== key.toLowerCase())
    .map((a) => ({ key: a.key, value: a.value ?? "" }));
  const customAttributes = value ? [...others, { key, value }] : others;
  const res = await admin.graphql(
    `#graphql
    mutation ContentBlockAnswer($input: OrderInput!) {
      orderUpdate(input: $input) {
        order { id }
        userErrors { field message }
      }
    }`,
    { variables: { input: { id: order.id, customAttributes } } },
  );
  const { data } = await res.json();
  const err = userError(data?.orderUpdate?.userErrors);
  if (err) return { ok: false as const, error: err };
  return { ok: true as const, details: value ? `${key}: ${value}`.slice(0, 300) : `${key}: cleared` };
}

/**
 * Lowers quantities (or removes items) with the order editing API.
 * Increasing quantities is not offered because it would need extra payment.
 */
export async function updateQuantities(admin: Admin, order: CustomerOrder, changes: Array<{ lineItemId: string; quantity: number }>) {
  const current = new Map(order.lineItems.map((l) => [l.id, l]));
  const valid = changes.filter((c) => {
    const line = current.get(c.lineItemId);
    return line && c.quantity >= 0 && c.quantity < line.quantity;
  });
  if (!valid.length) return { ok: false, error: "Nothing to change." };

  // Free gifts don't count: an order of only a free item makes no sense.
  const paid = order.lineItems.filter((l) => !l.free);
  const remaining = (paid.length ? paid : order.lineItems).reduce((n, l) => {
    const c = valid.find((v) => v.lineItemId === l.id);
    return n + (c ? c.quantity : l.quantity);
  }, 0);
  if (remaining === 0) {
    return { ok: false, error: "To remove every item, cancel the order instead." };
  }

  const begin = await admin.graphql(
    `#graphql
    mutation CustomerEditBegin($id: ID!) {
      orderEditBegin(id: $id) {
        calculatedOrder {
          id
          lineItems(first: 50) { nodes { id quantity } }
        }
        userErrors { field message }
      }
    }`,
    { variables: { id: order.id } },
  );
  const beginJson = await begin.json();
  const err = userError(beginJson.data?.orderEditBegin?.userErrors);
  const calculated = beginJson.data?.orderEditBegin?.calculatedOrder;
  if (err || !calculated) return { ok: false, error: err || "Could not start the edit." };

  // Calculated line items share the numeric ID of the original line item.
  const numeric = (gid: string) => gid.split("/").pop();
  const calcByNumeric = new Map<string | undefined, string>(calculated.lineItems.nodes.map((n: { id: string }) => [numeric(n.id), n.id]));

  const details: string[] = [];
  for (const change of valid) {
    const calcId = calcByNumeric.get(numeric(change.lineItemId));
    if (!calcId) return { ok: false, error: "Item could not be found." };
    const res = await admin.graphql(
      `#graphql
      mutation CustomerEditSetQty($id: ID!, $lineItemId: ID!, $quantity: Int!) {
        orderEditSetQuantity(id: $id, lineItemId: $lineItemId, quantity: $quantity, restock: true) {
          calculatedOrder { id }
          userErrors { field message }
        }
      }`,
      { variables: { id: calculated.id, lineItemId: calcId, quantity: change.quantity } },
    );
    const json = await res.json();
    const e = userError(json.data?.orderEditSetQuantity?.userErrors);
    if (e) return { ok: false, error: e };
    const line = current.get(change.lineItemId)!;
    details.push(`${line.title} ${line.quantity}→${change.quantity}`);
  }

  const commit = await admin.graphql(
    `#graphql
    mutation CustomerEditCommit($id: ID!) {
      orderEditCommit(id: $id, notifyCustomer: true, staffNote: "Edited by customer via Amplio") {
        order { id }
        userErrors { field message }
      }
    }`,
    { variables: { id: calculated.id } },
  );
  const commitJson = await commit.json();
  const commitErr = userError(commitJson.data?.orderEditCommit?.userErrors);
  if (commitErr) return { ok: false, error: commitErr };

  return { ok: true, details: details.join(", ") };
}

/**
 * Adds a product variant to the order with the order editing API. The order
 * then has an outstanding balance; the customer pays it on Shopify's payment
 * page (`paymentUrl`), and Shopify also emails them the updated order.
 */
/**
 * Products the shopper viewed before buying, newest first. Written to the cart
 * by the Recently Viewed Tracker app embed as "_amplio_recent".
 */
export function recentlyViewed(order: CustomerOrder): string[] {
  const raw = order.attributes.find((a) => a.key === "_amplio_recent")?.value ?? "";
  return [...new Set(raw.split(/[\s,]+/).filter((id) => /^\d+$/.test(id)))].slice(0, 10).map((id) => `gid://shopify/Product/${id}`);
}

/**
 * Adds a variant to the customer's order and commits the edit. A
 * `discountPercent` (from an upsell strategy) is applied to the new line.
 */
export function addToOrder(
  admin: Admin,
  order: CustomerOrder,
  variantId: string,
  quantity: number,
  discount?: { percent: number; description: string },
) {
  return addLinesToOrder(admin, order, [{ variantId, quantity, discount }]);
}

/**
 * Adds several variants in one order edit (one payment for the customer), e.g.
 * the variants ticked in a Mix and Match offer. Each line keeps its own discount.
 */
export async function addLinesToOrder(
  admin: Admin,
  order: CustomerOrder,
  lines: Array<{
    variantId: string;
    quantity: number;
    discount?: { percent: number; description: string };
  }>,
) {
  if (!lines.length) return { ok: false as const, error: "Choose a product." };
  const begin = await admin.graphql(
    `#graphql
    mutation CustomerAddBegin($id: ID!) {
      orderEditBegin(id: $id) {
        calculatedOrder { id }
        userErrors { field message }
      }
    }`,
    { variables: { id: order.id } },
  );
  const beginJson = await begin.json();
  const beginErr = userError(beginJson.data?.orderEditBegin?.userErrors);
  const calculatedId = beginJson.data?.orderEditBegin?.calculatedOrder?.id;
  if (beginErr || !calculatedId) return { ok: false as const, error: beginErr || "Could not start the edit." };

  const titles: string[] = [];
  const details: string[] = [];
  for (const { variantId, quantity, discount } of lines) {
    const add = await admin.graphql(
      `#graphql
      mutation CustomerAddVariant($id: ID!, $variantId: ID!, $quantity: Int!) {
        orderEditAddVariant(id: $id, variantId: $variantId, quantity: $quantity, allowDuplicates: true) {
          calculatedLineItem { id title variantTitle }
          userErrors { field message }
        }
      }`,
      { variables: { id: calculatedId, variantId, quantity } },
    );
    const addJson = await add.json();
    const addErr = userError(addJson.data?.orderEditAddVariant?.userErrors);
    const line = addJson.data?.orderEditAddVariant?.calculatedLineItem;
    // Nothing is committed yet, so a failed line leaves the order unchanged.
    if (addErr || !line) return { ok: false as const, error: addErr || "Could not add the product." };

    if (discount && discount.percent > 0) {
      const disc = await admin.graphql(
        `#graphql
        mutation CustomerAddDiscount($id: ID!, $lineItemId: ID!, $discount: OrderEditAppliedDiscountInput!) {
          orderEditAddLineItemDiscount(id: $id, lineItemId: $lineItemId, discount: $discount) {
            calculatedLineItem { id }
            userErrors { field message }
          }
        }`,
        {
          variables: {
            id: calculatedId,
            lineItemId: line.id,
            discount: { percentValue: Math.min(100, discount.percent), description: discount.description.slice(0, 100) },
          },
        },
      );
      const discJson = await disc.json();
      const discErr = userError(discJson.data?.orderEditAddLineItemDiscount?.userErrors);
      // Never add the item at full price when the customer was promised a discount.
      if (discErr) return { ok: false as const, error: discErr };
    }
    const title = `${line.title}${line.variantTitle && line.variantTitle !== "Default Title" ? ` (${line.variantTitle})` : ""}`;
    titles.push(title);
    details.push(`${quantity} × ${title}`);
  }

  const commit = await admin.graphql(
    `#graphql
    mutation CustomerAddCommit($id: ID!) {
      orderEditCommit(id: $id, notifyCustomer: true, staffNote: "Product added by customer via Amplio") {
        order {
          statusPageUrl
          totalOutstandingSet { presentmentMoney { amount currencyCode } }
          paymentCollectionDetails { additionalPaymentCollectionUrl }
        }
        userErrors { field message }
      }
    }`,
    { variables: { id: calculatedId } },
  );
  const commitJson = await commit.json();
  const commitErr = userError(commitJson.data?.orderEditCommit?.userErrors);
  const committed = commitJson.data?.orderEditCommit?.order;
  if (commitErr || !committed) return { ok: false as const, error: commitErr || "Could not save the order." };

  const due = committed.totalOutstandingSet?.presentmentMoney;
  return {
    ok: true as const,
    details: details.join(", "),
    title: titles.join(", "),
    amountDue: Number(due?.amount ?? 0),
    currency: (due?.currencyCode as string) ?? null,
    paymentUrl:
      (committed.paymentCollectionDetails?.additionalPaymentCollectionUrl as string | null) ??
      (committed.statusPageUrl as string | null) ??
      null,
  };
}

export async function cancelOrder(admin: Admin, order: CustomerOrder, reasonNote: string) {
  const res = await admin.graphql(
    `#graphql
    mutation CustomerCancelOrder($orderId: ID!, $staffNote: String) {
      orderCancel(
        orderId: $orderId
        reason: CUSTOMER
        refundMethod: { originalPaymentMethodsRefund: true }
        restock: true
        notifyCustomer: true
        staffNote: $staffNote
      ) {
        job { id }
        orderCancelUserErrors { field message code }
      }
    }`,
    {
      variables: {
        orderId: order.id,
        staffNote: `Cancelled by customer via Amplio${reasonNote ? `: ${reasonNote}` : ""}`.slice(0, 255),
      },
    },
  );
  const { data } = await res.json();
  const err = userError(data?.orderCancel?.orderCancelUserErrors);
  if (err) return { ok: false, error: err };
  return { ok: true, details: reasonNote };
}

export async function logEdit(
  shop: string,
  order: CustomerOrder,
  action: "ADDRESS" | "CONTACT" | "QUANTITY" | "VARIANT" | "CANCEL" | "PRODUCT" | "DISCOUNT",
  details = "",
) {
  await db.orderEditLog.create({
    data: { shop, orderId: order.id, orderName: order.name, action, details: details.slice(0, 500) },
  });
  const what =
    action === "ADDRESS"
      ? "changed the shipping address"
      : action === "CONTACT"
        ? "changed the contact details"
        : action === "VARIANT"
          ? `swapped ${details || "an item option"}`
          : action === "QUANTITY"
            ? "changed item quantities"
            : action === "PRODUCT"
              ? `added ${details || "products"}`
              : action === "DISCOUNT"
                ? `applied a forgotten discount code (${details})`
              : "cancelled the order";
  // Added products are announced by the add handlers instead (Slack "Upsell added",
  // Klaviyo "Upsell accepted").
  if (action === "PRODUCT") return;
  // In the background: the customer shouldn't wait for Slack.
  void notifyMerchant(
    shop,
    action === "CANCEL" ? "cancel" : "edit",
    `Order ${order.name}: the customer ${what}${action === "CANCEL" && details ? ` (reason: ${details.slice(0, 200)})` : ""}.`,
  );
  // And to the shop's Klaviyo (when connected and the event is ticked).
  void sendKlaviyoEvent(shop, action === "CANCEL" ? "ORDER_CANCELLED" : "ORDER_EDITED", {
    email: order.email,
    properties: {
      order_name: order.name,
      order_id: order.id,
      change: action.toLowerCase(),
      summary: `The customer ${what}`,
      ...(details ? { details: details.slice(0, 500) } : {}),
    },
    uniqueId: `${order.id}:${action}:${Date.now()}`,
  });
}
