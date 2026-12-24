import db from "../db.server";
import { unauthenticated } from "../shopify.server";

/**
 * Cancellation outcomes: a customer who cancels and orders again within 24 hours was
 * retained. Once a cancellation is a day old, this job asks Shopify once whether the
 * same customer (or, for guests, the same email) placed another order in that day.
 * Until then the outcome is "pending" (Analytics leaves it out).
 */

const DAY = 24 * 60 * 60 * 1000;
const INTERVAL = 15 * 60 * 1000;
/** A cancellation Shopify couldn't be asked about for this long is given up (no reorder). */
const GIVE_UP = 7 * DAY;

interface Cancelled {
  id: string;
  orderId: string;
  customerId: string | null;
  email: string | null;
  createdAt: Date;
}

/** Shopify order search for the 24 hours after a cancellation; null when there's no one to look for. */
export function reorderQuery(row: Cancelled) {
  const from = row.createdAt.toISOString();
  const to = new Date(row.createdAt.getTime() + DAY).toISOString();
  const customer = row.customerId?.split("/").pop();
  const who =
    customer && /^\d+$/.test(customer)
      ? `customer_id:${customer}`
      : row.email && /^[^\s"]+@[^\s"]+$/.test(row.email)
        ? `email:"${row.email}"`
        : null;
  return who ? `${who} created_at:>='${from}' created_at:<='${to}'` : null;
}

/** The first order in the results that isn't the cancelled one. */
export function pickReorder(nodes: Array<{ id: string }>, cancelledOrderId: string) {
  return nodes.find((n) => n.id !== cancelledOrderId)?.id ?? null;
}

export async function checkReorders(now = new Date()) {
  const due = await db.cancelOutcome.findMany({
    where: { outcome: "CANCELLED", checkedAt: null, createdAt: { lt: new Date(now.getTime() - DAY) } },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  const byShop = new Map<string, typeof due>();
  for (const row of due) byShop.set(row.shop, [...(byShop.get(row.shop) ?? []), row]);

  for (const [shop, rows] of byShop) {
    let admin: Awaited<ReturnType<typeof unauthenticated.admin>>["admin"] | null = null;
    try {
      admin = (await unauthenticated.admin(shop)).admin;
    } catch (e) {
      console.error("reorder check: no session", shop, e);
    }
    for (const row of rows) {
      const query = reorderQuery(row);
      if (!query) {
        await db.cancelOutcome.update({ where: { id: row.id }, data: { checkedAt: now } });
        continue;
      }
      try {
        if (!admin) throw new Error("no admin session");
        const res = await admin.graphql(
          `#graphql
          query ReorderCheck($query: String!) {
            orders(first: 5, query: $query, sortKey: CREATED_AT) {
              nodes { id createdAt }
            }
          }`,
          { variables: { query } },
        );
        const nodes = ((await res.json()).data?.orders?.nodes ?? []) as Array<{ id: string }>;
        const reorderId = pickReorder(nodes, row.orderId);
        await db.cancelOutcome.update({
          where: { id: row.id },
          data: reorderId ? { outcome: "REORDERED", reorderId, checkedAt: now } : { checkedAt: now },
        });
      } catch (e) {
        console.error("reorder check", shop, row.orderId, e);
        // Try again next time, but not forever.
        if (now.getTime() - row.createdAt.getTime() > GIVE_UP)
          await db.cancelOutcome.update({ where: { id: row.id }, data: { checkedAt: now } });
      }
    }
  }
}

/** Every 15 minutes, once per server process (also across dev reloads). */
export function startReorderCheckJob() {
  const g = globalThis as { __amplioReorderCheck?: boolean };
  if (g.__amplioReorderCheck || process.env.NODE_ENV === "test") return;
  g.__amplioReorderCheck = true;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await checkReorders();
    } catch (e) {
      console.error("reorder check job", e);
    } finally {
      running = false;
    }
  };
  setTimeout(run, 90_000).unref?.();
  setInterval(run, INTERVAL).unref?.();
}
