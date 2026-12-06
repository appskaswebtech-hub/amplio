/**
 * Split test math (client-safe). Each order that reached the test is one
 * sample; its value depends on the primary metric.
 */

export const MIN_ORDERS_PER_GROUP = 1000;
export const MIN_DAYS = 7;
export const CONFIDENCE = 0.95;

export type Metric = "CONVERSION" | "RPV" | "AOV";
export type Arm = "A" | "B" | "HOLDOUT";

export const METRIC_LABEL: Record<Metric, string> = {
  CONVERSION: "Conversion rate",
  RPV: "Revenue per visitor",
  AOV: "AOV increase",
};

export interface OrderSample {
  converted: boolean;
  revenue: number; // confirmed upsell revenue
  total: number; // original order total
}

export interface ArmStats {
  orders: number;
  accepts: number;
  revenue: number;
  conversion: number; // %
  rpv: number;
  aovLift: number; // % added to the original order value
  mean: number; // metric value per order
  variance: number;
}

export function valueOf(s: OrderSample, metric: Metric) {
  if (metric === "CONVERSION") return s.converted ? 100 : 0;
  if (metric === "RPV") return s.revenue;
  return s.total > 0 ? (s.revenue / s.total) * 100 : 0;
}

export function armStats(samples: OrderSample[], metric: Metric): ArmStats {
  const n = samples.length;
  const values = samples.map((s) => valueOf(s, metric));
  const mean = n ? values.reduce((a, b) => a + b, 0) / n : 0;
  const variance = n > 1 ? values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1) : 0;
  const accepts = samples.filter((s) => s.converted).length;
  const revenue = samples.reduce((a, s) => a + s.revenue, 0);
  const totals = samples.reduce((a, s) => a + s.total, 0);
  return {
    orders: n,
    accepts,
    revenue,
    conversion: n ? (accepts / n) * 100 : 0,
    rpv: n ? revenue / n : 0,
    aovLift: totals ? (revenue / totals) * 100 : 0,
    mean,
    variance,
  };
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26). */
function normCdf(z: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/**
 * Two-sided test of the difference in means (Welch z). Returns the
 * confidence that the groups really differ (0-1) and the leader.
 */
export function compare(control: ArmStats, variant: ArmStats) {
  const se = Math.sqrt(
    (control.orders ? control.variance / control.orders : 0) + (variant.orders ? variant.variance / variant.orders : 0),
  );
  const diff = variant.mean - control.mean;
  const z = se > 0 ? diff / se : 0;
  const confidence = se > 0 ? 1 - 2 * (1 - normCdf(Math.abs(z))) : 0;
  const lift = control.mean > 0 ? (diff / control.mean) * 100 : variant.mean > 0 ? 100 : 0;
  return { confidence, lift, variantLeads: diff > 0 };
}

/** Enough data (orders per group and days) to call a winner. */
export function readyToCall(control: ArmStats, variant: ArmStats, startedAt: Date | null, now = new Date()) {
  const days = startedAt ? (now.getTime() - startedAt.getTime()) / 86_400_000 : 0;
  return control.orders >= MIN_ORDERS_PER_GROUP && variant.orders >= MIN_ORDERS_PER_GROUP && days >= MIN_DAYS;
}

/** Days until both groups have enough orders, from the strategy's recent traffic. */
export function expectedDays(ordersPerDay: number, split: number) {
  const smaller = Math.min(split, 100 - split) / 100;
  if (!(ordersPerDay > 0) || !(smaller > 0)) return null;
  return Math.max(MIN_DAYS, Math.ceil(MIN_ORDERS_PER_GROUP / (ordersPerDay * smaller)));
}

/** Stable 0-99 bucket for an order, so a reload lands in the same group. */
export function bucketOf(testId: string, ref: string | null | undefined) {
  if (!ref) return Math.floor(Math.random() * 100);
  let h = 2166136261;
  for (const ch of `${testId}:${ref}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100;
}
