/**
 * Address validation with Google's Address Validation API: which countries it covers,
 * and how its answer becomes what the customer sees (client-safe, testable).
 *   OK       nothing to show
 *   SUGGEST  "Did you mean …?" with Google's corrected street, city and postcode
 *   FIX      "We couldn't confirm your shipping address"
 */

/** Regions Google's Address Validation API covers (developers.google.com/maps/documentation/address-validation/coverage). */
export const SUPPORTED_REGIONS = [
  "AR", "AT", "AU", "BE", "BG", "BR", "CA", "CH", "CL", "CO", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GB", "HR", "HU",
  "IE", "IN", "IT", "JP", "LT", "LU", "LV", "MX", "MY", "NL", "NO", "NZ", "PL", "PR", "PT", "SE", "SG", "SI", "SK", "US",
] as const;

/** Tag on orders whose address is still unconfirmed, so they can be held before fulfilment. */
export const ADDRESS_TAG = "Amplio: check address";

export type AddressVerdict = "OK" | "SUGGEST" | "FIX";

export interface AddressSuggestion {
  address1: string;
  address2: string;
  city: string;
  zip: string;
}

/** The parts of Google's `result` this uses. */
export interface GoogleValidation {
  verdict?: {
    validationGranularity?: string;
    addressComplete?: boolean;
    hasUnconfirmedComponents?: boolean;
    hasInferredComponents?: boolean;
    hasReplacedComponents?: boolean;
    hasSpellCorrectedComponents?: boolean;
    possibleNextAction?: string;
  };
  address?: {
    formattedAddress?: string;
    postalAddress?: { postalCode?: string; locality?: string; addressLines?: string[] };
    addressComponents?: Array<{ componentType?: string; confirmationLevel?: string }>;
    missingComponentTypes?: string[];
  };
}

/** The countries to check: the saved list (supported ones only), or every supported region. */
export function regionsToCheck(saved: string | null | undefined): string[] {
  let list: unknown = [];
  try {
    list = JSON.parse(saved || "[]");
  } catch {
    /* every region */
  }
  const picked = Array.isArray(list)
    ? list.map((c) => String(c).toUpperCase()).filter((c) => (SUPPORTED_REGIONS as readonly string[]).includes(c))
    : [];
  return picked.length ? picked : [...SUPPORTED_REGIONS];
}

/** Parts of an address that must be found for it to be deliverable. */
const IMPORTANT = new Set(["street_number", "route", "postal_code", "locality", "postal_town"]);

/**
 * Case, accents, punctuation and spacing don't count as a difference, and nor do the
 * usual plain spellings of letters like ø and æ ("Kobenhavn" = "København").
 */
const norm = (s: string | null | undefined) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ß/g, "ss")
    .replace(/đ/g, "d")
    .replace(/ł/g, "l")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "");

export function classifyVerdict(
  result: GoogleValidation,
  original: { address1?: string | null; address2?: string | null; city?: string | null; zip?: string | null },
): { verdict: AddressVerdict; suggestion: AddressSuggestion | null } {
  const v = result.verdict ?? {};
  const a = result.address ?? {};
  const missing = (a.missingComponentTypes ?? []).filter((t) => IMPORTANT.has(t));
  const suspicious = (a.addressComponents ?? []).filter(
    (c) => c.confirmationLevel === "UNCONFIRMED_AND_SUSPICIOUS" && IMPORTANT.has(c.componentType ?? ""),
  );
  const granularity = v.validationGranularity ?? "";
  if (!v.addressComplete || missing.length || suspicious.length || granularity === "OTHER" || granularity === "ROUTE") {
    return { verdict: "FIX", suggestion: null };
  }
  if (v.hasReplacedComponents || v.hasSpellCorrectedComponents || v.hasInferredComponents) {
    const p = a.postalAddress ?? {};
    const lines = (p.addressLines ?? []).map((l) => l.trim()).filter(Boolean);
    const suggestion: AddressSuggestion = {
      address1: lines[0] ?? String(original.address1 ?? ""),
      address2: lines.length > 1 ? lines.slice(1).join(", ") : String(original.address2 ?? ""),
      city: p.locality?.trim() || String(original.city ?? ""),
      zip: p.postalCode?.trim() || String(original.zip ?? ""),
    };
    const sameStreet =
      norm(`${suggestion.address1} ${suggestion.address2}`) === norm(`${original.address1 ?? ""} ${original.address2 ?? ""}`);
    if (sameStreet && norm(suggestion.city) === norm(original.city) && norm(suggestion.zip) === norm(original.zip)) {
      return { verdict: "OK", suggestion: null };
    }
    return { verdict: "SUGGEST", suggestion };
  }
  return { verdict: "OK", suggestion: null };
}

export function parseSuggestion(json: string | null | undefined): AddressSuggestion | null {
  try {
    const s = JSON.parse(json || "null") as Partial<AddressSuggestion> | null;
    if (!s || typeof s.address1 !== "string" || !s.address1) return null;
    return { address1: s.address1, address2: String(s.address2 ?? ""), city: String(s.city ?? ""), zip: String(s.zip ?? "") };
  } catch {
    return null;
  }
}

/** The suggestion as the customer reads it: street, extra line, postcode and city. */
export const suggestionLines = (s: AddressSuggestion) =>
  [s.address1, s.address2, [s.zip, s.city].filter(Boolean).join(" ")].filter(Boolean);
