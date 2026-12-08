import { unauthenticated } from "../shopify.server";
import type { CustomerOrder } from "./order-edit.server";

/**
 * Order changes customers make from the thank-you page block: contact
 * details, quantities (up or down) and option swaps. Changes that raise the
 * total return the amount due and Shopify's payment link.
 */

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

const userError = (errors?: Array<{ message: string }> | null) =>
  errors && errors.length ? errors.map((e) => e.message).join(", ") : null;

const numeric = (gid: string) => gid.split("/").pop();

export async function updateContact(admin: Admin, order: CustomerOrder, input: { email?: string; phone?: string }) {
  const email = String(input.email ?? "")
    .trim()
    .slice(0, 254);
  const phone = String(input.phone ?? "")
    .trim()
    .slice(0, 30);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false as const, error: "Enter a valid email address." };
  if (phone && !/^\+?[\d\s()-]{6,}$/.test(phone)) return { ok: false as const, error: "Enter a valid phone number." };

  const res = await admin.graphql(
    `#graphql
    mutation CustomerUpdateContact($input: OrderInput!) {
      orderUpdate(input: $input) {
        order { id }
        userErrors { field message }
      }
    }`,
    { variables: { input: { id: order.id, email, ...(phone ? { phone } : {}) } } },
  );
  const { data } = await res.json();
  const err = userError(data?.orderUpdate?.userErrors);
  if (err) return { ok: false as const, error: err };
  return { ok: true as const, details: [email, phone].filter(Boolean).join(", ") };
}

/** Variants a customer can switch each order line to (same product). */
export async function lineOptions(admin: Admin, order: CustomerOrder) {
  const productIds = [...new Set(order.lineItems.map((l) => l.productId).filter((id): id is string => !!id))];
  if (!productIds.length) return {};
  const res = await admin.graphql(
    `#graphql
    query ThankYouLineOptions($ids: [ID!]!) {
      nodes(ids: $ids) {
        ... on Product {
          id
          variants(first: 50) { nodes { id title price availableForSale } }
        }
      }
    }`,
    { variables: { ids: productIds.slice(0, 50) } },
  );
  const { data } = await res.json();
  type Node = { id?: string; variants?: { nodes: Array<{ id: string; title: string; price: string; availableForSale: boolean }> } };
  const out: Record<string, Array<{ id: string; title: string; price: number; available: boolean }>> = {};
  for (const n of (data?.nodes ?? []) as Array<Node | null>) {
    if (!n?.id || !n.variants) continue;
    const variants = n.variants.nodes.filter((v) => v.title !== "Default Title");
    if (variants.length < 2) continue;
    out[n.id] = variants.map((v) => ({ id: v.id, title: v.title, price: Number(v.price), available: v.availableForSale }));
  }
  return out;
}

async function begin(admin: Admin, order: CustomerOrder) {
  const res = await admin.graphql(
    `#graphql
    mutation ThankYouEditBegin($id: ID!) {
      orderEditBegin(id: $id) {
        calculatedOrder { id lineItems(first: 50) { nodes { id quantity } } }
        userErrors { field message }
      }
    }`,
    { variables: { id: order.id } },
  );
  const json = await res.json();
  const err = userError(json.data?.orderEditBegin?.userErrors);
  const calc = json.data?.orderEditBegin?.calculatedOrder;
  if (err || !calc) return { error: err || "Could not start the edit." };
  // Calculated line items share the numeric ID of the original line item.
  const byLine = new Map<string | undefined, string>(calc.lineItems.nodes.map((n: { id: string }) => [numeric(n.id), n.id]));
  return { id: calc.id as string, byLine };
}

async function setQty(admin: Admin, calcId: string, lineItemId: string, quantity: number) {
  const res = await admin.graphql(
    `#graphql
    mutation ThankYouSetQty($id: ID!, $lineItemId: ID!, $quantity: Int!) {
      orderEditSetQuantity(id: $id, lineItemId: $lineItemId, quantity: $quantity, restock: true) {
        calculatedOrder { id }
        userErrors { field message }
      }
    }`,
    { variables: { id: calcId, lineItemId, quantity } },
  );
  const json = await res.json();
  return userError(json.data?.orderEditSetQuantity?.userErrors);
}

