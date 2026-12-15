/** Strategy editor data: modules, customer filters, markets, schedule. Client-safe. */

/** How a product got into "What to offer" (the label shown on its row). */
export const MODULE_KINDS = ["SINGLE", "GROUP", "COLLECTION", "TAGS"] as const;
export type ModuleKind = (typeof MODULE_KINDS)[number];

export interface OfferModule {
  productId: string;
  variantId: string;
  title: string;
  image: string | null;
  price: number;
  kind?: ModuleKind;
  /** Collection title or tag, for products added from a collection or by tag. */
  source?: string;
}

export type Condition =
  | { type: "ORDER_TOTAL"; op: "GTE" | "LTE"; amount: number; group: number }
  | { type: "PRODUCTS"; ids: string[]; titles: string[]; group: number };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

function parseArray(json: string | null | undefined): unknown[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function parseModules(json: string | null | undefined): OfferModule[] {
  return parseArray(json)
    .filter(isObj)
    .filter(
      (m) =>
        typeof m.productId === "string" &&
        String(m.productId).startsWith("gid://shopify/Product/"),
    )
    .map((m) => ({
      productId: String(m.productId),
      variantId: String(m.variantId ?? ""),
      title: String(m.title ?? ""),
      image: m.image ? String(m.image) : null,
      price: Number(m.price) || 0,
      kind: (MODULE_KINDS as readonly string[]).includes(String(m.kind))
        ? (m.kind as ModuleKind)
        : "SINGLE",
      ...(m.source ? { source: String(m.source).slice(0, 120) } : {}),
    }))
    .slice(0, 20);
}

export function parseConditions(json: string | null | undefined): Condition[] {
  const out: Condition[] = [];
  for (const c of parseArray(json).filter(isObj).slice(0, 20)) {
    const group = Math.max(1, Math.min(5, Math.round(Number(c.group) || 1)));
    if (c.type === "ORDER_TOTAL") {
      out.push({
        type: "ORDER_TOTAL",
        op: c.op === "LTE" ? "LTE" : "GTE",
        amount: Math.max(0, Number(c.amount) || 0),
        group,
      });
    } else if (c.type === "PRODUCTS") {
      const ids = Array.isArray(c.ids)
        ? c.ids
            .map(String)
            .filter((id) => id.startsWith("gid://shopify/Product/"))
            .slice(0, 50)
        : [];
      const titles = Array.isArray(c.titles)
        ? c.titles.map(String).slice(0, 50)
        : [];
      out.push({ type: "PRODUCTS", ids, titles, group });
    }
  }
  return out;
}

/**
 * Filters in the same group must all match; any one group matching is enough.
 * No filters = everyone.
 */
export function conditionsMatch(
  conditions: Condition[],
  ctx: { total: number; productIds: string[] },
) {
  if (!conditions.length) return true;
  const groups = new Map<number, Condition[]>();
  for (const c of conditions)
    groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  return [...groups.values()].some((g) =>
    g.every((c) =>
      c.type === "ORDER_TOTAL"
        ? c.op === "GTE"
          ? ctx.total >= c.amount
          : ctx.total <= c.amount
        : c.ids.some((id) => ctx.productIds.includes(id)),
    ),
  );
}

/** "ALL" or "DK,SE" → [] (= all) or ["DK","SE"]. */
export const parseMarkets = (market: string) =>
  market === "ALL" || !market
    ? []
    : market
        .split(",")
        .map((m) => m.trim().toUpperCase())
        .filter((m) => /^[A-Z]{2}$/.test(m));

/* ---------------------------------------------------------- time zones */

function zoneParts(d: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(d);
  const get = (t: string) =>
    Number(parts.find((p) => p.type === t)?.value ?? 0);
  return {
    y: get("year"),
    mo: get("month"),
    d: get("day"),
    h: get("hour"),
    mi: get("minute"),
    s: get("second"),
  };
}

/** Offset of `timeZone` from UTC at instant `d`, in ms. */
function offsetMs(d: Date, timeZone: string) {
  const p = zoneParts(d, timeZone);
  return (
    Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) -
    Math.floor(d.getTime() / 1000) * 1000
  );
}

/** "2026-12-01" + "09:30" in Europe/Copenhagen → UTC Date (null if invalid). */
export function zonedToUtc(
  date: string,
  time: string,
  timeZone: string,
): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [h, mi] = /^\d{2}:\d{2}$/.test(time)
    ? time.split(":").map(Number)
    : [0, 0];
  const [y, mo, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  try {
    let t = guess - offsetMs(new Date(guess), timeZone);
    t = guess - offsetMs(new Date(t), timeZone); // DST edge
    return new Date(t);
  } catch {
    return new Date(guess);
  }
}

/** UTC Date → { date: "YYYY-MM-DD", time: "HH:MM" } in `timeZone`. */
export function utcToZoned(d: Date | string | null, timeZone: string) {
  if (!d) return { date: "", time: "" };
  try {
    const p = zoneParts(new Date(d), timeZone);
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
      date: `${p.y}-${pad(p.mo)}-${pad(p.d)}`,
      time: `${pad(p.h)}:${pad(p.mi)}`,
    };
  } catch {
    const iso = new Date(d).toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
}

/** "Europe/Copenhagen (UTC+01:00)" for the time zone select. */
export function zoneLabel(timeZone: string, at = new Date()) {
  try {
    const off = Math.round(offsetMs(at, timeZone) / 60000);
    const sign = off >= 0 ? "+" : "-";
    const a = Math.abs(off);
    return `${timeZone} (UTC${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")})`;
  } catch {
    return timeZone;
  }
}
