import crypto from "node:crypto";
import db from "../db.server";
import { unauthenticated } from "../shopify.server";
import type { ShopSettings } from "@prisma/client";

/**
 * "Download invoice" on the order status page: a link signed for one order that works
 * for an hour, and the printable invoice it opens (Analytics: Invoice Downloads).
 */

const TTL_MS = 60 * 60 * 1000;
const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

const sign = (payload: string, secret: string) =>
  crypto.createHmac("sha256", secret).update(`invoice:${payload}`).digest("base64url");

/** `<payload>.<signature>`; null without a secret (links must not be forgeable). */
export function signInvoiceToken(
  shop: string,
  orderId: string,
  { secret = process.env.SHOPIFY_API_SECRET ?? "", now = Date.now(), ttlMs = TTL_MS } = {},
) {
  const numeric = orderId.split("/").pop() ?? "";
  if (!secret || !SHOP_RE.test(shop) || !/^\d+$/.test(numeric)) return null;
  const payload = Buffer.from(JSON.stringify({ s: shop, o: numeric, e: Math.floor((now + ttlMs) / 1000) })).toString(
    "base64url",
  );
  return `${payload}.${sign(payload, secret)}`;
}

/** The shop and order a token was signed for, or null when it's forged, malformed or expired. */
export function verifyInvoiceToken(token: string, { secret = process.env.SHOPIFY_API_SECRET ?? "", now = Date.now() } = {}) {
  const [payload, sig, extra] = String(token).split(".");
  if (!secret || !payload || !sig || extra !== undefined) return null;
  const expected = sign(payload, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const { s, o, e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { s?: unknown; o?: unknown; e?: unknown };
    if (typeof s !== "string" || !SHOP_RE.test(s) || typeof o !== "string" || !/^\d+$/.test(o)) return null;
    if (typeof e !== "number" || e * 1000 < now) return null;
    return { shop: s, orderId: `gid://shopify/Order/${o}` };
  } catch {
    return null;
  }
}

/** The link the order status page opens (null when it can't be signed). */
export function invoiceUrl(shop: string, orderId: string) {
  const token = signInvoiceToken(shop, orderId);
  const base = (process.env.SHOPIFY_APP_URL ?? "").replace(/\/$/, "");
  return token && base ? `${base}/invoice/${token}` : null;
}

type Money = { presentmentMoney?: { amount?: string } } | null | undefined;
type Postal = {
  name?: string | null;
  company?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  zip?: string | null;
  province?: string | null;
  country?: string | null;
} | null;

export interface InvoiceData {
  shop: { name: string; email: string; address: Postal; timeZone: string };
  companyNumber: string;
  footer: string;
  order: {
    name: string;
    date: string;
    email: string | null;
    locale: string;
    currency: string;
    taxesIncluded: boolean;
    cancelled: boolean;
    paymentStatus: string;
    billing: Postal;
    shipping: Postal;
    lines: Array<{ title: string; variant: string; sku: string; quantity: number; unit: number; total: number }>;
    shippingLines: Array<{ title: string; amount: number }>;
    taxes: Array<{ title: string; rate: number | null; amount: number }>;
    subtotal: number;
    shippingTotal: number;
    discounts: number;
    tax: number;
    total: number;
  };
}

const amount = (m: Money) => Number(m?.presentmentMoney?.amount) || 0;

/** The order as it stands now (after edits), in the customer's currency. Null when it's gone. */
export async function loadInvoice(shop: string, orderId: string, settings: ShopSettings): Promise<InvoiceData | null> {
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(
    `#graphql
    query InvoiceOrder($id: ID!) {
      shop {
        name
        email
        contactEmail
        ianaTimezone
        shopAddress { company address1 address2 city zip province country }
      }
      order(id: $id) {
        id
        name
        processedAt
        email
        customerLocale
        presentmentCurrencyCode
        taxesIncluded
        cancelledAt
        displayFinancialStatus
        billingAddress { name company address1 address2 city zip province country }
        shippingAddress { name company address1 address2 city zip province country }
        lineItems(first: 100) {
          nodes {
            title
            variantTitle
            sku
            currentQuantity
            originalUnitPriceSet { presentmentMoney { amount } }
            discountedUnitPriceAfterAllDiscountsSet { presentmentMoney { amount } }
          }
        }
        shippingLines(first: 10) {
          nodes { title isRemoved currentDiscountedPriceSet { presentmentMoney { amount } } }
        }
        currentTaxLines { title ratePercentage priceSet { presentmentMoney { amount } } }
        currentSubtotalPriceSet { presentmentMoney { amount } }
        currentShippingPriceSet { presentmentMoney { amount } }
        currentTotalDiscountsSet { presentmentMoney { amount } }
        currentTotalTaxSet { presentmentMoney { amount } }
        currentTotalPriceSet { presentmentMoney { amount } }
      }
    }`,
    { variables: { id: orderId } },
  );
  const data = (await res.json()).data as
    | {
        shop: { name: string; email?: string; contactEmail?: string; ianaTimezone?: string; shopAddress?: Postal };
        order: {
          name: string;
          processedAt: string;
          email?: string | null;
          customerLocale?: string | null;
          presentmentCurrencyCode: string;
          taxesIncluded: boolean;
          cancelledAt?: string | null;
          displayFinancialStatus?: string | null;
          billingAddress?: Postal;
          shippingAddress?: Postal;
          lineItems: {
            nodes: Array<{
              title: string;
              variantTitle?: string | null;
              sku?: string | null;
              currentQuantity: number;
              originalUnitPriceSet?: Money;
              discountedUnitPriceAfterAllDiscountsSet?: Money;
            }>;
          };
          shippingLines: { nodes: Array<{ title: string; isRemoved?: boolean; currentDiscountedPriceSet?: Money }> };
          currentTaxLines?: Array<{ title: string; ratePercentage?: number | null; priceSet?: Money }>;
          currentSubtotalPriceSet?: Money;
          currentShippingPriceSet?: Money;
          currentTotalDiscountsSet?: Money;
          currentTotalTaxSet?: Money;
          currentTotalPriceSet?: Money;
        } | null;
      }
    | undefined;
  const o = data?.order;
  if (!data || !o) return null;
  return {
    shop: {
      name: data.shop.name,
      email: data.shop.contactEmail || data.shop.email || "",
      address: data.shop.shopAddress ?? null,
      timeZone: data.shop.ianaTimezone || "UTC",
    },
    companyNumber: settings.invoiceCompanyNumber.trim(),
    footer: settings.invoiceFooter.trim(),
    order: {
      name: o.name,
      date: o.processedAt,
      email: o.email ?? null,
      locale: o.customerLocale || "en",
      currency: o.presentmentCurrencyCode,
      taxesIncluded: o.taxesIncluded,
      cancelled: !!o.cancelledAt,
      paymentStatus: o.displayFinancialStatus ?? "",
      billing: o.billingAddress ?? null,
      shipping: o.shippingAddress ?? null,
      lines: o.lineItems.nodes
        .filter((l) => l.currentQuantity > 0)
        .map((l) => {
          const unitAfter = amount(l.discountedUnitPriceAfterAllDiscountsSet);
          return {
            title: l.title,
            variant: l.variantTitle && l.variantTitle !== "Default Title" ? l.variantTitle : "",
            sku: l.sku ?? "",
            quantity: l.currentQuantity,
            unit: amount(l.originalUnitPriceSet),
            total: Math.round(unitAfter * l.currentQuantity * 100) / 100,
          };
        }),
      shippingLines: o.shippingLines.nodes
        .filter((s) => !s.isRemoved)
        .map((s) => ({ title: s.title, amount: amount(s.currentDiscountedPriceSet) })),
      taxes: (o.currentTaxLines ?? []).map((t) => ({
        title: t.title,
        rate: typeof t.ratePercentage === "number" ? t.ratePercentage : null,
        amount: amount(t.priceSet),
      })),
      subtotal: amount(o.currentSubtotalPriceSet),
      shippingTotal: amount(o.currentShippingPriceSet),
      discounts: amount(o.currentTotalDiscountsSet),
      tax: amount(o.currentTotalTaxSet),
      total: amount(o.currentTotalPriceSet),
    },
  };
}

/** Counts a download or print (Analytics: Invoice Downloads). Never throws. */
export async function logInvoiceDownload(shop: string, orderId: string, orderName: string) {
  await db.customerEvent
    .create({ data: { shop, orderId, orderName, type: "INVOICE" } })
    .catch((e) => console.error("invoice download log", e));
}

const LABELS = {
  en: {
    invoice: "Invoice",
    number: "Invoice number",
    date: "Date",
    status: "Payment status",
    billTo: "Billing address",
    shipTo: "Shipping address",
    item: "Item",
    qty: "Qty",
    unit: "Unit price",
    total: "Total",
    subtotal: "Subtotal",
    shipping: "Shipping",
    tax: "Tax",
    taxIncluded: "included",
    discounts: "Includes discounts of",
    grandTotal: "Total",
    cancelled: "This order was cancelled.",
    print: "Print / Save as PDF",
    company: "Company / VAT no.",
    sku: "SKU",
  },
  da: {
    invoice: "Faktura",
    number: "Fakturanummer",
    date: "Dato",
    status: "Betalingsstatus",
    billTo: "Faktureringsadresse",
    shipTo: "Leveringsadresse",
    item: "Vare",
    qty: "Antal",
    unit: "Stykpris",
    total: "I alt",
    subtotal: "Subtotal",
    shipping: "Fragt",
    tax: "Moms",
    taxIncluded: "inkluderet",
    discounts: "Inklusive rabatter på",
    grandTotal: "I alt",
    cancelled: "Denne ordre er annulleret.",
    print: "Udskriv / Gem som PDF",
    company: "CVR-/momsnr.",
    sku: "Varenr.",
  },
} as const;

/** Shopify's payment statuses in Danish (English is the status itself, e.g. "Partially paid"). */
const PAYMENT_DA: Record<string, string> = {
  PAID: "Betalt",
  PENDING: "Afventer betaling",
  AUTHORIZED: "Godkendt",
  PARTIALLY_PAID: "Delvist betalt",
  PARTIALLY_REFUNDED: "Delvist refunderet",
  REFUNDED: "Refunderet",
  VOIDED: "Annulleret",
  EXPIRED: "Udløbet",
};

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const addressLines = (a: Postal) =>
  a
    ? [a.name, a.company, a.address1, a.address2, [a.zip, a.city].filter(Boolean).join(" "), a.province, a.country]
        .map((l) => (l ?? "").trim())
        .filter(Boolean)
    : [];

/** The printable invoice page (plain HTML, no scripts besides the print button). */
export function renderInvoiceHtml(d: InvoiceData) {
  const o = d.order;
  const da = o.locale.toLowerCase().startsWith("da");
  const L = da ? LABELS.da : LABELS.en;
  const locale = da ? "da-DK" : o.locale || "en";
  const money = (n: number) => {
    try {
      return new Intl.NumberFormat(locale, { style: "currency", currency: o.currency }).format(n);
    } catch {
      return `${n.toFixed(2)} ${o.currency}`;
    }
  };
  let date = o.date.slice(0, 10);
  try {
    date = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: d.shop.timeZone }).format(new Date(o.date));
  } catch {
    /* keep the ISO date */
  }
  const e = escapeHtml;
  const block = (lines: string[]) => lines.map((l) => `<div>${e(l)}</div>`).join("");
  const status = o.paymentStatus
    ? (da ? PAYMENT_DA[o.paymentStatus] : undefined) ??
      o.paymentStatus.charAt(0) + o.paymentStatus.slice(1).toLowerCase().replace(/_/g, " ")
    : "";
  const rows = o.lines
    .map(
      (l) => `<tr>
        <td><div class="t">${e(l.title)}</div>${l.variant ? `<div class="m">${e(l.variant)}</div>` : ""}${
          l.sku ? `<div class="m">${e(L.sku)}: ${e(l.sku)}</div>` : ""
        }</td>
        <td class="n">${l.quantity}</td>
        <td class="n">${e(money(l.unit))}</td>
        <td class="n">${e(money(l.total))}</td>
      </tr>`,
    )
    .join("");
  const taxRows = o.taxes
    .map((t) => {
      const rate = t.rate !== null ? ` ${t.rate}%` : "";
      // "Moms 25%", not "Moms (Moms 25%)", when the tax is named like the label.
      const own = t.title && t.title.toLowerCase() !== L.tax.toLowerCase();
      const name = own ? `${L.tax} (${t.title}${rate})` : `${L.tax}${rate}`;
      return `<tr><td>${e(name)}${o.taxesIncluded ? `, ${e(L.taxIncluded)}` : ""}</td><td class="n">${e(money(t.amount))}</td></tr>`;
    })
    .join("");
  return `<!doctype html>
<html lang="${da ? "da" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${e(L.invoice)} ${e(o.name)} · ${e(d.shop.name)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f1f1f1;color:#202223;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  .page{max-width:800px;margin:24px auto;background:#fff;padding:40px;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.12)}
  .bar{max-width:800px;margin:24px auto 0;display:flex;justify-content:flex-end}
  button{font:inherit;font-weight:600;padding:8px 16px;border:0;border-radius:8px;background:#202223;color:#fff;cursor:pointer}
  h1{margin:0 0 4px;font-size:28px}
  .top{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap;margin-bottom:32px}
  .meta div{display:flex;gap:12px;justify-content:space-between}
  .meta span:first-child{color:#6d7175}
  .addr{display:flex;gap:48px;flex-wrap:wrap;margin-bottom:32px}
  .addr h2,.from h2{margin:0 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#6d7175}
  .from{margin-bottom:24px}
  table{width:100%;border-collapse:collapse}
  th{text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#6d7175;border-bottom:1px solid #e1e3e5;padding:8px 0}
  td{padding:10px 0;border-bottom:1px solid #f1f2f3;vertical-align:top}
  .n{text-align:right;white-space:nowrap;padding-left:16px}
  .t{font-weight:600}.m{color:#6d7175;font-size:13px}
  .sum{margin-left:auto;width:min(340px,100%);margin-top:16px}
  .sum td{border:0;padding:4px 0}
  .sum .g td{font-size:18px;font-weight:700;border-top:1px solid #e1e3e5;padding-top:10px}
  .note{margin-top:8px;color:#6d7175;font-size:13px;text-align:right}
  .cancel{margin-bottom:24px;padding:10px 14px;border-radius:8px;background:#fff1f0;color:#8e1f0b;font-weight:600}
  .foot{margin-top:40px;padding-top:16px;border-top:1px solid #e1e3e5;color:#6d7175;font-size:13px;white-space:pre-line}
  @media print{body{background:#fff}.bar{display:none}.page{margin:0;box-shadow:none;border-radius:0;padding:0}}
</style>
</head>
<body>
<div class="bar"><button type="button" onclick="window.print()">${e(L.print)}</button></div>
<main class="page">
  ${o.cancelled ? `<div class="cancel">${e(L.cancelled)}</div>` : ""}
  <div class="top">
    <div>
      <h1>${e(L.invoice)}</h1>
      <div class="from">
        <div class="t">${e(d.shop.name)}</div>
        ${block(addressLines(d.shop.address).filter((l) => l !== d.shop.name))}
        ${d.shop.email ? `<div>${e(d.shop.email)}</div>` : ""}
        ${d.companyNumber ? `<div>${e(L.company)}: ${e(d.companyNumber)}</div>` : ""}
      </div>
    </div>
    <div class="meta">
      <div><span>${e(L.number)}</span><span>${e(o.name)}</span></div>
      <div><span>${e(L.date)}</span><span>${e(date)}</span></div>
      ${status ? `<div><span>${e(L.status)}</span><span>${e(status)}</span></div>` : ""}
    </div>
  </div>
  <div class="addr">
    ${o.billing ? `<div><h2>${e(L.billTo)}</h2>${block(addressLines(o.billing))}${o.email ? `<div>${e(o.email)}</div>` : ""}</div>` : ""}
    ${o.shipping ? `<div><h2>${e(L.shipTo)}</h2>${block(addressLines(o.shipping))}</div>` : ""}
  </div>
  <table>
    <thead><tr><th>${e(L.item)}</th><th class="n">${e(L.qty)}</th><th class="n">${e(L.unit)}</th><th class="n">${e(L.total)}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <table class="sum">
    <tr><td>${e(L.subtotal)}</td><td class="n">${e(money(o.subtotal))}</td></tr>
    ${o.shippingLines.length || o.shippingTotal ? `<tr><td>${e(L.shipping)}${o.shippingLines.length === 1 ? ` (${e(o.shippingLines[0].title)})` : ""}</td><td class="n">${e(money(o.shippingTotal))}</td></tr>` : ""}
    ${taxRows || (o.tax ? `<tr><td>${e(L.tax)}${o.taxesIncluded ? `, ${e(L.taxIncluded)}` : ""}</td><td class="n">${e(money(o.tax))}</td></tr>` : "")}
    <tr class="g"><td>${e(L.grandTotal)}</td><td class="n">${e(money(o.total))}</td></tr>
  </table>
  ${o.discounts > 0 ? `<div class="note">${e(L.discounts)} ${e(money(o.discounts))}</div>` : ""}
  ${d.footer ? `<div class="foot">${e(d.footer)}</div>` : ""}
</main>
</body>
</html>`;
}
