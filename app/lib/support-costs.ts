/**
 * Settings → Analytics: minutes and cost each self-service edit saves, per
 * edit type, plus WISMO ("where is my order?") savings from the tracking page.
 * Client-safe.
 */

export const EDIT_TYPE_KEYS = [
  "ADDRESS",
  "CONTACT",
  "QUANTITY",
  "VARIANT",
  "CANCEL",
  "GIFT_CARD",
  "PRODUCT",
  "BUNDLE",
  "DISCOUNT",
  "PICKUP",
] as const;
export type EditTypeKey = (typeof EDIT_TYPE_KEYS)[number];

export const EDIT_TYPE_LABEL: Record<EditTypeKey, string> = {
  ADDRESS: "Address change",
  CONTACT: "Contact change",
  QUANTITY: "Quantity change",
  VARIANT: "Variant swap (size/color)",
  CANCEL: "Order cancellation",
  GIFT_CARD: "Gift-card cancellation",
  PRODUCT: "Product addition (upsell)",
  BUNDLE: "Bundle upgrade",
  DISCOUNT: "Discount code applied (post-purchase)",
  PICKUP: "Pickup point change",
};

export interface TypeCost {
  on: boolean;
  minutes: number;
  cost: number;
}

export interface SupportCosts {
  types: Record<EditTypeKey, TypeCost>;
  wismoRate: number; // % of tracking lookups that would otherwise be a ticket
  wismoCost: number; // cost per deflected ticket
}

/** Defaults: 8 minutes per edit (10 for cancellations), `cost` per edit. */
export function defaultSupportCosts(cost = 5): SupportCosts {
  const types = Object.fromEntries(
    EDIT_TYPE_KEYS.map((k) => [k, { on: true, minutes: k === "CANCEL" || k === "GIFT_CARD" ? 10 : 8, cost }]),
  ) as Record<EditTypeKey, TypeCost>;
  return { types, wismoRate: 35, wismoCost: cost };
}

const num = (v: unknown, fallback: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(max, Math.round(n * 100) / 100) : fallback;
};

/** Saved JSON merged over the defaults; anything invalid falls back. */
export function parseSupportCosts(json: string | null | undefined, defaultCost = 5): SupportCosts {
  const d = defaultSupportCosts(defaultCost);
  let raw: Record<string, unknown> = {};
  try {
    const v = JSON.parse(json || "{}");
    if (v && typeof v === "object") raw = v;
  } catch {
    /* defaults */
  }
  const rawTypes = (raw.types ?? {}) as Record<string, Partial<TypeCost>>;
  const types = Object.fromEntries(
    EDIT_TYPE_KEYS.map((k) => {
      const t = rawTypes[k] ?? {};
      return [
        k,
        {
          on: typeof t.on === "boolean" ? t.on : d.types[k].on,
          minutes: num(t.minutes, d.types[k].minutes, 600),
          cost: num(t.cost, d.types[k].cost, 100000),
        },
      ];
    }),
  ) as Record<EditTypeKey, TypeCost>;
  return { types, wismoRate: num(raw.wismoRate, d.wismoRate, 100), wismoCost: num(raw.wismoCost, d.wismoCost, 100000) };
}
