import type { unauthenticated } from "../shopify.server";
import type { ShopSettings } from "../models/settings.server";
import type { CustomerOrder } from "./order-edit.server";
import db from "../db.server";
import type { CurrencyCode, OrderTransactionKind } from "../types/admin.types";

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

/**
 * "Forgot a discount code?" on the thank-you page. The customer enters a code
 * they missed at checkout; if it is active and applies to the order, the
 * amount it would have taken off goes back to them, following the Discount
 * Code App block settings in Amplio:
 * - excluded codes are never honored,
 * - credit caps (absolute and % of the subtotal; the lower one wins),
 * - refund method: store credit (falls back to the original payment when
 *   the order has no customer or store credit fails) or the original payment.
 * One code per order.
 */

type Result = { ok: true; amount: number; currency: string; method: "STORE_CREDIT" | "ORIGINAL_PAYMENT" | "MANUAL"; details: string } | { ok: false; error: string };

const money = (v: unknown) => Number((v as { amount?: string } | undefined)?.amount ?? 0);
const userError = (errors?: Array<{ message: string }> | null) =>
  errors && errors.length ? errors.map((e) => e.message).join(", ") : null;

export function isExcludedCode(settings: ShopSettings, code: string) {
  const wanted = code.trim().toLowerCase();
  return settings.discountExcludedCodes
    .split(/\r?\n/)
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean)
    .includes(wanted);
}

/** Has this order already received a forgotten-code credit? */
export async function codeAlreadyUsed(shop: string, orderId: string) {
  const found = await db.orderEditLog.findFirst({ where: { shop, orderId, action: "DISCOUNT" }, select: { id: true } });
  return !!found;
}

interface OrderMoney {
  subtotal: number;
  currency: string;
  usedCodes: string[];
  sale: { id: string; gateway: string; amount: number } | null;
}

async function orderMoney(admin: Admin, orderId: string): Promise<OrderMoney | null> {
  const res = await admin.graphql(
    `#graphql
    query ForgottenCodeOrder($id: ID!) {
      order(id: $id) {
        currencyCode
        discountCodes
        currentSubtotalPriceSet { shopMoney { amount } }
        transactions(first: 20) {
          id
          kind
          status
          gateway
          amountSet { shopMoney { amount } }
        }
      }
    }`,
    { variables: { id: orderId } },
  );
  const { data } = await res.json();
  const o = data?.order;
  if (!o) return null;
  const sale = (o.transactions ?? []).find(
    (t: { kind: string; status: string }) => (t.kind === "SALE" || t.kind === "CAPTURE") && t.status === "SUCCESS",
  );
  return {
    subtotal: money(o.currentSubtotalPriceSet?.shopMoney),
    currency: o.currencyCode ?? "USD",
    usedCodes: (o.discountCodes ?? []).map((c: string) => c.toLowerCase()),
    sale: sale ? { id: sale.id, gateway: sale.gateway ?? "", amount: money(sale.amountSet?.shopMoney) } : null,
  };
}

interface CodeRule {
  percent: number | null;
  amount: number | null;
  eachItem: boolean;
  allItems: boolean;
  productIds: string[];
  variantIds: string[];
  minSubtotal: number | null;
  minQuantity: number | null;
}

