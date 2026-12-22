/**
 * "Test connection" for the recommendation and shipping integrations. Each one
 * makes one cheap call and answers in plain words; none of them throws.
 */

export type CheckResult = { ok: boolean; message: string };

const failed = (e: unknown, service: string): CheckResult => ({
  ok: false,
  message:
    e instanceof Error && e.name === "TimeoutError"
      ? `${service} didn't answer in time. Try again in a moment.`
      : `Couldn't reach ${service}.`,
});

/** Clerk.io: the public key on a tiny "popular products" call. */
export async function testClerk(publicKey: string): Promise<CheckResult> {
  if (!publicKey) return { ok: false, message: "Paste your Clerk.io public key first." };
  try {
    const url = new URL("https://api.clerk.io/v2/recommendations/popular");
    url.searchParams.set("key", publicKey);
    url.searchParams.set("limit", "3");
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const json = (await res.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      result?: unknown[];
    };
    if (json.status === "ok") return { ok: true, message: "Connection works" };
    return {
      ok: false,
      message: json.message ? `Clerk.io said: ${json.message}` : "Clerk.io didn't accept this key.",
    };
  } catch (e) {
    return failed(e, "Clerk.io");
  }
}

export type RelewiseSettings = {
  serverUrl: string;
  datasetId: string;
  apiKey: string;
  language: string;
  currency: string;
};

/** The Server URL as Relewise shows it: https, host only. "" when it isn't one. */
export function cleanServerUrl(input: string) {
  try {
    const u = new URL(input.trim());
    return u.protocol === "https:" ? `https://${u.host}` : "";
  } catch {
    return "";
  }
}

/** Relewise: a small "popular products" request; shows a few product ids to check. */
export async function testRelewise(s: RelewiseSettings): Promise<CheckResult> {
  const base = cleanServerUrl(s.serverUrl);
  if (!base) return { ok: false, message: "Enter the Server URL (it starts with https://)." };
  if (!s.datasetId || !s.apiKey) return { ok: false, message: "Enter the dataset id and API key first." };
  try {
    const res = await fetch(`${base}/${encodeURIComponent(s.datasetId)}/v1/PopularProductsRequest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `APIKey ${s.apiKey}` },
      body: JSON.stringify({
        $type: "Relewise.Client.Requests.Recommendations.PopularProductsRequest, Relewise.Client",
        ...(s.language ? { language: { value: s.language } } : {}),
        ...(s.currency ? { currency: { value: s.currency } } : {}),
        displayedAtLocationType: "Amplio connection test",
        user: { $type: "Relewise.Client.DataTypes.User, Relewise.Client" },
        basedOn: "MostPurchased",
        sinceMinutesAgo: 20160,
        settings: { numberOfRecommendations: 5 },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403)
      return { ok: false, message: "Relewise rejected the API key. Check it can read recommendations." };
    if (res.status === 404) return { ok: false, message: "Relewise couldn't find this dataset. Check the dataset id and Server URL." };
    if (!res.ok) return { ok: false, message: `Relewise answered with status ${res.status}.` };
    const json = (await res.json().catch(() => ({}))) as { recommendations?: { productId?: string }[] };
    const ids = (json.recommendations ?? []).map((r) => String(r.productId ?? "")).filter(Boolean);
    return {
      ok: true,
      message: ids.length
        ? `Connection works. Sample product ids: ${ids.slice(0, 5).join(", ")}`
        : "Connection works, but Relewise has no popular products to show yet.",
    };
  } catch (e) {
    return failed(e, "Relewise");
  }
}

/** Shipmondo: Basic auth (API user : API key) on the carrier list. */
export async function testShipmondo(apiUser: string, apiKey: string): Promise<CheckResult> {
  if (!apiUser || !apiKey) return { ok: false, message: "Enter the API user and API key first." };
  try {
    const res = await fetch("https://app.shipmondo.com/api/public/v3/carriers", {
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiUser}:${apiKey}`).toString("base64")}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true, message: "Connection works" };
    if (res.status === 401 || res.status === 403)
      return { ok: false, message: "Shipmondo rejected the API user or key." };
    return { ok: false, message: `Shipmondo answered with status ${res.status}.` };
  } catch (e) {
    return failed(e, "Shipmondo");
  }
}
