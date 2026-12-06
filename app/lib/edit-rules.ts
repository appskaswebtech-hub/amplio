/**
 * Settings → Post-Purchase Editing rules. Client-safe (used by the settings
 * page and by the server-side edit eligibility check).
 */

export interface TimeWindow {
  from: string; // "HH:MM", store time zone
  to: string; // "HH:MM"; may be earlier than `from` (window runs past midnight)
  minutes: number; // edit window for orders placed in this range; 0 = no hold
}

export interface LockAttribute {
  name: string;
  value: string;
}

export interface ExcludedProduct {
  id: string;
  title: string;
}

export const UPSELL_TIMES = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 720, 1440] as const;

export function minutesLabel(m: number) {
  if (m === 0) return "No hold";
  if (m < 60) return `${m} minutes`;
  if (m % 60 === 0) return m === 60 ? "1 hour" : `${m / 60} hours`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

function parse<T>(json: string | null | undefined, ok: (v: unknown) => v is T): T[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v.filter(ok) : [];
  } catch {
    return [];
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const parseTimeWindows = (json: string | null | undefined) =>
  parse(json, (v): v is TimeWindow => isObj(v) && TIME_RE.test(String(v.from)) && TIME_RE.test(String(v.to)) && typeof v.minutes === "number");
export const parseLockAttributes = (json: string | null | undefined) =>
  parse(json, (v): v is LockAttribute => isObj(v) && typeof v.name === "string" && typeof v.value === "string");
export const parseExcludedProducts = (json: string | null | undefined) =>
  parse(json, (v): v is ExcludedProduct => isObj(v) && typeof v.id === "string");
export const parseStrings = (json: string | null | undefined) => parse(json, (v): v is string => typeof v === "string");

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Minutes after local midnight of `date` in `timeZone`. */
export function localMinutes(date: Date, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
    const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return h * 60 + m;
  } catch {
    return date.getUTCHours() * 60 + date.getUTCMinutes();
  }
}

/** The time window an order placed at `date` falls in, if any (first match wins). */
export function windowFor(date: Date, timeZone: string, windows: TimeWindow[]) {
  const t = localMinutes(date, timeZone);
  return (
    windows.find((w) => {
      const a = toMinutes(w.from), b = toMinutes(w.to);
      return a <= b ? t >= a && t < b : t >= a || t < b;
    }) ?? null
  );
}
