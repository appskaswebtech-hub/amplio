/**
 * The integrations catalog (safe for the browser: no credentials here).
 *
 * Slack and Webshipper have their own pages and already work. For the rest the
 * merchant can save their credentials now; the data sync for each provider is
 * built on top of the saved connection (see `live`).
 */

export type IntegrationCategory = "Email" | "Notifications" | "Recommendations" | "Shipping" | "Carriers";

export type IntegrationField = {
  key: string;
  label: string;
  secret?: boolean;
  placeholder?: string;
  help?: string;
};

export type Integration = {
  key: string;
  name: string;
  category: IntegrationCategory;
  /** Brand-ish colour for the letter tile. */
  color: string;
  summary: string;
  /** Where the merchant finds the credentials. */
  howTo: string;
  fields: IntegrationField[];
  events: { name: string; text: string }[];
  faq: { q: string; a: string }[];
  /** "soon" = listed but can't be connected yet. */
  status: "available" | "soon";
  /** true = the app already uses the connection; false = credentials are stored, sync pending. */
  live: boolean;
  /** Own page instead of the generic one. */
  href?: string;
  website: string;
};

export const CATEGORIES: IntegrationCategory[] = ["Email", "Carriers", "Shipping", "Notifications", "Recommendations"];

const CARRIER_EVENTS = [
  { name: "Tracking status", text: "Shipment events (picked up, in transit, out for delivery, delivered) shown on the order status page." },
  { name: "Delivery estimate", text: "The carrier's expected delivery date next to the order." },
];

const CARRIER_FAQ = (name: string) => [
  {
    q: `Do I need a ${name} business account?`,
    a: `Yes. Tracking APIs are only available to ${name} business customers. Ask your ${name} account manager for API access if you don't see it.`,
  },
  {
    q: "What happens if the credentials are wrong?",
    a: "Tracking falls back to the tracking link Shopify already has for the fulfillment. Nothing breaks for the customer.",
  },
];

