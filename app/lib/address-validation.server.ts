import db from "../db.server";
import type { AddressCheck, ShopSettings } from "@prisma/client";
import type { CustomerOrder } from "./order-edit.server";
import { decryptToken } from "./webshipper.server";
import {
  ADDRESS_TAG,
  classifyVerdict,
  parseSuggestion,
  regionsToCheck,
  suggestionLines,
  type GoogleValidation,
} from "./address-validation";

/**
 * Settings → Address Validation: each order's shipping address is checked once with
 * Google, while the customer can still change it on the thank-you or order status page.
 * A doubtful address shows the customer a suggestion or asks them to check it, and
 * (optionally) tags the order until it's resolved.
 */

type Admin = { graphql: (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response> };

const ENDPOINT = "https://addressvalidation.googleapis.com/v1:validateAddress";

export async function googleValidate(
  key: string,
  address: { regionCode: string; postalCode?: string | null; locality?: string | null; addressLines: string[] },
): Promise<{ ok: true; result: GoogleValidation } | { ok: false; error: string; permanent: boolean }> {
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key },
      body: JSON.stringify({
        address: {
          regionCode: address.regionCode,
          postalCode: address.postalCode || undefined,
          locality: address.locality || undefined,
          addressLines: address.addressLines,
        },
      }),
      signal: AbortSignal.timeout(6000),
    });
    const body = (await res.json().catch(() => null)) as { result?: GoogleValidation; error?: { message?: string } } | null;
    if (!res.ok) {
      // 4xx: a bad key, the API not enabled, an unsupported region: asking again won't help.
      return { ok: false, error: body?.error?.message || `Google answered ${res.status}`, permanent: res.status < 500 };
    }
    return { ok: true, result: body?.result ?? {} };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Google couldn't be reached", permanent: false };
  }
}

/** Settings → Test: a known US address, so any working key passes. */
export async function testGoogleKey(key: string) {
  const r = await googleValidate(key, {
    regionCode: "US",
    postalCode: "94043",
    locality: "Mountain View",
    addressLines: ["1600 Amphitheatre Pkwy"],
  });
  return r.ok ? { ok: true as const } : { ok: false as const, error: r.error };
}

async function setTag(admin: Admin, orderId: string, on: boolean) {
  const res = await admin.graphql(
    on
      ? `#graphql
        mutation AddressTagAdd($id: ID!, $tags: [String!]!) {
          tagsAdd(id: $id, tags: $tags) { userErrors { field message } }
        }`
      : `#graphql
        mutation AddressTagRemove($id: ID!, $tags: [String!]!) {
          tagsRemove(id: $id, tags: $tags) { userErrors { field message } }
        }`,
    { variables: { id: orderId, tags: [ADDRESS_TAG] } },
  );
  const json = await res.json();
  const errors = (json.data?.tagsAdd ?? json.data?.tagsRemove)?.userErrors ?? [];
  if (errors.length) throw new Error(errors.map((e: { message: string }) => e.message).join(", "));
}

/**
 * The order's address check: the saved one, or a new one when validation is on, the
 * order can still be edited and it ships to a country that's checked. Never throws.
 */
export async function checkOrderAddress(
  shop: string,
  settings: ShopSettings,
  order: CustomerOrder,
  admin: Admin,
  editable: boolean,
): Promise<AddressCheck | null> {
  try {
    const saved = await db.addressCheck.findUnique({ where: { shop_orderId: { shop, orderId: order.id } } });
    if (saved) return saved;
    const a = order.shippingAddress;
    const country = (order.countryCode ?? "").toUpperCase();
    if (!settings.addressValidationEnabled || !settings.googleAddressKey || !editable) return null;
    if (!a?.address1 || !regionsToCheck(settings.addressValidationCountries).includes(country)) return null;

    const r = await googleValidate(decryptToken(settings.googleAddressKey), {
      regionCode: country,
      postalCode: a.zip,
      locality: a.city,
      addressLines: [a.address1, a.address2].filter((l): l is string => !!l && !!l.trim()),
    });
    if (!r.ok) {
      console.error("address validation", shop, order.name, r.error);
      if (!r.permanent) return null; // try again on the next page view
    }
    const { verdict, suggestion } = r.ok ? classifyVerdict(r.result, a) : { verdict: "ERROR" as const, suggestion: null };
    let row = await db.addressCheck
      .create({
        data: {
          shop,
          orderId: order.id,
          orderName: order.name,
          countryCode: country,
          verdict,
          suggestion: suggestion ? JSON.stringify(suggestion) : "",
        },
      })
      // Both pages checked at once: keep the first.
      .catch(() => db.addressCheck.findUnique({ where: { shop_orderId: { shop, orderId: order.id } } }));
    if (row && (verdict === "SUGGEST" || verdict === "FIX") && settings.addressValidationTag && !row.tagged) {
      await setTag(admin, order.id, true)
        .then(async () => {
          row = await db.addressCheck.update({ where: { id: row!.id }, data: { tagged: true } });
        })
        .catch((e) => console.error("address tag", shop, order.name, e));
    }
    return row;
  } catch (e) {
    console.error("address check", shop, order.name, e);
    return null;
  }
}

/** What the customer sees: a suggestion or a request to check the address, while it's open. */
export function customerAddressCheck(row: AddressCheck | null, canChangeAddress: boolean) {
  if (!row || row.outcome !== "PENDING" || !canChangeAddress) return null;
  if (row.verdict === "FIX") return { kind: "FIX" as const, lines: [] as string[] };
  if (row.verdict === "SUGGEST") {
    const s = parseSuggestion(row.suggestion);
    return s ? { kind: "SUGGEST" as const, lines: suggestionLines(s) } : null;
  }
  return null;
}

/**
 * The customer dealt with it: used the suggestion, changed the address themselves, or
 * confirmed it as entered. Removes the tag. Never throws.
 */
export async function resolveAddressCheck(
  shop: string,
  admin: Admin,
  orderId: string,
  outcome: "SUGGESTION_USED" | "FIXED" | "CONFIRMED",
) {
  try {
    const row = await db.addressCheck.findUnique({ where: { shop_orderId: { shop, orderId } } });
    if (!row || row.outcome !== "PENDING" || (row.verdict !== "SUGGEST" && row.verdict !== "FIX")) return;
    await db.addressCheck.update({ where: { id: row.id }, data: { outcome } });
    if (row.tagged) {
      await setTag(admin, orderId, false)
        .then(() => db.addressCheck.update({ where: { id: row.id }, data: { tagged: false } }))
        .catch((e) => console.error("address untag", shop, orderId, e));
    }
  } catch (e) {
    console.error("address resolve", shop, orderId, e);
  }
}

/** The suggestion saved for an order (to apply it). */
export async function savedSuggestion(shop: string, orderId: string) {
  const row = await db.addressCheck.findUnique({ where: { shop_orderId: { shop, orderId } } });
  return row && row.outcome === "PENDING" && row.verdict === "SUGGEST" ? parseSuggestion(row.suggestion) : null;
}
