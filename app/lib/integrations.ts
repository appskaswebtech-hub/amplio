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
  /** Extra switches on the Connection tab (e.g. Homerunner's "send orders"), saved as "1" / "". */
  extras?: { key: string; label: string; help?: string }[];
  /** A Webhook tab with the URL the provider can push to (Homerunner). */
  webhook?: boolean;
};

export const CATEGORIES: IntegrationCategory[] = ["Email", "Carriers", "Shipping", "Notifications", "Recommendations"];

const CARRIER_EVENTS = [
  { name: "Tracking status", text: "Shipment events (picked up, in transit, out for delivery, delivered) shown on the order status page." },
  { name: "Delivery estimate", text: "The carrier's expected delivery date next to the order." },
];

export const INTEGRATIONS: Integration[] = [
  {
    key: "klaviyo",
    name: "Klaviyo",
    category: "Email",
    color: "#232426",
    summary: "Send post-purchase events (upsell accepted, order edited, order cancelled, survey answered) to Klaviyo flows.",
    howTo: "In Klaviyo go to Settings → API keys → Create Private API Key (Full Access, or Accounts read with Events and Profiles full access), then paste it under Connect to Klaviyo.",
    // Own page: connected once a Private API key is saved.
    fields: [{ key: "privateKey", label: "Private API key", secret: true }],
    events: [
      { name: "Amplio: Upsell accepted", text: "Customer added a strategy product to their order." },
      { name: "Amplio: Order edited", text: "Customer changed address, contact details, quantity or options after checkout." },
      { name: "Amplio: Order cancelled", text: "Customer cancelled the order from the thank-you or order status page." },
      { name: "Amplio: Survey answered", text: "Survey, checkbox or text box answer, with the question and answer as properties." },
    ],
    faq: [
      { q: "Which Klaviyo plan do I need?", a: "Any plan, including the free plan. Events work on every plan." },
      { q: "Where do the events show up?", a: "In Klaviyo under Analytics → Metrics, and as triggers when you build a flow." },
    ],
    status: "available",
    live: true,
    href: "/app/integrations/klaviyo",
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
    summary: "Get a Slack message when a customer edits or cancels an order, adds an upsell or answers a survey.",
    howTo: "Create an Incoming Webhook in Slack and paste its URL on the Slack integration page.",
    fields: [],
    events: [
      { name: "Order edited", text: "Address, contact details, items or options changed." },
      { name: "Order cancelled", text: "Cancellations from the thank-you or order status page." },
      { name: "Upsell added", text: "Products added to an order, with the amount awaiting payment." },
      { name: "Survey answered", text: "Survey, checkbox or text box answers." },
    ],
    faq: [],
    status: "available",
    live: true,
    href: "/app/integrations/slack",
    website: "slack.com",
  },
  {
    key: "clerk",
    name: "Clerk.io",
    category: "Recommendations",
    color: "#1d1d1b",
    summary: "Use Clerk.io's personalised recommendations as the products in your upsell blocks.",
    howTo: "In my.clerk.io open your store → Developers → API Keys and copy the public key (never the private key).",
    // Own page: connected once the public key is saved.
    fields: [{ key: "publicKey", label: "Public API key" }],
    events: [
      { name: "Recommendations", text: "Products for the thank-you and order status upsell blocks come from Clerk.io." },
      { name: "Sales tracking", text: "Upsell purchases are sent back to Clerk.io so its models learn from them." },
    ],
    faq: [{ q: "Do I need Clerk.io's Shopify app?", a: "Yes. Clerk.io must already sync your products, otherwise it has nothing to recommend." }],
    status: "available",
    live: true,
    href: "/app/integrations/clerk",
    website: "clerk.io",
  },
  {
    key: "relewise",
    name: "Relewise",
    category: "Recommendations",
    color: "#1c3c6e",
    summary: "Use Relewise recommendations for the upsell products.",
    howTo: "In My Relewise go to Administration → API Credentials. Copy the Server URL, the dataset id and an API key.",
    // Own page (also language and currency, which are optional): connected once these three are saved.
    fields: [
      { key: "serverUrl", label: "Server URL" },
      { key: "datasetId", label: "Dataset id" },
      { key: "apiKey", label: "API key", secret: true },
    ],
    events: [{ name: "Recommendations", text: "\"Purchased with\" products for the upsell blocks come from Relewise." }],
    faq: [{ q: "Does Relewise need my product feed?", a: "Yes. Products must already be synced to your Relewise dataset." }],
    status: "available",
    live: true,
    href: "/app/integrations/relewise",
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
    key: "shipmondo",
    name: "Shipmondo",
    category: "Shipping",
    color: "#0f8a7e",
    summary: "Connect Shipmondo so customers' pickup-point changes can be written to the Shipmondo sales order.",
    howTo: "Create an API user in Shipmondo under Settings → API and copy the API user and API key.",
    fields: [
      { key: "apiUser", label: "API user" },
      { key: "apiKey", label: "API key", secret: true },
    ],
    events: [],
    faq: [],
    status: "available",
    live: true,
    href: "/app/integrations/shipmondo",
    website: "shipmondo.com",
  },
  {
    key: "postnord",
    name: "PostNord",
    category: "Carriers",
    color: "#00a0d6",
    summary: "Live PostNord tracking on the order status page.",
    howTo: "Enter your PostNord API key to enable shipment tracking. You can find your API key in the PostNord developer portal.",
    fields: [{ key: "apiKey", label: "API Key", secret: true, placeholder: "Enter your PostNord API key" }],
    events: CARRIER_EVENTS,
    faq: [
      {
        q: "Where do I find my PostNord API key?",
        a: "Sign up at developer.postnord.com and create an application. Your API key will be displayed in the application dashboard.",
      },
      { q: "How often are shipments updated?", a: "Once live tracking is switched on, active PostNord shipments are checked every 15 minutes to 2 hours depending on their current status. Delivered shipments stop being checked automatically." },
      {
        q: "Which countries does PostNord cover?",
        a: "PostNord covers Denmark, Sweden, Norway, and Finland. Cross-border shipments within the Nordics are fully supported.",
      },
    ],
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
    howTo: "Enter your GLS API key to enable parcel tracking. Use the Basic Auth format from your GLS account (username:password).",
    fields: [{ key: "apiKey", label: "API Key", secret: true, placeholder: "Enter your GLS API key" }],
    events: CARRIER_EVENTS,
    faq: [
      {
        q: "Where do I find my GLS API key?",
        a: "Contact your GLS representative to get API access. They will provide you with credentials for the GLS Web API; enter them as username:password.",
      },
      {
        q: "What tracking data does GLS provide?",
        a: "GLS provides full event history including pickup, transit, out for delivery, and delivery confirmation with timestamps and locations. Amplio shows it once live tracking is switched on.",
      },
    ],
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
    howTo: "Enter your Mybring API key and API UID to enable tracking. Register at mybring.com to get your credentials.",
    fields: [
      { key: "apiKey", label: "API Key", secret: true, placeholder: "Enter your Mybring API key" },
      { key: "email", label: "API UID (email)", placeholder: "your-email@mybring.com" },
    ],
    events: CARRIER_EVENTS,
    faq: [
      {
        q: "Where do I find my Bring API credentials?",
        a: "Log in to mybring.com, go to Settings > API and register for the Tracking API. Your API key and UID (email) will be shown there.",
      },
      {
        q: "What is the API UID?",
        a: "The API UID is the email address you registered with on mybring.com. It is sent as the X-MyBring-API-Uid header along with your API key.",
      },
      {
        q: "Which countries does Bring cover?",
        a: "Bring covers Norway, Sweden, Denmark, and Finland with full tracking support including estimated delivery dates.",
      },
    ],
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
    howTo: "Enter your DAO API credentials (Kundeid:Kode format) to enable parcel tracking.",
    fields: [{ key: "apiKey", label: "API Key", secret: true, placeholder: "Kundeid:Kode" }],
    events: CARRIER_EVENTS,
    faq: [
      {
        q: "Where do I find my DAO credentials?",
        a: "Contact DAO365 support to request API access. You will receive a Kundeid (customer ID) and Kode (code) which should be entered in the format Kundeid:Kode.",
      },
      {
        q: "What tracking data does DAO provide?",
        a: "DAO provides pickup, transit, and delivery events for parcels shipped within Denmark. Amplio shows them once live tracking is switched on.",
      },
    ],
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
    howTo: "Enter your Budbee API credentials to enable shipment tracking. Use the format username:password for Basic Auth.",
    fields: [{ key: "apiKey", label: "API Key (Basic Auth)", secret: true, placeholder: "username:password" }],
    events: CARRIER_EVENTS,
    faq: [
      {
        q: "Where do I find my Budbee API credentials?",
        a: "Contact your Budbee account manager to receive API credentials. They will provide a username (API key) and password (API secret) for Basic Auth access.",
      },
      { q: "How often are shipments updated?", a: "Once live tracking is switched on, active Budbee shipments are checked every 15 minutes to 2 hours depending on their current status. Delivered shipments stop being checked automatically." },
      {
        q: "Which countries does Budbee cover?",
        a: "Budbee operates in Sweden, Denmark, Finland, the Netherlands, and Belgium, offering same-day and next-day deliveries.",
      },
    ],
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
    howTo:
      "Homerunner is a multi-carrier shipping platform. Enable this integration if you book shipments via Homerunner - we'll track parcels using their unified API instead of calling each underlying carrier (Bring, PostNord, GLS, etc.) directly. Generate an integration token in your Homerunner dashboard under Integrations → Webservice.",
    fields: [
      { key: "email", label: "Username (login email)", placeholder: "your-email@your-company.com" },
      { key: "token", label: "Integration token", secret: true, placeholder: "Generated in your Homerunner dashboard" },
    ],
    extras: [
      {
        key: "sendOrders",
        label: "Send orders to Homerunner when the fulfillment hold is released",
        help: "Turn this on if you have to send each order to Homerunner by hand after the edit window. Needs the username and integration token below. Works independently of the tracking switch above. Only orders placed after you switch it on are sent.",
      },
    ],
    webhook: true,
    events: CARRIER_EVENTS,
    faq: [
      {
        q: "How do I get a Homerunner integration token?",
        a: "Log in to your Homerunner business account, go to Integrations → Webservice, and generate a new token. The username is your login email.",
      },
      {
        q: "Should I enable both Homerunner and the underlying carrier (e.g., Bring)?",
        a: "No - if you ship via Homerunner, just enable Homerunner. We'll route your tracking through their unified API. Enabling both would only matter if you also book some shipments directly with the underlying carrier outside of Homerunner.",
      },
      {
        q: "Which carriers does Homerunner cover?",
        a: "Homerunner aggregates Bring, PostNord, GLS, DAO, Budbee and other Nordic carriers. We surface the underlying carrier's events and timeline; Homerunner just normalizes the API.",
      },
      {
        q: "What does Test Connection check?",
        a: "It asks Homerunner for your shipments with your username and integration token, to confirm the token authenticates. We don't store any data from it.",
      },
    ],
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
