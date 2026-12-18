import type { Offer, SplitTest } from "@prisma/client";
import db from "../db.server";
import {
  type Arm,
  type Metric,
  type OrderSample,
  armStats,
  bucketOf,
  compare,
  readyToCall,
} from "../lib/split-test";

export type { SplitTest };

/** Strategy fields Variant B can change; copied onto A when B wins. */
const COPY_FIELDS = [
  "headline",
  "description",
  "buttonText",
  "productId",
  "variantId",
  "productTitle",
  "productImage",
  "discountType",
  "discountValue",
  "triggerType",
  "triggerProductIds",
  "minOrderTotal",
  "placements",
  "market",
  "buildMode",
  "conditions",
  "modules",
  "discountCode",
  "stackWithSale",
  "combineProduct",
  "combineOrder",
  "combineShipping",
  "buyQty",
  "getQty",
  "getPercent",
  "maxQuantity",
  "quantityAdded",
  "quantityRule",
  "offerBehavior",
  "fallbackOfferId",
  "countdownMinutes",
  "productSelection",
  "freeShippingPick",
  "splitOption",
  "content",
  "display",
] as const satisfies ReadonlyArray<keyof Offer>;

export function copyStrategy(o: Offer) {
  return Object.fromEntries(COPY_FIELDS.map((k) => [k, o[k]])) as Pick<Offer, (typeof COPY_FIELDS)[number]>;
}

/** Orders that reached each group since the test started. */
async function samplesFor(test: SplitTest) {
  const createdAt = { gte: test.startedAt ?? test.createdAt, ...(test.endedAt ? { lte: test.endedAt } : {}) };
  const offerIds = [test.strategyId, test.variantId].filter(Boolean);
  const events = await db.offerEvent.findMany({
    where: { shop: test.shop, offerId: { in: offerIds }, createdAt },
    select: { id: true, offerId: true, type: true, orderRef: true, revenue: true, orderTotal: true },
  });

  const byArm = (offerId: string) => {
    const orders = new Map<string, OrderSample>();
    for (const e of events) {
      if (e.offerId !== offerId || (e.type !== "VIEW" && e.type !== "ACCEPT")) continue;
      const key = e.orderRef ?? e.id;
      const s = orders.get(key) ?? { converted: false, revenue: 0, total: 0 };
      if (e.type === "ACCEPT") {
        s.converted = true;
        s.revenue += e.revenue;
      }
      s.total = Math.max(s.total, e.orderTotal);
      orders.set(key, s);
    }
    return [...orders.values()];
  };

  const control = byArm(test.strategyId);
  const variant =
    test.type === "HOLDOUT"
      ? events
          .filter((e) => e.offerId === test.strategyId && e.type === "HOLDOUT")
          .map((e) => ({ converted: false, revenue: 0, total: e.orderTotal }))
      : byArm(test.variantId);
  return { control, variant };
}

export async function testResults(test: SplitTest) {
  const metric = test.metric as Metric;
  const { control, variant } = await samplesFor(test);
  const a = armStats(control, metric);
  const b = armStats(variant, metric);
  const cmp = compare(a, b);
  const ready = readyToCall(a, b, test.startedAt, test.endedAt ?? new Date());
  const variantArm: Arm = test.type === "HOLDOUT" ? "HOLDOUT" : "B";
  return {
    control: a,
    variant: b,
    ...cmp,
    ready,
    significant: ready && cmp.confidence >= 0.95,
    leader: (cmp.variantLeads ? variantArm : "A") as Arm,
  };
}

/**
 * Ends the test and applies the result:
 * B wins → A takes B's setup, B is archived; A wins → B is archived;
 * holdout wins → the strategy is paused (no offers did better).
 */
export async function applyWinner(test: SplitTest, winner: Arm | "") {
  if (test.variantId) {
    const b = await db.offer.findFirst({ where: { id: test.variantId, shop: test.shop } });
    if (b && winner === "B") {
      await db.offer.updateMany({ where: { id: test.strategyId, shop: test.shop }, data: copyStrategy(b) });
    }
    if (b) await db.offer.update({ where: { id: b.id }, data: { status: "ARCHIVED", active: false } });
  }
  if (winner === "HOLDOUT") {
    await db.offer.updateMany({ where: { id: test.strategyId, shop: test.shop }, data: { status: "DRAFT", active: false } });
  }
  return db.splitTest.update({
    where: { id: test.id },
    data: { status: "ENDED", winner, endedAt: new Date() },
  });
}

const lastSettled = new Map<string, number>();

/** Applies automatic winners that are due. Cheap to call: once per 10 min per test. */
export async function settleTests(shop: string) {
  const running = await db.splitTest.findMany({ where: { shop, status: "RUNNING", winnerMode: { not: "MANUAL" } } });
  const now = Date.now();
  for (const test of running) {
    if (now - (lastSettled.get(test.id) ?? 0) < 10 * 60_000) continue;
    lastSettled.set(test.id, now);
    const r = await testResults(test);
    if (test.winnerMode === "AUTO_SIG" && r.significant) await applyWinner(test, r.leader);
    if (test.winnerMode === "AUTO_DATE" && test.winnerDate && test.winnerDate.getTime() <= now) {
      await applyWinner(test, r.leader);
    }
  }
}

/**
 * Post-purchase: which group this order is in for a strategy under test.
 * Returns the offer to show instead (Variant B), "HOLDOUT" (show nothing,
 * the order is logged for the comparison) or null (control: keep A).
 */
export async function routeThroughTest(shop: string, strategy: Offer, ctx: { referenceId?: string | null; total: number }) {
  const test = await db.splitTest.findFirst({ where: { shop, strategyId: strategy.id, status: "RUNNING" } });
  if (!test) return null;
  if (bucketOf(test.id, ctx.referenceId) >= test.split) return null; // control

  if (test.type === "HOLDOUT") {
    const ref = ctx.referenceId ?? null;
    const seen = ref
      ? await db.offerEvent.findFirst({ where: { shop, offerId: strategy.id, type: "HOLDOUT", orderRef: ref } })
      : null;
    if (!seen) {
      await db.offerEvent.create({
        data: { shop, offerId: strategy.id, type: "HOLDOUT", orderRef: ref, orderTotal: Math.max(0, ctx.total) },
      });
    }
    return "HOLDOUT" as const;
  }
  return db.offer.findFirst({ where: { id: test.variantId, shop } });
}

/** True while `offerId` is Variant B of a running test (it stays a draft). */
export async function isRunningVariant(shop: string, offerId: string) {
  return !!(await db.splitTest.findFirst({ where: { shop, variantId: offerId, status: "RUNNING" }, select: { id: true } }));
}

/** A deleted strategy (control or Variant B) ends its open tests. */
export function endTestsFor(shop: string, offerIds: string[]) {
  return db.splitTest.updateMany({
    where: {
      shop,
      status: { in: ["DRAFT", "RUNNING"] },
      OR: [{ strategyId: { in: offerIds } }, { variantId: { in: offerIds } }],
    },
    data: { status: "ENDED", endedAt: new Date() },
  });
}
