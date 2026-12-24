/**
 * Date ranges for the analytics pages, like Shopify Analytics' date picker.
 * URL: ?range=<key> or custom days ?from=2026-11-01&to=2026-11-30.
 * Keys: today, yesterday, last_<n>_<days|weeks|months|years>, week/month/quarter/year_to_date,
 * black_friday_<yyyy>, cyber_monday_<yyyy>, q<1-4>_<yyyy> (plus older keys like last_month).
 * Days are UTC calendar days (the same keys the charts use). Safe for the browser.
 */

const DAY = 86_400_000;
/** Longest range we load (two years). */
const MAX_DAYS = 731;
export const DEFAULT_RANGE = "last_30_days";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utcDay = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const isDay = (s: string | null): s is string =>
  !!s &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export const LAST_UNITS = ["days", "weeks", "months", "years"] as const;
export type LastUnit = (typeof LAST_UNITS)[number];

export const PERIOD_TO_DATE = [
  { key: "week_to_date", label: "Week to date" },
  { key: "month_to_date", label: "Month to date" },
  { key: "quarter_to_date", label: "Quarter to date" },
  { key: "year_to_date", label: "Year to date" },
] as const;

/** Quick picks in the "Last" panel. */
export const LAST_QUICK = [
  { key: "last_7_days", label: "Last 7 days" },
  { key: "last_30_days", label: "Last 30 days" },
  { key: "last_90_days", label: "Last 90 days" },
  { key: "last_365_days", label: "Last 365 days" },
  { key: "last_week", label: "Last week" },
  { key: "last_month", label: "Last month" },
  { key: "last_quarter", label: "Last quarter" },
  { key: "last_12_months", label: "Last 12 months" },
  { key: "last_year", label: "Last year" },
] as const;

/** Black Friday: the day after the fourth Thursday of November. */
export function blackFriday(year: number) {
  const nov1 = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstThursday = 1 + ((4 - nov1 + 7) % 7);
  return new Date(Date.UTC(year, 10, firstThursday + 22));
}
export const cyberMonday = (year: number) => addDays(blackFriday(year), 3);

/** Years whose Black Friday (or Cyber Monday) has started, newest first. */
export function holidayYears(
  which: "black_friday" | "cyber_monday",
  now = new Date(),
  count = 4,
) {
  const today = utcDay(now);
  const day = which === "black_friday" ? blackFriday : cyberMonday;
  let y = today.getUTCFullYear();
  if (day(y) > today) y--;
  return Array.from({ length: count }, (_, i) => y - i);
}

/** The current quarter (to date) and the ones before it, newest first. */
export function recentQuarters(now = new Date(), count = 8) {
  const today = utcDay(now);
  let y = today.getUTCFullYear();
  let q = Math.floor(today.getUTCMonth() / 3) + 1;
  const out: Array<{ key: string; label: string }> = [];
  for (let i = 0; i < count; i++) {
    out.push({ key: `q${q}_${y}`, label: `Q${q} ${y}` });
    q--;
    if (q === 0) {
      q = 4;
      y--;
    }
  }
  return out;
}

const unitWord = (n: number, unit: LastUnit) =>
  n === 1 ? unit.slice(0, -1) : unit;

