/** Client-safe strategy constants (no server imports). */

export const STATUSES = ["ACTIVE", "DRAFT", "SCHEDULED", "ARCHIVED"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  ACTIVE: "Active",
  DRAFT: "Draft",
  SCHEDULED: "Scheduled",
  ARCHIVED: "Archived",
};

/** Where a strategy shows: post-purchase-upsell, thank-you-widgets, order-status-tools and checkout-upsell extensions. */
export const PLACEMENTS = ["POST_PURCHASE", "THANK_YOU", "ORDER_STATUS", "CHECKOUT"] as const;
export type Placement = (typeof PLACEMENTS)[number];
export const PLACEMENT_LABEL: Record<Placement, string> = {
  POST_PURCHASE: "One-Click Upsell",
  THANK_YOU: "Thank You Page",
  ORDER_STATUS: "Order Status Page",
  CHECKOUT: "Checkout",
};

export function parsePlacements(json: string): Placement[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((p): p is Placement => (PLACEMENTS as readonly string[]).includes(p)) : [];
  } catch {
    return [];
  }
}

/** "One-Click Upsell +2" style label for the table. */
export function typeLabel(placements: Placement[]) {
  if (!placements.length) return "-";
  const [first, ...rest] = placements;
  return rest.length ? `${PLACEMENT_LABEL[first]} +${rest.length}` : PLACEMENT_LABEL[first];
}
