import { unauthenticated } from "../shopify.server";
import {
  deleteIntegration,
  getIntegrationData,
  saveIntegrationData,
} from "./integrations.server";
import { KLAVIYO_EVENTS, parseKlaviyoEvents, type KlaviyoEventKey } from "./klaviyo";

/**
 * Klaviyo with the store's Private API key (developers.klaviyo.com → Authenticate API
 * requests): the merchant pastes it on Integrations → Klaviyo, Amplio keeps it in the
 * encrypted integration row and sends the ticked Amplio events (Create Event).
 */

const PROVIDER = "klaviyo";
const API_URL = "https://a.klaviyo.com/api";
const REVISION = "2026-10-15";

const apiHeaders = (key: string) => ({
  Authorization: `Klaviyo-API-Key ${key}`,
  revision: REVISION,
  Accept: "application/vnd.api+json",
  "Content-Type": "application/vnd.api+json",
});

/** Klaviyo's error message from a JSON:API error body, if any. */
async function klaviyoError(res: Response) {
  const json = (await res.json().catch(() => ({}))) as {
    errors?: { detail?: string; title?: string }[];
  };
  const e = json.errors?.[0];
  return e?.detail || e?.title || `Klaviyo answered ${res.status}`;
}

/**
 * Checks a pasted Private API key with Klaviyo and saves it.
 * 200: saved with the account name. 403 (no Accounts read): saved without it.
 * 401 or anything else: not saved.
 */
export async function connectKlaviyoKey(
  shop: string,
  input: string,
): Promise<{ ok: boolean; message: string }> {
  const key = input.trim();
  if (!/^pk_[A-Za-z0-9_-]{6,}$/.test(key))
    return {
      ok: false,
      message: "That isn't a Private API key. Copy the whole key from Klaviyo: it starts with pk_.",
    };
  let account = "";
  let note = "Klaviyo connected";
  try {
    const res = await fetch(`${API_URL}/accounts/`, {
      headers: apiHeaders(key),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401)
      return {
        ok: false,
        message: "Klaviyo didn't accept this key. Copy the whole Private API key (it starts with pk_).",
      };
    if (res.status === 403) {
      note =
        "Klaviyo connected. Amplio couldn't read the account name; the key needs Events and Profiles write access to send events.";
    } else if (!res.ok) {
      return { ok: false, message: await klaviyoError(res) };
    } else {
      const json = (await res.json().catch(() => ({}))) as {
        data?: { attributes?: { contact_information?: { organization_name?: string } } }[];
      };
      account = json.data?.[0]?.attributes?.contact_information?.organization_name ?? "";
    }
  } catch (e) {
    return {
      ok: false,
      message: `Couldn't reach Klaviyo: ${e instanceof Error ? e.message : "request failed"}`,
    };
  }
  const saved = await getIntegrationData(shop, PROVIDER);
  await saveIntegrationData(shop, PROVIDER, {
    ...(saved.events != null ? { events: saved.events } : {}),
    privateKey: key,
    account,
  });
  return { ok: true, message: note };
}

/** What the integration page shows. */
export async function klaviyoStatus(shop: string) {
  const data = await getIntegrationData(shop, PROVIDER);
  return {
    connected: !!data.privateKey,
    account: data.account ?? "",
    events: parseKlaviyoEvents(data.events),
  };
}

export async function saveKlaviyoEvents(shop: string, keys: KlaviyoEventKey[]) {
  const data = await getIntegrationData(shop, PROVIDER);
  await saveIntegrationData(shop, PROVIDER, { ...data, events: keys.join(",") });
}

/** Forgets the key; the event ticks (the merchant's choice, not a secret) stay. */
export async function disconnectKlaviyo(shop: string) {
  const data = await getIntegrationData(shop, PROVIDER);
  if (data.events != null) await saveIntegrationData(shop, PROVIDER, { events: data.events });
  else await deleteIntegration(shop, PROVIDER);
}

/** The Create Event body: the metric, the customer's profile, value and properties. */
export function klaviyoEventBody(
  metric: string,
  email: string,
  e: { value?: number; properties: Record<string, unknown>; uniqueId: string },
) {
  return {
    data: {
      type: "event",
      attributes: {
        properties: e.properties,
        metric: { data: { type: "metric", attributes: { name: metric } } },
        profile: { data: { type: "profile", attributes: { email } } },
        ...(e.value != null ? { value: Math.round(e.value * 100) / 100 } : {}),
        unique_id: e.uniqueId.slice(0, 255),
        time: new Date().toISOString(),
      },
    },
  };
}

/** The order's email (for events that only know the order). */
async function orderEmail(shop: string, orderId: string) {
  // The thank-you page knows the order as an OrderIdentity: same number as the Order.
  const num = orderId.split("/").pop() ?? "";
  if (!/^\d+$/.test(num)) return null;
  try {
    const { admin } = await unauthenticated.admin(shop);
    const res = await admin.graphql(
      `#graphql
      query KlaviyoOrderEmail($id: ID!) { order(id: $id) { id email } }`,
      { variables: { id: `gid://shopify/Order/${num}` } },
    );
    const json = (await res.json()) as { data?: { order?: { email?: string | null } | null } };
    return json.data?.order?.email ?? null;
  } catch (e) {
    console.error("klaviyo order email", e);
    return null;
  }
}

/**
 * Sends one Amplio event to the shop's Klaviyo when it's connected and the event is
 * ticked. Needs the customer's email (or the order to read it from). Never throws.
 */
export async function sendKlaviyoEvent(
  shop: string,
  key: KlaviyoEventKey,
  e: {
    email?: string | null;
    orderId?: string;
    value?: number;
    properties: Record<string, unknown>;
    uniqueId: string;
  },
) {
  try {
    const data = await getIntegrationData(shop, PROVIDER);
    if (!data.privateKey) return;
    if (!parseKlaviyoEvents(data.events).includes(key)) return;
    const email = e.email || (e.orderId ? await orderEmail(shop, e.orderId) : null);
    if (!email) return;
    const metric = KLAVIYO_EVENTS.find((x) => x.key === key)!.metric;
    const res = await fetch(`${API_URL}/events`, {
      method: "POST",
      headers: apiHeaders(data.privateKey),
      body: JSON.stringify(klaviyoEventBody(metric, email, e)),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error("klaviyo event failed", res.status, await klaviyoError(res));
  } catch (err) {
    console.error("klaviyo event failed", err);
  }
}
