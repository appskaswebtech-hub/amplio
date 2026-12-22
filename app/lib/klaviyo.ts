/**
 * Klaviyo integration: the Amplio events it can receive (safe for the browser).
 * The sign-in and sending live in klaviyo.server.ts.
 */

export const KLAVIYO_EVENTS = [
  {
    key: "UPSELL_ACCEPTED",
    label: "Upsell accepted",
    text: "A customer added a strategy's product to their order.",
    metric: "Amplio: Upsell accepted",
  },
  {
    key: "ORDER_EDITED",
    label: "Order edited",
    text: "A customer changed the address, contact details, quantities or options after checkout.",
    metric: "Amplio: Order edited",
  },
  {
    key: "ORDER_CANCELLED",
    label: "Order cancelled",
    text: "A customer cancelled the order from the thank-you or order status page.",
    metric: "Amplio: Order cancelled",
  },
  {
    key: "SURVEY_ANSWERED",
    label: "Survey answered",
    text: "A customer answered a survey, checkbox or text box on the thank-you or order status page.",
    metric: "Amplio: Survey answered",
  },
] as const;

export type KlaviyoEventKey = (typeof KLAVIYO_EVENTS)[number]["key"];

export const KLAVIYO_EVENT_KEYS: KlaviyoEventKey[] = KLAVIYO_EVENTS.map((e) => e.key);

/** The comma list saved with the connection → the ticked events (all when nothing was saved yet). */
export function parseKlaviyoEvents(saved: string | undefined): KlaviyoEventKey[] {
  if (saved == null) return [...KLAVIYO_EVENT_KEYS];
  const keys = new Set(saved.split(","));
  return KLAVIYO_EVENT_KEYS.filter((k) => keys.has(k));
}