/** The code's value, if it is an active "amount off" code; else an error for the customer. */
async function lookupCode(admin: Admin, code: string): Promise<CodeRule | { error: string }> {
  const res = await admin.graphql(
    `#graphql
    query ForgottenCodeLookup($code: String!) {
      codeDiscountNodeByCode(code: $code) {
        codeDiscount {
          __typename
          ... on DiscountCodeBasic {
            status
            minimumRequirement {
              ... on DiscountMinimumSubtotal { greaterThanOrEqualToSubtotal { amount } }
              ... on DiscountMinimumQuantity { greaterThanOrEqualToQuantity }
            }
            customerGets {
              value {
                ... on DiscountPercentage { percentage }
                ... on DiscountAmount { amount { amount } appliesOnEachItem }
              }
              items {
                ... on AllDiscountItems { allItems }
                ... on DiscountProducts {
                  products(first: 100) { nodes { id } }
                  productVariants(first: 100) { nodes { id } }
                }
              }
            }
          }
        }
      }
    }`,
    { variables: { code } },
  );
  const { data } = await res.json();
  // Loose shape: the union types don't help with these optional fragments.
  const d = data?.codeDiscountNodeByCode?.codeDiscount as
    | {
        __typename: string;
        status?: string;
        minimumRequirement?: {
          greaterThanOrEqualToSubtotal?: { amount: string };
          greaterThanOrEqualToQuantity?: string;
        } | null;
        customerGets?: {
          value?: { percentage?: number; amount?: { amount: string }; appliesOnEachItem?: boolean };
          items?: { allItems?: boolean; products?: { nodes: Array<{ id: string }> }; productVariants?: { nodes: Array<{ id: string }> } };
        };
      }
    | undefined;
  if (!d) return { error: "We couldn't find that discount code." };
  if (d.__typename !== "DiscountCodeBasic") return { error: "This code can't be applied after checkout." };
  if (d.status !== "ACTIVE") return { error: "This discount code isn't active." };

  const value = d.customerGets?.value ?? {};
  const items = d.customerGets?.items ?? {};
  const allItems = items.allItems === true;
  const productIds = (items.products?.nodes ?? []).map((n: { id: string }) => n.id);
  const variantIds = (items.productVariants?.nodes ?? []).map((n: { id: string }) => n.id);
  // Collection codes: we can't tell which items count, so don't guess.
  if (!allItems && !productIds.length && !variantIds.length) return { error: "This code can't be applied after checkout." };

  const min = d.minimumRequirement ?? {};
  return {
    percent: typeof value.percentage === "number" ? value.percentage : null,
    amount: value.amount ? money(value.amount) : null,
    eachItem: !!value.appliesOnEachItem,
    allItems,
    productIds,
    variantIds,
    minSubtotal: min.greaterThanOrEqualToSubtotal ? money(min.greaterThanOrEqualToSubtotal) : null,
    minQuantity: min.greaterThanOrEqualToQuantity ? Number(min.greaterThanOrEqualToQuantity) : null,
  };
}

/** What the code would have taken off this order, before the caps. */
function codeValue(rule: CodeRule, order: CustomerOrder, subtotal: number): { error: string } | { value: number } {
  const lines = rule.allItems
    ? order.lineItems
    : order.lineItems.filter((l) => (l.productId && rule.productIds.includes(l.productId)) || (l.variantId && rule.variantIds.includes(l.variantId)));
  const lineTotal = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  const qty = lines.reduce((sum, l) => sum + l.quantity, 0);
  if (!lines.length || lineTotal <= 0) return { error: "This code doesn't apply to the items in your order." };
  if (rule.minSubtotal !== null && subtotal < rule.minSubtotal) return { error: "Your order doesn't meet this code's minimum amount." };
  if (rule.minQuantity !== null && order.lineItems.reduce((s, l) => s + l.quantity, 0) < rule.minQuantity) {
    return { error: "Your order doesn't meet this code's minimum quantity." };
  }
  // The eligible items' share of the subtotal (the subtotal is after other discounts).
  const base = rule.allItems ? subtotal : Math.min(lineTotal, subtotal);
  let value = 0;
  if (rule.percent !== null) value = base * rule.percent;
  else if (rule.amount !== null) value = rule.eachItem ? rule.amount * qty : rule.amount;
  return { value: Math.min(value, base) };
}

