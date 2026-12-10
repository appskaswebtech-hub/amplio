/**
 * Date ranges for the analytics pages, like Shopify Analytics' date picker:
 * a preset (?range=last_30_days) or custom days (?from=2026-11-01&to=2026-11-30).
 * Days are UTC calendar days (the same keys the charts use). Safe for the browser.
 */

export const PRESETS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last_7_days", label: "Last 7 days" },
  { key: "last_30_days", label: "Last 30 days" },
  { key: "last_90_days", label: "Last 90 days" },
  { key: "last_365_days", label: "Last 365 days" },
  { key: "last_month", label: "Last month" },
  { key: "last_12_months", label: "Last 12 months" },
  { key: "last_year", label: "Last year" },
  { key: "week_to_date", label: "Week to date" },
  { key: "month_to_date", label: "Month to date" },
  { key: "quarter_to_date", label: "Quarter to date" },
  { key: "year_to_date", label: "Year to date" },
] as const;

export type PresetKey = (typeof PRESETS)[number]["key"];

const DAY = 86_400_000;
const MAX_DAYS = 400;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** First and last day (inclusive) of a preset. */
export function presetDays(key: PresetKey, now = new Date()): { from: Date; to: Date } {
  const today = utcDay(now);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  switch (key) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case "last_7_days":
      return { from: addDays(today, -6), to: today };
    case "last_90_days":
      return { from: addDays(today, -89), to: today };
    case "last_365_days":
      return { from: addDays(today, -364), to: today };
    case "last_month":
      return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 0)) };
    case "last_12_months":
      return { from: new Date(Date.UTC(y, m - 12, 1)), to: new Date(Date.UTC(y, m, 0)) };
    case "last_year":
      return { from: new Date(Date.UTC(y - 1, 0, 1)), to: new Date(Date.UTC(y - 1, 11, 31)) };
    case "week_to_date":
      // Weeks start on Monday.
      return { from: addDays(today, -((today.getUTCDay() + 6) % 7)), to: today };
    case "month_to_date":
      return { from: new Date(Date.UTC(y, m, 1)), to: today };
    case "quarter_to_date":
      return { from: new Date(Date.UTC(y, m - (m % 3), 1)), to: today };
    case "year_to_date":
      return { from: new Date(Date.UTC(y, 0, 1)), to: today };
    case "last_30_days":
    default:
      return { from: addDays(today, -29), to: today };
  }
}

export type ResolvedRange = {
  /** Preset key, or "custom". */
  key: PresetKey | "custom";
  from: string; // YYYY-MM-DD, inclusive
  to: string; // YYYY-MM-DD, inclusive
  label: string;
  /** Query filter: createdAt >= since && createdAt < until. */
  since: Date;
  until: Date;
  /** Every day in the range, oldest first. */
  labels: string[];
  days: number;
};

const LEGACY: Record<string, PresetKey> = { "7": "last_7_days", "30": "last_30_days", "90": "last_90_days" };

export function formatDay(s: string, withYear = false) {
  return new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

export function rangeLabel(from: string, to: string) {
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  if (from === to) return formatDay(from, true);
  return `${formatDay(from, !sameYear)} – ${formatDay(to, true)}`;
}

/** Reads ?range= / ?from=&to= (default: last 30 days). */
export function resolveRange(params: URLSearchParams, now = new Date()): ResolvedRange {
  let key: PresetKey | "custom" = "last_30_days";
  let from: Date;
  let to: Date;
  const f = params.get("from");
  const t = params.get("to");
  if (isDay(f) && isDay(t)) {
    key = "custom";
    from = new Date(`${f}T00:00:00Z`);
    to = new Date(`${t}T00:00:00Z`);
    if (from > to) [from, to] = [to, from];
    const today = utcDay(now);
    if (to > today) to = today;
    if (from > to) from = to;
    if ((to.getTime() - from.getTime()) / DAY + 1 > MAX_DAYS) from = addDays(to, -(MAX_DAYS - 1));
  } else {
    const raw = params.get("range") ?? "";
    const asked = (LEGACY[raw] ?? raw) as PresetKey;
    key = PRESETS.some((p) => p.key === asked) ? asked : "last_30_days";
    ({ from, to } = presetDays(key, now));
  }
  const labels: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) labels.push(iso(d));
  const preset = PRESETS.find((p) => p.key === key);
  return {
    key,
    from: iso(from),
    to: iso(to),
    label: preset ? preset.label : rangeLabel(iso(from), iso(to)),
    since: from,
    until: addDays(to, 1),
    labels,
    days: labels.length,
  };
}

/** Ending for sentences like "No upsells …": "in the last 30 days", "yesterday", "between Nov 1 – Nov 30, 2026". */
export function inRange(r: { key: string; label: string }) {
  switch (r.key) {
    case "today":
    case "yesterday":
    case "last_month":
    case "last_year":
      return r.label.toLowerCase();
    case "week_to_date":
      return "this week";
    case "month_to_date":
      return "this month";
    case "quarter_to_date":
      return "this quarter";
    case "year_to_date":
      return "this year";
    case "custom":
      return `between ${r.label}`;
    default:
      return `in the ${r.label.toLowerCase()}`;
  }
}