/** First/last day (inclusive) and label of a range key, or null if the key is unknown. */
export function presetRange(
  key: string,
  now = new Date(),
): { from: Date; to: Date; label: string } | null {
  const today = utcDay(now);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  switch (key) {
    case "today":
      return { from: today, to: today, label: "Today" };
    case "yesterday":
      return {
        from: addDays(today, -1),
        to: addDays(today, -1),
        label: "Yesterday",
      };
    case "last_week": {
      // The full week before this one (weeks start on Monday, as in Week to date).
      const start = addDays(today, -((today.getUTCDay() + 6) % 7) - 7);
      return { from: start, to: addDays(start, 6), label: "Last week" };
    }
    case "last_quarter": {
      const q = m - (m % 3);
      return {
        from: new Date(Date.UTC(y, q - 3, 1)),
        to: new Date(Date.UTC(y, q, 0)),
        label: "Last quarter",
      };
    }
    case "last_month":
      return {
        from: new Date(Date.UTC(y, m - 1, 1)),
        to: new Date(Date.UTC(y, m, 0)),
        label: "Last month",
      };
    case "last_12_months":
      return {
        from: new Date(Date.UTC(y, m - 12, 1)),
        to: new Date(Date.UTC(y, m, 0)),
        label: "Last 12 months",
      };
    case "last_year":
      return {
        from: new Date(Date.UTC(y - 1, 0, 1)),
        to: new Date(Date.UTC(y - 1, 11, 31)),
        label: "Last year",
      };
    case "week_to_date":
      // Weeks start on Monday.
      return {
        from: addDays(today, -((today.getUTCDay() + 6) % 7)),
        to: today,
        label: "Week to date",
      };
    case "month_to_date":
      return {
        from: new Date(Date.UTC(y, m, 1)),
        to: today,
        label: "Month to date",
      };
    case "quarter_to_date":
      return {
        from: new Date(Date.UTC(y, m - (m % 3), 1)),
        to: today,
        label: "Quarter to date",
      };
    case "year_to_date":
      return {
        from: new Date(Date.UTC(y, 0, 1)),
        to: today,
        label: "Year to date",
      };
  }

  let match = /^last_(\d{1,3})_(days|weeks|months|years)$/.exec(key);
  if (match) {
    const n = Number(match[1]);
    const unit = match[2] as LastUnit;
    if (n < 1) return null;
    let from: Date;
    if (unit === "days") from = addDays(today, -(n - 1));
    else if (unit === "weeks") from = addDays(today, -(n * 7 - 1));
    else {
      const months = unit === "months" ? n : n * 12;
      from = addDays(new Date(Date.UTC(y, m - months, today.getUTCDate())), 1);
    }
    return { from, to: today, label: `Last ${n} ${unitWord(n, unit)}` };
  }

  match = /^(black_friday|cyber_monday)_(\d{4})$/.exec(key);
  if (match) {
    const year = Number(match[2]);
    const day =
      match[1] === "black_friday" ? blackFriday(year) : cyberMonday(year);
    if (day > today) return null;
    return {
      from: day,
      to: day,
      label: `${match[1] === "black_friday" ? "Black Friday" : "Cyber Monday"} ${year}`,
    };
  }

  match = /^q([1-4])_(\d{4})$/.exec(key);
  if (match) {
    const q = Number(match[1]);
    const year = Number(match[2]);
    const from = new Date(Date.UTC(year, (q - 1) * 3, 1));
    if (from > today) return null;
    const end = new Date(Date.UTC(year, q * 3, 0));
    return { from, to: end > today ? today : end, label: `Q${q} ${year}` };
  }
  return null;
}

/** Splits a last_<n>_<unit> key; null for other keys. */
export function parseLast(key: string): { n: number; unit: LastUnit } | null {
  const match = /^last_(\d{1,3})_(days|weeks|months|years)$/.exec(key);
  return match ? { n: Number(match[1]), unit: match[2] as LastUnit } : null;
}

const isTime = (s: string | null): s is string =>
  !!s && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const minutes = (s: string) =>
  Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

export type ResolvedRange = {
  /** Range key, or "custom". */
  key: string;
  from: string; // YYYY-MM-DD, inclusive
  to: string; // YYYY-MM-DD, inclusive
  label: string;
  /** Optional start/end time of day (HH:MM, UTC); "" when the whole days count. */
  fromTime: string;
  toTime: string;
  /** Query filter: createdAt >= since && createdAt < until. */
  since: Date;
  until: Date;
  /** Every day in the range, oldest first. */
  labels: string[];
  days: number;
};