async function commit(admin: Admin, calcId: string, note: string) {
  const res = await admin.graphql(
    `#graphql
    mutation ThankYouEditCommit($id: ID!, $note: String) {
      orderEditCommit(id: $id, notifyCustomer: true, staffNote: $note) {
        order {
          statusPageUrl
          totalOutstandingSet { presentmentMoney { amount currencyCode } }
          paymentCollectionDetails { additionalPaymentCollectionUrl }
        }
        userErrors { field message }
      }
    }`,
    { variables: { id: calcId, note } },
  );
  const json = await res.json();
  const err = userError(json.data?.orderEditCommit?.userErrors);
  const o = json.data?.orderEditCommit?.order;
  if (err || !o) return { error: err || "Could not save the order." };
  const due = o.totalOutstandingSet?.presentmentMoney;
  const amountDue = Number(due?.amount ?? 0);
  return {
    amountDue,
    currency: (due?.currencyCode as string) ?? null,
    paymentUrl:
      amountDue > 0 ? ((o.paymentCollectionDetails?.additionalPaymentCollectionUrl as string | null) ?? o.statusPageUrl ?? null) : null,
  };
}

/** New quantity per line (0 removes it, at most +10 over the current quantity). */
export async function setQuantities(admin: Admin, order: CustomerOrder, changes: Array<{ lineItemId: string; quantity: number }>) {
  const current = new Map(order.lineItems.map((l) => [l.id, l]));
  const valid = changes.filter((c) => {
    const line = current.get(c.lineItemId);
    return line && !line.free && c.quantity >= 0 && c.quantity <= line.quantity + 10 && c.quantity !== line.quantity;
  });
  if (!valid.length) return { ok: false as const, error: "Nothing to change." };
  const left = order.lineItems
    .filter((l) => !l.free)
    .reduce((n, l) => n + (valid.find((v) => v.lineItemId === l.id)?.quantity ?? l.quantity), 0);
  if (left === 0) return { ok: false as const, error: "To remove every item, cancel the order instead." };

  const calc = await begin(admin, order);
  if (calc.error !== undefined) return { ok: false as const, error: calc.error };
  const details: string[] = [];
  for (const c of valid) {
    const calcLine = calc.byLine.get(numeric(c.lineItemId));
    if (!calcLine) return { ok: false as const, error: "Item could not be found." };
    const err = await setQty(admin, calc.id, calcLine, c.quantity);
    if (err) return { ok: false as const, error: err };
    const line = current.get(c.lineItemId)!;
    details.push(`${line.title} ${line.quantity}→${c.quantity}`);
  }
  const done = await commit(admin, calc.id, "Quantities changed by customer via Amplio");
  if (done.error !== undefined) return { ok: false as const, error: done.error };
  return { ok: true as const, details: details.join(", "), ...done };
}

/** Replaces a line with another variant of the same product, same quantity. */
export async function swapVariant(admin: Admin, order: CustomerOrder, lineItemId: string, variantId: string) {
  const line = order.lineItems.find((l) => l.id === lineItemId);
  if (!line?.productId || line.free) return { ok: false as const, error: "This item can't be changed." };
  if (line.variantId === variantId) return { ok: false as const, error: "That option is already in your order." };
  const options = (await lineOptions(admin, order))[line.productId] ?? [];
  const next = options.find((v) => v.id === variantId);
  if (!next?.available) return { ok: false as const, error: "That option is sold out." };

  const calc = await begin(admin, order);
  if (calc.error !== undefined) return { ok: false as const, error: calc.error };
  const calcLine = calc.byLine.get(numeric(lineItemId));
  if (!calcLine) return { ok: false as const, error: "Item could not be found." };
  const removeErr = await setQty(admin, calc.id, calcLine, 0);
  if (removeErr) return { ok: false as const, error: removeErr };

  const res = await admin.graphql(
    `#graphql
    mutation ThankYouSwapAdd($id: ID!, $variantId: ID!, $quantity: Int!) {
      orderEditAddVariant(id: $id, variantId: $variantId, quantity: $quantity, allowDuplicates: true) {
        calculatedLineItem { id }
        userErrors { field message }
      }
    }`,
    { variables: { id: calc.id, variantId, quantity: line.quantity } },
  );
  const json = await res.json();
  const addErr = userError(json.data?.orderEditAddVariant?.userErrors);
  if (addErr) return { ok: false as const, error: addErr };

  const done = await commit(admin, calc.id, "Option swapped by customer via Amplio");
  if (done.error !== undefined) return { ok: false as const, error: done.error };
  return {
    ok: true as const,
    details: `${line.title}: ${line.variantTitle ?? ""} → ${next.title}`,
    title: `${line.title} (${next.title})`,
    ...done,
  };
}