async function storeCredit(admin: Admin, customerId: string, amount: number, currency: string) {
  const res = await admin.graphql(
    `#graphql
    mutation ForgottenCodeStoreCredit($id: ID!, $credit: StoreCreditAccountCreditInput!) {
      storeCreditAccountCredit(id: $id, creditInput: $credit) {
        storeCreditAccountTransaction { id }
        userErrors { field message }
      }
    }`,
    { variables: { id: customerId, credit: { creditAmount: { amount: amount.toFixed(2), currencyCode: currency as CurrencyCode } } } },
  );
  const json = await res.json();
  const err = userError(json.data?.storeCreditAccountCredit?.userErrors) ?? ((json as { errors?: unknown }).errors ? "Store credit isn't available." : null);
  return err ? { ok: false as const, error: err } : { ok: true as const };
}

async function refundPayment(admin: Admin, orderId: string, sale: NonNullable<OrderMoney["sale"]>, amount: number, code: string) {
  const res = await admin.graphql(
    `#graphql
    mutation ForgottenCodeRefund($input: RefundInput!) {
      refundCreate(input: $input) {
        refund { id }
        userErrors { field message }
      }
    }`,
    {
      variables: {
        input: {
          orderId,
          notify: true,
          note: `Forgotten discount code ${code} (Amplio)`,
          transactions: [{ orderId, parentId: sale.id, gateway: sale.gateway, kind: "REFUND" as OrderTransactionKind, amount: amount.toFixed(2) }],
        },
      },
    },
  );
  const json = await res.json();
  const err = userError(json.data?.refundCreate?.userErrors) ?? ((json as { errors?: unknown }).errors ? "Refund failed." : null);
  return err ? { ok: false as const, error: err } : { ok: true as const };
}

export async function applyForgottenCode(
  admin: Admin,
  shop: string,
  order: CustomerOrder,
  settings: ShopSettings,
  rawCode: string,
): Promise<Result> {
  const code = rawCode.trim().slice(0, 100);
  if (!code) return { ok: false, error: "Enter a discount code." };
  if (isExcludedCode(settings, code)) return { ok: false, error: "This code can't be applied after checkout." };
  if (await codeAlreadyUsed(shop, order.id)) return { ok: false, error: "A discount code was already applied to this order." };

  const info = await orderMoney(admin, order.id);
  if (!info) return { ok: false, error: "Order not found." };
  if (info.usedCodes.length) return { ok: false, error: "Your order already has a discount code." };

  const rule = await lookupCode(admin, code);
  if ("error" in rule) return { ok: false, error: rule.error };
  const calc = codeValue(rule, order, info.subtotal);
  if ("error" in calc) return { ok: false, error: calc.error };

  // Caps from the App block: the lower one wins.
  let amount = calc.value;
  if (settings.discountMaxCredit !== null) amount = Math.min(amount, settings.discountMaxCredit);
  if (settings.discountMaxPercent !== null) amount = Math.min(amount, (info.subtotal * settings.discountMaxPercent) / 100);
  amount = Math.floor(amount * 100) / 100;
  if (amount <= 0) return { ok: false, error: "This code doesn't take anything off your order." };

  const details = `${code.toUpperCase()}: ${amount.toFixed(2)} ${info.currency}`;
  if (settings.discountRefundMethod === "STORE_CREDIT" && order.customerId) {
    const r = await storeCredit(admin, order.customerId, amount, info.currency);
    if (r.ok) return { ok: true, amount, currency: info.currency, method: "STORE_CREDIT", details: `${details} as store credit` };
  }
  if (info.sale) {
    const r = await refundPayment(admin, order.id, { ...info.sale, amount: info.sale.amount }, Math.min(amount, info.sale.amount), code);
    if (r.ok) return { ok: true, amount, currency: info.currency, method: "ORIGINAL_PAYMENT", details: `${details} refunded to the original payment` };
  }
  // Approved, but the money has to be sent by the merchant.
  return { ok: true, amount, currency: info.currency, method: "MANUAL", details: `${details} - refund it manually` };
}
