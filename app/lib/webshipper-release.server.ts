import db from "../db.server";
import { unauthenticated } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { decryptToken } from "./webshipper.server";
import { editEligibility, loadOrder, type CustomerOrder } from "./order-edit.server";

/**
 * Integrations → Webshipper → "Update and release orders in Webshipper when the edit
 * window closes". Every few minutes, for each shop that has it on: the Webshipper
 * orders that are On hold, whose Shopify order's edit window has closed, get the final
 * delivery address / contact details the customer set in Amplio and move to Pending.
 *
 * Webshipper API v2 (docs.webshipper.io): orders filter by status, 30 a page; the
 * order's delivery_address is a flattened relation (replaced unless its id is sent, so
 * the existing one is sent back merged); 2 calls a second per token.
 */

type WsOrder = {
  id: string | number;
  attributes: {
    status?: string;
    ext_ref?: string | null;
    visible_ref?: string | null;
    delivery_address?: Record<string, unknown> | null;
    drop_point?: Record<string, unknown> | null;
  };
};

const PAGES = 5;
const PAGE_SIZE = 30;
/** Webshipper allows 2 calls a second; stay under it. */
const CALL_GAP = 600;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function webshipper(account: string, token: string, path: string, init: RequestInit = {}) {
  return fetch(`https://${account}.api.webshipper.io/v2${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.api+json",
      ...(init.body ? { "Content-Type": "application/vnd.api+json" } : {}),
    },
    signal: AbortSignal.timeout(15_000),
  });
}

/** Webshipper's error text from a JSON:API answer. */
async function wsError(res: Response) {
  const json = (await res.json().catch(() => ({}))) as { errors?: { detail?: string; title?: string }[] };
  const e = json.errors?.[0];
  return `Webshipper answered ${res.status}${e?.detail || e?.title ? ` (${e.detail || e.title})` : ""}`;
}

/** The account's On hold orders (up to PAGES pages). */
async function onHoldOrders(account: string, token: string) {
  const out: WsOrder[] = [];
  for (let page = 1; page <= PAGES; page++) {
    if (page > 1) await sleep(CALL_GAP);
    const res = await webshipper(account, token, `/orders?filter%5Bstatus%5D=on_hold&page%5Bnumber%5D=${page}`);
    if (!res.ok) throw new Error(await wsError(res));
    const rows = ((await res.json()) as { data?: WsOrder[] }).data ?? [];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

/** The Shopify order a Webshipper order came from: its ext_ref (the order id), else its visible ref (the name). */
async function shopifyOrderId(admin: Admin, w: WsOrder) {
  const ext = String(w.attributes.ext_ref ?? "").trim();
  if (/^\d+$/.test(ext)) return `gid://shopify/Order/${ext}`;
  if (ext.startsWith("gid://shopify/Order/")) return ext;
  const ref = String(w.attributes.visible_ref ?? "").trim();
  if (!ref) return null;
  const name = ref.startsWith("#") ? ref : `#${ref}`;
  const res = await admin.graphql(
    `#graphql
    query WebshipperOrderByName($query: String!) { orders(first: 1, query: $query) { nodes { id name } } }`,
    { variables: { query: `name:${JSON.stringify(name)}` } },
  );
  const json = (await res.json()) as { data?: { orders?: { nodes: { id: string; name: string }[] } } };
  const found = json.data?.orders?.nodes[0];
  return found && found.name === name ? found.id : null;
}

/** A parcel-shop order: Webshipper has a drop point on it. */
const isParcelShop = (w: WsOrder) =>
  !!w.attributes.drop_point && Object.values(w.attributes.drop_point).some((v) => v != null && v !== "");

/**
 * What to write to the Webshipper delivery address: nothing unless the customer changed
 * the address or contact details in Amplio; on parcel-shop orders only name, phone, e-mail.
 */
export function deliveryChanges(order: CustomerOrder, edits: string[], parcelShop: boolean) {
  const changedAddress = edits.includes("ADDRESS");
  const changedContact = edits.includes("CONTACT");
  if (!changedAddress && !changedContact) return null;
  const a = order.shippingAddress;
  const phone = a?.phone || order.phone || "";
  const name = [a?.firstName, a?.lastName].filter(Boolean).join(" ");
  const reach = { ...(order.email ? { email: order.email } : {}), ...(phone ? { phone } : {}) };
  if (!changedAddress || !a) return reach;
  if (parcelShop) return { ...(name ? { att_contact: name } : {}), ...reach };
  return {
    ...(name ? { att_contact: name } : {}),
    address_1: a.address1 ?? "",
    address_2: a.address2 ?? "",
    zip: a.zip ?? "",
    city: a.city ?? "",
    ...(order.countryCode ? { country_code: order.countryCode } : {}),
    state: a.provinceCode ?? "",
    ...reach,
  };
}

/** The PATCH body: Pending, plus the merged delivery address when something changed. */
export function releaseBody(w: WsOrder, delivery: Record<string, string> | null) {
  return {
    data: {
      type: "orders",
      id: w.id,
      attributes: {
        status: "pending",
        ...(delivery ? { delivery_address: { ...(w.attributes.delivery_address ?? {}), ...delivery } } : {}),
      },
    },
  };
}

/** One shop: release its On hold Webshipper orders whose edit window has closed. Never throws. */
export async function releaseClosedOrders(shop: string, now = Date.now()) {
  const s = await getSettings(shop);
  const token = decryptToken(s.webshipperToken);
  const account = s.webshipperAccount;
  if (!s.webshipperReleaseOnClose || !token || !account) return { released: 0, failed: [] as string[] };
  const since = s.webshipperReleaseSince?.getTime() ?? now;
  const failed: string[] = [];
  let released = 0;

  try {
    const held = await onHoldOrders(account, token);
    const { admin } = held.length ? await unauthenticated.admin(shop) : { admin: null };
    for (const w of held) {
      const label = w.attributes.visible_ref || String(w.id);
      try {
        const gid = await shopifyOrderId(admin!, w);
        if (!gid) continue;
        const order = await loadOrder(admin!, gid);
        if (!order || order.cancelledAt) continue;
        // Held before the release was switched on: the merchant releases those.
        if (new Date(order.createdAt).getTime() < since) continue;
        // The customer can still edit it.
        if (new Date(editEligibility(order, s).deadline).getTime() > now) continue;
        const edits = (
          await db.orderEditLog.findMany({
            where: { shop, orderId: order.id, action: { in: ["ADDRESS", "CONTACT"] } },
            select: { action: true },
          })
        ).map((e) => e.action);
        const delivery = deliveryChanges(order, edits, isParcelShop(w));
        await sleep(CALL_GAP);
        const res = await webshipper(account, token, `/orders/${encodeURIComponent(String(w.id))}`, {
          method: "PATCH",
          body: JSON.stringify(releaseBody(w, delivery)),
        });
        if (res.ok) released++;
        else failed.push(`Order ${order.name}: ${await wsError(res)}`);
      } catch (e) {
        failed.push(`Order ${label}: ${e instanceof Error ? e.message : "update failed"}`);
      }
    }
  } catch (e) {
    failed.push(e instanceof Error ? e.message : "Couldn't read the On hold orders from Webshipper");
  }

  const error = failed.length
    ? `${failed.slice(0, 5).join(" · ")}${failed.length > 5 ? ` · and ${failed.length - 5} more` : ""}`.slice(0, 500)
    : "";
  if (error !== s.webshipperReleaseError) await updateSettings(shop, { webshipperReleaseError: error });
  if (failed.length) console.error("webshipper release", shop, error);
  return { released, failed };
}

const INTERVAL = 5 * 60_000;

/** Every 5 minutes (first run a minute after start), one shop at a time. Started once per server. */
export function startWebshipperReleaseJob() {
  const g = globalThis as { __amplioWebshipperRelease?: boolean };
  if (g.__amplioWebshipperRelease || process.env.NODE_ENV === "test") return;
  g.__amplioWebshipperRelease = true;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const shops = await db.shopSettings.findMany({
        where: { webshipperReleaseOnClose: true, NOT: { webshipperToken: "" } },
        select: { shop: true },
      });
      for (const { shop } of shops) await releaseClosedOrders(shop).catch((e) => console.error("webshipper release", shop, e));
    } catch (e) {
      console.error("webshipper release job", e);
    } finally {
      running = false;
    }
  };
  setTimeout(run, 60_000).unref?.();
  setInterval(run, INTERVAL).unref?.();
}
