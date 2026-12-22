import { randomBytes, timingSafeEqual } from "node:crypto";
import type { CheckResult } from "./integration-checks.server";

/**
 * "Test Connection" for the carriers (Integrations → PostNord, GLS, Bring, DAO, Budbee,
 * Homerunner): one small authenticated call each, answered in plain words. 401/403
 * means the credentials were rejected; nothing from the answer is stored. Never throws.
 */

const BASIC = (user: string, pass: string) =>
  `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

/** "username:password" (or "Kundeid:Kode") → its two parts; null when it isn't in that form. */
export function splitPair(value: string) {
  const i = value.indexOf(":");
  if (i <= 0 || i === value.length - 1) return null;
  return { user: value.slice(0, i).trim(), pass: value.slice(i + 1).trim() };
}

async function call(service: string, url: string, init: RequestInit = {}) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    return e instanceof Error && e.name === "TimeoutError"
      ? `${service} didn't answer in time. Try again in a moment.`
      : `Couldn't reach ${service}.`;
  }
}

/** 401/403 → rejected; the statuses in `fine` → works; anything else → the status. */
function verdict(service: string, res: Response | string, fine: number[], rejected: string): CheckResult {
  if (typeof res === "string") return { ok: false, message: res };
  if (res.status === 401 || res.status === 403) return { ok: false, message: rejected };
  if (res.ok || fine.includes(res.status)) return { ok: true, message: "Connection works" };
  return { ok: false, message: `${service} answered with status ${res.status}.` };
}

async function postnord(v: Record<string, string>): Promise<CheckResult> {
  if (!v.apiKey) return { ok: false, message: "Enter your PostNord API key first." };
  const url = new URL("https://api2.postnord.com/rest/shipment/v5/trackandtrace/findByIdentifier.json");
  url.searchParams.set("apikey", v.apiKey);
  url.searchParams.set("id", "00000000000000000");
  url.searchParams.set("locale", "en");
  // An unknown parcel number is fine: it means the key was accepted.
  return verdict("PostNord", await call("PostNord", url.toString()), [400, 404], "PostNord rejected the API key.");
}

async function gls(v: Record<string, string>): Promise<CheckResult> {
  const pair = splitPair(v.apiKey ?? "");
  if (!pair) return { ok: false, message: "Enter the GLS API key as username:password." };
  const res = await call("GLS", "https://api.gls-group.eu/public/v1/tracking/references/00000000000", {
    headers: { Authorization: BASIC(pair.user, pair.pass), Accept: "application/json" },
  });
  return verdict("GLS", res, [400, 404], "GLS rejected the username or password.");
}

async function bring(v: Record<string, string>, shop: string): Promise<CheckResult> {
  if (!v.apiKey || !v.email) return { ok: false, message: "Enter the Mybring API key and API UID (email) first." };
  const res = await call("Bring", "https://api.bring.com/tracking/api/v2/tracking.json?q=TESTPACKAGEATPICKUPPOINT", {
    headers: {
      "X-Mybring-API-Uid": v.email,
      "X-Mybring-API-Key": v.apiKey,
      "X-Bring-Client-URL": `https://${shop}`,
      Accept: "application/json",
    },
  });
  return verdict("Bring", res, [], "Bring rejected the API key or API UID.");
}

async function dao(v: Record<string, string>): Promise<CheckResult> {
  const pair = splitPair(v.apiKey ?? "");
  if (!pair) return { ok: false, message: "Enter the DAO credentials as Kundeid:Kode." };
  const url = new URL("https://api.dao.as/TrackNTrace_v2.php");
  url.searchParams.set("kundeid", pair.user);
  url.searchParams.set("kode", pair.pass);
  url.searchParams.set("stregkode", "00000000000000");
  url.searchParams.set("format", "json");
  const res = await call("DAO", url.toString());
  if (typeof res === "string") return { ok: false, message: res };
  if (res.status === 401 || res.status === 403) return { ok: false, message: "DAO rejected the Kundeid or Kode." };
  const json = (await res.json().catch(() => null)) as { status?: string; fejlkode?: string; fejltekst?: string } | null;
  if (!res.ok || !json || !json.status)
    return {
      ok: false,
      message: "Couldn't check the DAO credentials automatically. They are saved; DAO support can confirm the API access.",
    };
  if (String(json.status).toUpperCase() === "OK") return { ok: true, message: "Connection works" };
  const text = json.fejltekst ? String(json.fejltekst) : "";
  // A wrong login is named as such; an unknown barcode means the login passed.
  if (/\b(kode|kundeid|login|adgang|access|password|credentials?)\b/i.test(text))
    return { ok: false, message: `DAO said: ${text}` };
  return { ok: true, message: `Connection works${text ? ` (DAO said: ${text})` : ""}` };
}

async function budbee(v: Record<string, string>): Promise<CheckResult> {
  const pair = splitPair(v.apiKey ?? "");
  if (!pair) return { ok: false, message: "Enter the Budbee credentials as username:password." };
  const res = await call("Budbee", "https://api.budbee.com/postalcodes/validate/SE/11453", {
    headers: {
      Authorization: BASIC(pair.user, pair.pass),
      "Content-Type": "application/vnd.budbee.postalcodes-v2+json",
    },
  });
  // 404 there means "postal code not served", which still means the key passed.
  return verdict("Budbee", res, [404], "Budbee rejected the username or password.");
}

async function homerunner(v: Record<string, string>): Promise<CheckResult> {
  if (!v.email || !v.token) return { ok: false, message: "Enter the username (login email) and integration token first." };
  const res = await call("Homerunner", "https://api2.homerunner.services/v3/shipments", {
    headers: { Authorization: BASIC(v.email, v.token), Accept: "application/json" },
  });
  return verdict("Homerunner", res, [], "Homerunner rejected the username or integration token.");
}

const CHECKS: Record<string, (v: Record<string, string>, shop: string) => Promise<CheckResult>> = {
  postnord,
  gls,
  bring,
  dao,
  budbee,
  homerunner,
};

/** Whether a provider has a Test Connection here. */
export const canTest = (key: string) => key in CHECKS;

export async function testCarrier(key: string, values: Record<string, string>, shop: string): Promise<CheckResult> {
  const check = CHECKS[key];
  if (!check) return { ok: false, message: "This integration has no connection test yet." };
  try {
    return await check(values, shop);
  } catch {
    return { ok: false, message: "The connection test failed. Try again in a moment." };
  }
}

/** A new secret for a provider's webhook URL (Homerunner). */
export const newWebhookSecret = () => randomBytes(18).toString("hex");

/** Compares two webhook secrets without leaking timing. */
export function sameSecret(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}