const LEGACY: Record<string, string> = {
  "7": "last_7_days",
  "30": "last_30_days",
  "90": "last_90_days",
};

export function formatDay(s: string, withYear = false) {
  return new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

/** "December 11, 2026", as in Shopify's date fields. */
export function longDay(s: string) {
  return new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function rangeLabel(from: string, to: string) {
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  if (from === to) return formatDay(from, true);
  return `${formatDay(from, !sameYear)} – ${formatDay(to, true)}`;
}

/** Reads ?range= / ?from=&to= (default: last 30 days). */
export function resolveRange(
  params: URLSearchParams,
  now = new Date(),
): ResolvedRange {
  const today = utcDay(now);
  let key = "custom";
  let from: Date;
  let to: Date;
  let label = "";
  const f = params.get("from");
  const t = params.get("to");
  if (isDay(f) && isDay(t)) {
    from = new Date(`${f}T00:00:00Z`);
    to = new Date(`${t}T00:00:00Z`);
    if (from > to) [from, to] = [to, from];
  } else {
    const raw = params.get("range") ?? "";
    const asked = LEGACY[raw] ?? raw;
    const preset = presetRange(asked, now) ?? presetRange(DEFAULT_RANGE, now)!;
    key = presetRange(asked, now) ? asked : DEFAULT_RANGE;
    ({ from, to, label } = preset);
  }
  if (to > today) to = today;
  if (from > to) from = to;
  if ((to.getTime() - from.getTime()) / DAY + 1 > MAX_DAYS)
    from = addDays(to, -(MAX_DAYS - 1));

  const labels: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) labels.push(iso(d));

  // Optional times (?ft=&tt=): start at ft on the first day, end after the tt minute on the last.
  let since = from;
  let until = addDays(to, 1);
  let fromTime = "";
  let toTime = "";
  const ft = params.get("ft");
  const tt = params.get("tt");
  if (isTime(ft) && isTime(tt)) {
    const s = new Date(from.getTime() + minutes(ft) * 60_000);
    const u = new Date(to.getTime() + (minutes(tt) + 1) * 60_000);
    if (s < u) {
      [since, until, fromTime, toTime] = [s, u, ft, tt];
    }
  }
  return {
    key,
    from: iso(from),
    to: iso(to),
    label: key === "custom" ? rangeLabel(iso(from), iso(to)) : label,
    fromTime,
    toTime,
    since,
    until,
    labels,
    days: labels.length,
  };
}

/** Longest range (days) the charts draw hour by hour: a single day. Longer ranges are one point per day. */
export const HOURLY_MAX_DAYS = 1;

/**
 * Chart buckets for a range's days: every UTC hour ("2026-12-16T14") of a single day
 * (up to HOURLY_MAX_DAYS), else the days themselves. `of` gives the bucket of a
 * Date or an ISO string (Shopify's createdAt), so both bucket the same way.
 */
export function chartBuckets(days: string[]) {
  const hourly = days.length <= HOURLY_MAX_DAYS;
  return {
    hourly,
    keys: hourly
      ? days.flatMap((d) =>
          Array.from(
            { length: 24 },
            (_, h) => `${d}T${String(h).padStart(2, "0")}`,
          ),
        )
      : days,
    of: (at: Date | string) =>
      (typeof at === "string" ? at : at.toISOString()).slice(
        0,
        hourly ? 13 : 10,
      ),
  };
}

/** Ending for sentences like "No upsells …": "in the last 30 days", "yesterday", "on Black Friday 2025". */
export function inRange(r: { key: string; label: string }) {
  if (/^(black_friday|cyber_monday)_/.test(r.key)) return `on ${r.label}`;
  if (/^q[1-4]_/.test(r.key)) return `in ${r.label}`;
  switch (r.key) {
    case "today":
    case "yesterday":
    case "last_week":
    case "last_month":
    case "last_quarter":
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