export const INTEGRATIONS: Integration[] = [
  {
    key: "klaviyo",
    name: "Klaviyo",
    category: "Email",
    color: "#232426",
    summary: "Send post-purchase events (upsell accepted, order edited, survey answered) to Klaviyo flows.",
    howTo: "In Klaviyo go to Settings → API keys → Create Private API Key. Give it full access to Events and Profiles.",
    fields: [
      { key: "privateKey", label: "Private API key", secret: true, placeholder: "pk_…" },
      { key: "publicKey", label: "Public API key / Site ID", placeholder: "6 characters, e.g. AbC123" },
    ],
    events: [
      { name: "Amplio Upsell Accepted", text: "Customer added an upsell product to their order." },
      { name: "Amplio Order Edited", text: "Customer changed address, quantity or variant after checkout." },
      { name: "Amplio Order Cancelled", text: "Customer cancelled the order from the thank-you or order status page." },
      { name: "Amplio Survey Answered", text: "Post-purchase survey answer, with the question and answer as properties." },
    ],
    faq: [
      { q: "Which Klaviyo plan do I need?", a: "Any plan, including the free plan. Events work on every plan." },
      { q: "Where do the events show up?", a: "In Klaviyo under Analytics → Metrics, and as triggers when you build a flow." },
    ],
    status: "available",
    live: false,
    website: "klaviyo.com",
  },
  {
    key: "heyloyalty",
    name: "Heyloyalty",
    category: "Email",
    color: "#e5336d",
    summary: "Add customers and post-purchase events to Heyloyalty lists.",
    howTo: "In Heyloyalty go to Account → Integration → API and copy the API key and API secret.",
    fields: [
      { key: "apiKey", label: "API key" },
      { key: "apiSecret", label: "API secret", secret: true },
      { key: "listId", label: "List ID", placeholder: "The list customers are added to" },
    ],
    events: [{ name: "Customer added to list", text: "Customers who accept an upsell are added to the chosen list." }],
    faq: [{ q: "When is Heyloyalty available?", a: "It's coming soon. You'll be able to connect it from this page." }],
    status: "soon",
    live: false,
    website: "heyloyalty.com",
  },
  {
    key: "slack",
    name: "Slack",
    category: "Notifications",
    color: "#4a154b",
    summary: "Get a Slack message when a customer edits, cancels or upgrades an order.",
    howTo: "Create an Incoming Webhook in Slack and paste its URL under Settings → Notifications.",
    fields: [],
    events: [
      { name: "Order edited", text: "Address, quantity, variant or shipping changes." },
      { name: "Order cancelled", text: "Cancellations from the thank-you or order status page." },
    ],
    faq: [],
    status: "available",
    live: true,
    href: "/app/settings/notifications",
    website: "slack.com",
  },
  {
    key: "clerk",
    name: "Clerk.io",
    category: "Recommendations",
    color: "#1d1d1b",
    summary: "Use Clerk.io's personalised recommendations as the products in your upsell blocks.",
    howTo: "In my.clerk.io open your store → Developers → API keys. Copy the public key and create a private key.",
    fields: [
      { key: "publicKey", label: "Public key" },
      { key: "privateKey", label: "Private key", secret: true },
    ],
    events: [
      { name: "Recommendations", text: "Products for the thank-you and order status upsell blocks come from Clerk.io." },
      { name: "Sales tracking", text: "Upsell purchases are sent back to Clerk.io so its models learn from them." },
    ],
    faq: [{ q: "Do I need Clerk.io's Shopify app?", a: "Yes. Clerk.io must already sync your products, otherwise it has nothing to recommend." }],
    status: "available",
    live: false,
    website: "clerk.io",
  },
  {
    key: "relewise",
    name: "Relewise",
    category: "Recommendations",
    color: "#1c3c6e",
    summary: "Use Relewise recommendations for the upsell products.",
    howTo: "In my.relewise.com go to Administration → API keys. Copy the Dataset ID, the server URL and an API key.",
    fields: [
      { key: "datasetId", label: "Dataset ID" },
      { key: "apiKey", label: "API key", secret: true },
      { key: "serverUrl", label: "Server URL", placeholder: "https://… (from my.relewise.com)" },
    ],
    events: [{ name: "Recommendations", text: "\"Purchased with\" products for the upsell blocks come from Relewise." }],
    faq: [{ q: "Does Relewise need my product feed?", a: "Yes. Products must already be synced to your Relewise dataset." }],
    status: "available",
    live: false,
    website: "relewise.com",
  },
  {
    key: "webshipper",
    name: "Webshipper",
    category: "Shipping",
    color: "#00a3e0",
    summary: "Let customers change their pickup point. The new parcel shop is written to the Webshipper order.",
    howTo: "Create an API token in Webshipper under Settings → Access and tokens.",
    fields: [],
    events: [],
    faq: [],
    status: "available",
    live: true,
    href: "/app/integrations/webshipper",
    website: "webshipper.com",
  },
  {
    key: "postnord",
    name: "PostNord",
    category: "Carriers",
    color: "#00a0d6",
    summary: "Live PostNord tracking on the order status page.",
    howTo: "Register at developer.postnord.com and create an application to get an API key.",
    fields: [{ key: "apiKey", label: "API key", secret: true }],
    events: CARRIER_EVENTS,
    faq: CARRIER_FAQ("PostNord"),
    status: "available",
    live: false,
    website: "postnord.com",
  },
  {
    key: "gls",
    name: "GLS",
    category: "Carriers",
    color: "#061ab1",
    summary: "Live GLS tracking on the order status page.",
    howTo: "Ask GLS customer service for API (ShipIT / Track & Trace) access. You'll get a username, password and customer number.",
    fields: [
      { key: "username", label: "API username" },
      { key: "password", label: "API password", secret: true },
      { key: "customerNumber", label: "Customer number" },
    ],
    events: CARRIER_EVENTS,
    faq: CARRIER_FAQ("GLS"),
    status: "available",
    live: false,
    website: "gls-group.com",
  },
  {
    key: "bring",
    name: "Bring",
    category: "Carriers",
    color: "#7bc144",
    summary: "Live Bring tracking on the order status page.",
    howTo: "Log in to Mybring → Account settings → API to create an API key. Use the e-mail you log in with.",
    fields: [
      { key: "email", label: "Mybring e-mail" },
      { key: "apiKey", label: "API key", secret: true },
      { key: "customerNumber", label: "Customer number" },
    ],
    events: CARRIER_EVENTS,
    faq: CARRIER_FAQ("Bring"),
    status: "available",
    live: false,
    website: "bring.com",
  },
  {
    key: "dao",
    name: "DAO",
    category: "Carriers",
    color: "#e30613",
    summary: "Live DAO tracking on the order status page.",
    howTo: "Ask DAO for API access. You'll get a customer ID and an API code.",
    fields: [
      { key: "customerId", label: "Customer ID" },
      { key: "apiKey", label: "API code", secret: true },
    ],
    events: CARRIER_EVENTS,
    faq: CARRIER_FAQ("DAO"),
    status: "available",
    live: false,
    website: "dao.as",
  },
  {
    key: "budbee",
    name: "Budbee",
    category: "Carriers",
    color: "#2bc4a5",
    summary: "Live Budbee tracking on the order status page.",
    howTo: "Ask your Budbee contact for API credentials (API key and secret).",
    fields: [
      { key: "apiKey", label: "API key" },
      { key: "apiSecret", label: "API secret", secret: true },
    ],
    events: CARRIER_EVENTS,
    faq: CARRIER_FAQ("Budbee"),
    status: "available",
    live: false,
    website: "budbee.com",
  },
  {
    key: "homerunner",
    name: "Homerunner",
    category: "Carriers",
    color: "#ff5a3c",
    summary: "Live tracking for shipments booked through Homerunner.",
    howTo: "In Homerunner go to Settings → Integrations → API and create an integration token.",
    fields: [
      { key: "email", label: "Homerunner e-mail" },
      { key: "token", label: "Integration token", secret: true },
    ],
    events: CARRIER_EVENTS,
    faq: CARRIER_FAQ("Homerunner"),
    status: "available",
    live: false,
    website: "homerunner.com",
  },
];

export function integrationByKey(key: string) {
  return INTEGRATIONS.find((i) => i.key === key);
}

/** Shown in secret fields when a value is saved; the real value never leaves the server. */
export const SECRET_MASK = "••••••••••••••••";
