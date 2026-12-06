/** Settings → Checkout: free-shipping bar thresholds. Client-safe. */

export interface Threshold {
  code: string; // country "DK" or currency "DKK"
  threshold: number; // major units in the checkout currency; 0 = never pays shipping
}

export interface FreeShipping {
  countries: Threshold[];
  currencies: Threshold[];
  hidden: string[]; // country codes with no free shipping at all
}

const isThreshold = (v: unknown): v is Threshold =>
  typeof v === "object" && v !== null && typeof (v as Threshold).code === "string" && typeof (v as Threshold).threshold === "number";

export function parseFreeShipping(json: string | null | undefined): FreeShipping {
  try {
    const v = JSON.parse(json || "{}");
    return {
      countries: Array.isArray(v.countries) ? v.countries.filter(isThreshold) : [],
      currencies: Array.isArray(v.currencies) ? v.currencies.filter(isThreshold) : [],
      hidden: Array.isArray(v.hidden) ? v.hidden.filter((c: unknown) => typeof c === "string") : [],
    };
  } catch {
    return { countries: [], currencies: [], hidden: [] };
  }
}

/**
 * Threshold for a checkout, or null when the bar should be hidden.
 * Hidden markets win, then the country override, then the currency default.
 */
export function thresholdFor(fs: FreeShipping, countryCode: string, currencyCode: string): number | null {
  const country = countryCode.toUpperCase();
  if (fs.hidden.includes(country)) return null;
  const byCountry = fs.countries.find((c) => c.code === country);
  if (byCountry) return byCountry.threshold > 0 ? byCountry.threshold : null;
  const byCurrency = fs.currencies.find((c) => c.code === currencyCode.toUpperCase());
  return byCurrency && byCurrency.threshold > 0 ? byCurrency.threshold : null;
}
