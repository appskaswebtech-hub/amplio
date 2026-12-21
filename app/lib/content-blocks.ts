/**
 * Content blocks ("Products and content" → Content block): the 15 block types,
 * the templates the "Add content block" popup offers, and the parser that
 * cleans what the editor sends. Client-safe.
 *
 * The checkout, Thank you and Order status extensions draw these with
 * extensions/<name>/src/ContentBlocks.jsx; the app's preview with BlockView in
 * the strategy editor.
 */

export const CONTENT_TYPES = [
  "TRUST_BADGES",
  "REVIEW",
  "REASSURANCE",
  "PAYMENT_ICONS",
  "SUBSCRIPTION",
  "INCLUDED",
  "FAQ",
  "BANNER",
  "TEXT",
  "CHECKBOX",
  "TEXT_BOX",
  "SURVEY",
  "REWARDS",
  "CAMPAIGN_IMAGE",
  "IMAGE",
] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

/** Most blocks one strategy can have. */
export const MAX_CONTENT_BLOCKS = 6;

/** The icons checkout and customer accounts can show (the admin icon set has them too). */
export const CHECKOUT_ICONS = [
  "alert-circle",
  "alert-triangle-filled",
  "alert-triangle",
  "arrow-down",
  "arrow-left",
  "arrow-right",
  "arrow-up-right",
  "arrow-up",
  "bag",
  "bullet",
  "calendar",
  "camera",
  "caret-down",
  "cart",
  "cash-dollar",
  "categories",
  "check-circle",
  "check-circle-filled",
  "check",
  "chevron-down",
  "chevron-left",
  "chevron-right",
  "chevron-up",
  "circle",
  "clipboard",
  "clock",
  "credit-card",
  "delete",
  "delivered",
  "delivery",
  "disabled",
  "discount",
  "edit",
  "email",
  "empty",
  "external",
  "filter",
  "geolocation",
  "gift-card",
  "globe",
  "grid",
  "image",
  "info-filled",
  "info",
  "list-bulleted",
  "location",
  "lock",
  "map",
  "menu-horizontal",
  "menu-vertical",
  "menu",
  "minus",
  "mobile",
  "note",
  "order",
  "organization",
  "plus",
  "profile",
  "question-circle-filled",
  "question-circle",
  "reorder",
  "reset",
  "return",
  "savings",
  "search",
  "settings",
  "star-filled",
  "star-half",
  "star",
  "store",
  "truck",
  "upload",
  "x-circle-filled",
  "x-circle",
  "x",
] as const;
export type CheckoutIcon = (typeof CHECKOUT_ICONS)[number];

/** Icons offered in the editor (the rest are arrows, carets and the like). */
export const PICKABLE_ICONS: { icon: CheckoutIcon; label: string }[] = [
  { icon: "star", label: "Star" },
  { icon: "star-filled", label: "Star (filled)" },
  { icon: "check-circle", label: "Check circle" },
  { icon: "check-circle-filled", label: "Check circle (filled)" },
  { icon: "check", label: "Check" },
  { icon: "lock", label: "Lock" },
  { icon: "truck", label: "Truck" },
  { icon: "delivery", label: "Delivery" },
  { icon: "delivered", label: "Delivered" },
  { icon: "return", label: "Return" },
  { icon: "reset", label: "Exchange" },
  { icon: "reorder", label: "Reorder" },
  { icon: "discount", label: "Discount tag" },
  { icon: "gift-card", label: "Gift" },
  { icon: "savings", label: "Savings" },
  { icon: "cash-dollar", label: "Money" },
  { icon: "credit-card", label: "Card" },
  { icon: "bag", label: "Bag" },
  { icon: "cart", label: "Cart" },
  { icon: "order", label: "Order" },
  { icon: "store", label: "Store" },
  { icon: "globe", label: "Globe" },
  { icon: "location", label: "Location" },
  { icon: "calendar", label: "Calendar" },
  { icon: "clock", label: "Clock" },
  { icon: "email", label: "Email" },
  { icon: "mobile", label: "Phone" },
  { icon: "profile", label: "Person" },
  { icon: "organization", label: "Team" },
  { icon: "note", label: "Note" },
  { icon: "clipboard", label: "Clipboard" },
  { icon: "info", label: "Info" },
  { icon: "question-circle", label: "Question" },
  { icon: "alert-circle", label: "Alert" },
  { icon: "alert-triangle", label: "Warning" },
  { icon: "image", label: "Image" },
  { icon: "camera", label: "Camera" },
  { icon: "settings", label: "Settings" },
  { icon: "categories", label: "Categories" },
  { icon: "list-bulleted", label: "List" },
];

/** Colours an icon or checkmark can take (checkout tones). */
export const TONES = ["auto", "neutral", "info", "success", "warning", "critical"] as const;
export type Tone = (typeof TONES)[number];
export const TONE_LABEL: Record<Tone, string> = {
  auto: "Default",
  neutral: "Gray",
  info: "Blue",
  success: "Green",
  warning: "Orange",
  critical: "Red",
};

export const BANNER_TONES = ["info", "success", "warning", "critical"] as const;
export type BannerTone = (typeof BANNER_TONES)[number];

export const ALIGNS = ["start", "center", "end"] as const;
export type Align = (typeof ALIGNS)[number];
export const ALIGN_LABEL: Record<Align, string> = { start: "Left", center: "Center", end: "Right" };

/** Payment methods offered for Payment icons (checkout's PaymentIcon names). */
export const PAYMENT_METHODS: { id: string; label: string }[] = [
  { id: "visa", label: "Visa" },
  { id: "mastercard", label: "Mastercard" },
  { id: "american-express", label: "American Express" },
  { id: "paypal", label: "PayPal" },
  { id: "apple-pay", label: "Apple Pay" },
  { id: "google-pay", label: "Google Pay" },
  { id: "shop-pay", label: "Shop Pay" },
  { id: "klarna", label: "Klarna" },
  { id: "maestro", label: "Maestro" },
  { id: "discover", label: "Discover" },
  { id: "diners-club", label: "Diners Club" },
  { id: "jcb", label: "JCB" },
  { id: "unionpay", label: "UnionPay" },
  { id: "afterpay", label: "Afterpay" },
  { id: "amazon", label: "Amazon Pay" },
  { id: "venmo", label: "Venmo" },
  { id: "ideal", label: "iDEAL" },
  { id: "bancontact", label: "Bancontact" },
  { id: "mobilepay", label: "MobilePay" },
  { id: "dankort", label: "Dankort" },
];

export const REWARD_BASES = ["SUBTOTAL", "ITEMS", "TAGGED"] as const;
export type RewardBasis = (typeof REWARD_BASES)[number];

export const TEXT_STYLES = ["heading", "bold", "body", "small"] as const;
export type TextStyle = (typeof TEXT_STYLES)[number];

/**
 * A row with an icon, a headline and a short text. The icon is the
 * merchant's own image (Shopify Files link, or one of the app's
 * /block-icons), else an Iconoir icon in `color`, else a Shopify icon.
 */
export interface IconRow {
  icon: CheckoutIcon | "";
  /** https image, or an app icon path (/block-icons/…svg); "" = none. */
  image: string;
  /** Iconoir icon name (drawn by the app in `color`); "" = none. */
  iconoir: string;
  /** #RRGGBB for the Iconoir icon. */
  color: string;
  tone: Tone;
  headline: string;
  /** **bold** and [links](https://…) work. */
  text: string;
}
/** An icon picked on the block page: own image, else Iconoir in `color`. */
export interface IconPick {
  iconoir: string;
  image: string;
  color: string;
}

/** Customize → Look (the blocks with a full editor page). */
export const LOOK_STYLES = ["PLAIN", "OUTLINED", "DASHED", "FILLED"] as const;
export type LookStyle = (typeof LOOK_STYLES)[number];
export const SPACINGS = ["COMPACT", "DEFAULT", "ROOMY", "CUSTOM"] as const;
export type Spacing = (typeof SPACINGS)[number];
export interface Look {
  style: LookStyle;
  spacing: Spacing;
  /** CUSTOM spacing in px (0-48). */
  gap: number;
}
export const DEFAULT_LOOK: Look = { style: "PLAIN", spacing: "DEFAULT", gap: 16 };
/** Gap between rows in px for a spacing (CUSTOM: its own gap). */
export const spacingPx = (l: Look) =>
  l.spacing === "COMPACT" ? 8 : l.spacing === "ROOMY" ? 24 : l.spacing === "CUSTOM" ? l.gap : 16;

/** Featured review: how titles, reviews and names are set. */
export const TEXT_LOOKS = ["REGULAR", "BOLD", "ITALIC", "SMALL"] as const;
export type TextLook = (typeof TEXT_LOOKS)[number];
export interface ReviewItem {
  rating: number;
  title: string;
  quote: string;
  author: string;
}

/** Types edited on their own page (app.blocks.$id); the rest in the popup. */
export const PAGE_TYPES: readonly ContentType[] = CONTENT_TYPES;

/** FAQ: questions in separate cards, one card, or always open (no disclosure). */
export const FAQ_LAYOUTS = ["SEPARATE", "ONE", "OPEN"] as const;
export type FaqLayout = (typeof FAQ_LAYOUTS)[number];
export const CORNERS = ["NONE", "SMALL", "MEDIUM", "LARGE"] as const;
export type Corners = (typeof CORNERS)[number];
/** Icons offered for FAQ questions (checkout icons). */
export const FAQ_ICONS: CheckoutIcon[] = [
  "delivery",
  "order",
  "clock",
  "edit",
  "credit-card",
  "lock",
  "gift-card",
  "discount",
  "globe",
  "email",
  "question-circle",
];
export interface SubscriptionRow {
  /** Shopify icon (older blocks). */
  icon: CheckoutIcon | "";
  tone: Tone;
  /** Own image, else Iconoir in `color`. */
  iconoir: string;
  image: string;
  color: string;
  label: string;
}
export interface FaqItem {
  q: string;
  /** **bold** and [links] work. */
  a: string;
  icon: CheckoutIcon | "";
  /** Start expanded. */
  open: boolean;
}
export interface TextRow {
  style: TextStyle;
  /** "auto" = normal, "neutral" = gray, or a colour tone. */
  tone: Tone;
  /** Older blocks aligned each row; the block's align is used now. */
  align: Align;
  /** Shopify icon (older blocks). */
  icon: CheckoutIcon | "";
  /** Own image, else Iconoir in `color`. */
  iconoir: string;
  image: string;
  color: string;
  /** Words can be links: [label](https://… | /pages/… | tel:… | mailto:…), and **bold**. */
  text: string;
}
export interface RewardTier {
  /** Store currency (SUBTOTAL) or number of items. */
  amount: number;
  /** Up to 20 characters. */
  name: string;
  icon: CheckoutIcon | "";
}

/** Text → Custom spacing: padding inside the block's frame. */
export const PADDINGS = ["NONE", "SMALL", "DEFAULT", "LARGE"] as const;
export type Padding = (typeof PADDINGS)[number];
export const paddingPx = (p: Padding) => (p === "NONE" ? 0 : p === "SMALL" ? 8 : p === "LARGE" ? 24 : 14);
export interface Sides {
  top: Padding;
  right: Padding;
  bottom: Padding;
  left: Padding;
}
/** Campaign image / Image: how wide the image is. */
export const WIDTHS = ["FULL", "TWO_THIRDS", "HALF", "THIRD"] as const;
export type ImageWidth = (typeof WIDTHS)[number];
export const widthPct = (w: ImageWidth) => (w === "TWO_THIRDS" ? 67 : w === "HALF" ? 50 : w === "THIRD" ? 33 : 100);
/** Rewards bar message words: what's left, the next reward, its amount, the cart so far. */
export const REWARD_TOKENS = [
  { token: "$remaining", label: "Amount left" },
  { token: "$reward", label: "Reward" },
  { token: "$target", label: "Reward's amount" },
  { token: "$cart", label: "Cart so far" },
] as const;

export type ContentBlock =
  | ({ type: "TRUST_BADGES"; items: IconRow[]; align: Align; layout: "STACKED" | "SIDE"; boldHeadings: boolean } & Look)
  | ({
      type: "REVIEW";
      items: ReviewItem[];
      /** The star drawn for each point of a rating. */
      star: IconPick;
      align: Align;
      titleStyle: TextLook;
      reviewStyle: TextLook;
      nameStyle: TextLook;
      dividers: "NONE" | "BETWEEN";
    } & Look)
  | ({ type: "REASSURANCE"; heading: string; items: IconRow[]; align: Align; boldHeadings: boolean } & Look)
  | ({ type: "PAYMENT_ICONS"; icons: string[]; text: string; align: Align } & Look)
  | ({ type: "SUBSCRIPTION"; heading: string; items: SubscriptionRow[]; align: Align; boldText: boolean } & Look)
  | ({
      type: "INCLUDED";
      items: string[];
      /** Older blocks: the checkmark tone (`color` is used now). */
      tone: Tone;
      /** Checkmark #RRGGBB. */
      color: string;
      align: Align;
      boldText: boolean;
    } & Look)
  | ({ type: "FAQ"; heading: string; items: FaqItem[]; layout: FaqLayout; corners: Corners } & Look)
  | ({
      type: "BANNER";
      tone: BannerTone;
      heading: string;
      /** **bold** and [links] work. */
      text: string;
      collapsible: boolean;
      dismissible: boolean;
    } & Look)
  | ({
      type: "TEXT";
      rows: TextRow[];
      align: Align;
      /** Custom spacing: padding inside the frame (`sides` = each side on its own) and px between rows. */
      padding: Padding;
      sides: Sides | null;
      rowGap: number;
    } & Look)
  | ({
      type: "CHECKBOX";
      heading: string;
      text: string;
      label: string;
      /** Checkout only: shoppers can't pay until it's ticked. */
      required: boolean;
      /** Name of the order's Additional details line the answer is saved as. */
      key: string;
      align: Align;
    } & Look)
  | ({
      type: "TEXT_BOX";
      heading: string;
      text: string;
      label: string;
      multiline: boolean;
      maxLength: number;
      key: string;
    } & Look)
  | ({ type: "SURVEY"; question: string; options: string[]; multiple: boolean; key: string } & Look)
  | ({
      type: "REWARDS";
      basis: RewardBasis;
      /** TAGGED: items of products with this tag count. */
      tag: string;
      /** Only these products count (none = every product). */
      products: { id: string; title: string }[];
      /** SUBTOTAL: the store currency the amounts are in. */
      currency: string;
      /** $remaining, $reward, $target and $cart are filled in. */
      heading: string;
      subtext: string;
      /** Once every reward is unlocked: show `doneText`, or hide the bar. */
      doneMode: "MESSAGE" | "HIDE";
      doneText: string;
      tiers: RewardTier[];
      barStyle: "STEPS" | "ONE";
      align: Align;
    } & Look)
  | ({
      type: "CAMPAIGN_IMAGE";
      image: string;
      alt: string;
      /** Screen readers skip it (empty alt). */
      decorative: boolean;
      link: string;
      width: ImageWidth;
      corners: Corners;
    } & Look)
  | ({
      type: "IMAGE";
      image: string;
      alt: string;
      decorative: boolean;
      link: string;
      align: Align;
      width: ImageWidth;
      corners: Corners;
    } & Look);

export type BlockOf<T extends ContentType> = Extract<ContentBlock, { type: T }>;
/** Blocks that collect an answer from the shopper. */
export type InputBlock = BlockOf<"CHECKBOX" | "TEXT_BOX" | "SURVEY">;
export const INPUT_TYPES: readonly ContentType[] = ["CHECKBOX", "TEXT_BOX", "SURVEY"];
export const isInputBlock = (b: ContentBlock): b is InputBlock => INPUT_TYPES.includes(b.type);

/**
 * What the server adds to a block for the shopper's page: the cart's
 * products with the Rewards bar's tag, the placed order's progress, and an
 * answer already saved on the order.
 */
export type PreparedBlock = ContentBlock & {
  taggedIds?: string[];
  current?: number;
  answer?: string;
  /** Included in your order: the checkmark drawn in the block's colour. */
  checkImage?: string;
};

/* ------------------------------------------------------------- templates */

export const CONTENT_GROUPS = [
  "Build trust",
  "Answer questions",
  "Ask shoppers",
  "Grow orders",
  "Show images",
] as const;
export type ContentGroup = (typeof CONTENT_GROUPS)[number];

export interface ContentTemplate {
  type: ContentType;
  group: ContentGroup;
  title: string;
  subtitle: string;
  recommended?: boolean;
  description: string;
  how: string[];
  best: string[];
  /** The block the template starts with (also its preview). */
  sample: ContentBlock;
  /** Icon on the strategy page's block rows (admin icon). */
  icon: string;
}

const textRow = (style: TextStyle, tone: Tone, icon: CheckoutIcon | "", iconoir: string, text: string): TextRow => ({
  style,
  tone,
  align: "start",
  icon,
  iconoir,
  image: "",
  color: "#303030",
  text,
});
/** The app's sample banner (public/block-images), until the merchant picks an image. */
export const SAMPLE_IMAGE = "/block-images/campaign-sample.png";

const row = (icon: CheckoutIcon, headline: string, text: string, iconoir = "", image = ""): IconRow => ({
  icon,
  image,
  iconoir,
  color: "#323232",
  tone: "auto",
  headline,
  text,
});

export const CONTENT_TEMPLATES: ContentTemplate[] = [
  {
    type: "TRUST_BADGES",
    group: "Build trust",
    title: "Trust badges",
    subtitle: "Ratings and quality promises",
    recommended: true,
    icon: "star",
    description: "Add verified review, quality, or purchase details with clear icon rows.",
    how: [
      "Stacks icon rows, each with a headline and a short description.",
      "Choose icons from Iconoir and set their color, or upload your own from Shopify Files.",
    ],
    best: [
      "Reassurance right before payment: reviews, testing, guarantees.",
      "Stores whose buyers hesitate on quality or authenticity.",
    ],
    sample: {
      type: "TRUST_BADGES",
      items: [
        row("star", "Add a verified customer rating", "Replace this text with a rating and review count you can verify.", "star"),
        row(
          "check-circle",
          "Add a quality assurance point",
          "Describe a quality or testing process your business can verify.",
          "check-circle",
        ),
      ],
      align: "start",
      layout: "STACKED",
      boldHeadings: true,
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "REVIEW",
    group: "Build trust",
    title: "Featured review",
    subtitle: "Your best customer review",
    icon: "star-filled",
    description: "Show one real customer review with its star rating and who wrote it.",
    how: [
      "A star rating, the review in the customer's words and their name.",
      "Align it left, center or right.",
    ],
    best: [
      "Offers where one honest review answers the main doubt.",
      "New products that don't have many reviews yet.",
    ],
    sample: {
      type: "REVIEW",
      items: [{ rating: 5, title: "Add a verified review headline", quote: "Add a verified customer quote.", author: "Customer name" }],
      star: { iconoir: "star--solid", image: "", color: "#E8A317" },
      align: "start",
      titleStyle: "BOLD",
      reviewStyle: "REGULAR",
      nameStyle: "REGULAR",
      dividers: "NONE",
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "REASSURANCE",
    group: "Build trust",
    title: "Purchase reassurance",
    subtitle: "How returns and exchanges work",
    icon: "return",
    description: "Heading, divider, and icon rows for returns and exchange policies.",
    how: [
      "A heading, a divider, then icon rows with a headline and description each.",
      "Align the whole block left, center or right.",
    ],
    best: [
      "Returns, exchange and warranty policies in one place.",
      "Higher-priced offers where policy questions stall the sale.",
    ],
    sample: {
      type: "REASSURANCE",
      heading: "Why shop with us",
      items: [
        row(
          "return",
          "Add your returns policy headline",
          "Describe your returns window and how refunds work.",
          "",
          "/block-icons/purchase-reassurance-returns.svg",
        ),
        row(
          "reset",
          "Add your exchange policy headline",
          "Describe how customers can exchange items or get refunds online.",
          "",
          "/block-icons/purchase-reassurance-exchange.svg",
        ),
      ],
      align: "start",
      boldHeadings: true,
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "PAYMENT_ICONS",
    group: "Build trust",
    title: "Payment icons",
    subtitle: "The ways shoppers can pay",
    icon: "credit-card",
    description: "Show accepted payment methods in a row of branded icons.",
    how: [
      "A row of branded icons for the payment methods you accept, up to ten.",
      "Align it left, center or right, and add short text beside it.",
    ],
    best: [
      "Showing accepted wallets and cards near the offers.",
      "International stores with several local payment methods.",
    ],
    sample: {
      type: "PAYMENT_ICONS",
      icons: ["visa", "mastercard", "american-express", "paypal", "apple-pay", "shop-pay"],
      text: "",
      align: "center",
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "SUBSCRIPTION",
    group: "Answer questions",
    title: "Subscription benefits",
    subtitle: "What subscribers get",
    icon: "calendar",
    description: "List verified subscription benefits with compact icons.",
    how: ["A section title over compact icon and label rows.", "Each row is one benefit; pick any icon and color."],
    best: [
      "Explaining what a subscription includes before someone opts in.",
      "Subscribe-and-save offers on the checkout page.",
    ],
    sample: {
      type: "SUBSCRIPTION",
      heading: "Your subscription includes:",
      items: [
        { icon: "truck", tone: "auto", iconoir: "delivery-truck", image: "", color: "#1A1A1A", label: "Add a shipping benefit" },
        { icon: "cash-dollar", tone: "auto", iconoir: "hand-cash", image: "", color: "#1A1A1A", label: "Add a guarantee" },
        { icon: "calendar", tone: "auto", iconoir: "pause", image: "", color: "#1A1A1A", label: "Add a subscription option" },
      ],
      align: "start",
      boldText: false,
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "INCLUDED",
    group: "Answer questions",
    title: "Included in your order",
    subtitle: "A checklist of what's included",
    icon: "check-circle",
    description: "Stackable checklist of features with a shared checkmark color.",
    how: [
      "A checklist of lines with one shared checkmark color.",
      "Add a line per feature; reorder or remove as the offer changes.",
    ],
    best: ["Spelling out what a bundle or kit contains.", "Feature lists for a hero product in its details."],
    sample: {
      type: "INCLUDED",
      items: ["Add the first included benefit", "Add the second included benefit", "Add the third included benefit"],
      tone: "success",
      color: "#2D6A4F",
      align: "start",
      boldText: false,
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "FAQ",
    group: "Answer questions",
    title: "FAQ",
    subtitle: "Answers to common questions",
    icon: "question-circle",
    description: "Stack expandable questions with Shopify Detail disclosures — add as many as you need.",
    how: [
      "Questions that expand to reveal short answers, using checkout's own disclosure.",
      "Add as many questions as you need and reorder them.",
    ],
    best: [
      "Shipping, returns and sizing questions that slow people down.",
      "Offers that need a sentence or two of explanation.",
    ],
    sample: {
      type: "FAQ",
      heading: "Frequently asked questions",
      items: [
        { q: "When will my order ship?", a: "Add the shipping timeframe that applies to your store.", icon: "", open: true },
        { q: "Can I change my shipping address?", a: "Explain how and until when customers can change it.", icon: "", open: false },
        { q: "How do returns work?", a: "Describe your returns window and how refunds work.", icon: "", open: false },
      ],
      layout: "SEPARATE",
      corners: "MEDIUM",
      style: "OUTLINED",
      spacing: "DEFAULT",
      gap: 16,
    },
  },
  {
    type: "BANNER",
    group: "Answer questions",
    title: "Banner",
    subtitle: "A status or next step that stands out",
    icon: "info",
    description: "Highlight a status, warning, or required action so buyers stay informed during checkout.",
    how: [
      "A heading and body in a checkout banner with a tone: info, success, warning or critical.",
      "Optionally collapsible, so the body hides until tapped, or dismissible.",
    ],
    best: [
      "Delivery cut-offs, stock notices and other must-read updates.",
      "Explaining a limit or a rule before someone hits it.",
    ],
    sample: {
      type: "BANNER",
      tone: "info",
      heading: "Add a banner heading",
      text: "Add the message shoppers should see.",
      collapsible: false,
      dismissible: false,
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "TEXT",
    group: "Answer questions",
    title: "Text",
    subtitle: "Headings, text and links",
    icon: "text",
    description: "Stack headings, copy and links. Turn a phone number or email address into one tap.",
    how: [
      "Rows of headings, body copy and links, each with its own style, tone and alignment.",
      "Link words with [text](https://...); tel: and mailto: make tap-to-call and email links.",
    ],
    best: [
      "A short note about delivery, support hours or how to reach you.",
      "Custom copy that none of the other templates covers.",
    ],
    sample: {
      type: "TEXT",
      rows: [
        textRow("bold", "auto", "", "", "Need a hand with your order?"),
        textRow("body", "auto", "", "", "Our team can help with sizing, delivery and anything else before it ships."),
        textRow("body", "auto", "mobile", "phone", "[Call us](tel:+10000000000)"),
        textRow("body", "auto", "email", "mail", "[Email us](mailto:hello@example.com)"),
        textRow("small", "neutral", "", "", "Monday to Friday, 9am to 5pm"),
      ],
      align: "start",
      padding: "DEFAULT",
      sides: null,
      rowGap: 8,
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "CHECKBOX",
    group: "Ask shoppers",
    title: "Checkbox",
    subtitle: "A box shoppers tick to agree",
    icon: "check",
    description: "Ask shoppers to agree, and save it on the order.",
    how: [
      "A checkbox with an optional heading and subtext. Shows on Checkout, Thank you and Order status.",
      "Saved on the order under Additional details, for Flow and other apps.",
    ],
    best: ["Subscription consent.", "Terms the shopper must accept before paying."],
    sample: {
      type: "CHECKBOX",
      heading: "",
      text: "",
      label: "I understand this order starts a subscription that renews until I cancel.",
      required: false,
      key: "Subscription consent",
      align: "start",
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "TEXT_BOX",
    group: "Ask shoppers",
    title: "Text box",
    subtitle: "A gift message or note",
    icon: "note",
    description: "Collect a gift message or instructions.",
    how: [
      "A one-line or taller text box with an optional heading and subtext. Shows on Checkout, Thank you and Order status.",
      "Set a character limit.",
    ],
    best: ["Gift messages.", "Delivery instructions."],
    sample: {
      type: "TEXT_BOX",
      heading: "Sending a gift?",
      text: "Add a message and we'll print it on a card in the box.",
      label: "Gift message",
      multiline: true,
      maxLength: 200,
      key: "Gift message",
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "SURVEY",
    group: "Ask shoppers",
    title: "Surveys",
    subtitle: "A question with set answers",
    recommended: true,
    icon: "list-bulleted",
    description: "Ask one question with answers to pick from, and save the answer on the order.",
    how: [
      "A question with two to eight answers; shoppers pick one, or several if you allow it. Shows on Checkout, Thank you and Order status.",
      "Saved on the order under Additional details, next to the order it came with.",
    ],
    best: ["Learning how shoppers found your store.", "Quick feedback without a separate survey tool."],
    sample: {
      type: "SURVEY",
      question: "How did you hear about us?",
      options: ["Instagram", "A friend", "Google search", "Other"],
      multiple: false,
      key: "How did you hear about us",
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "REWARDS",
    group: "Grow orders",
    title: "Rewards bar",
    subtitle: "Rewards that unlock as the cart grows",
    icon: "gift-card",
    description: "A bar that fills as the cart grows and unlocks up to three rewards on the way.",
    how: [
      "Counts the cart subtotal or the number of items, of every product or only the ones you choose.",
      "Up to three rewards. Each shows its icon, name and amount under the bar, on phones too.",
    ],
    best: ["Free shipping thresholds that lift order value.", "Spend more, get more: a gift, then a discount."],
    sample: {
      type: "REWARDS",
      basis: "SUBTOTAL",
      tag: "",
      products: [],
      currency: "",
      heading: "Spend $remaining more to unlock $reward",
      subtext: "Unlock each reward as your cart grows.",
      doneMode: "MESSAGE",
      doneText: "You've unlocked every reward.",
      tiers: [
        { amount: 50, name: "Free shipping", icon: "truck" },
        { amount: 100, name: "10% off", icon: "discount" },
        { amount: 150, name: "Free gift", icon: "gift-card" },
      ],
      barStyle: "STEPS",
      align: "start",
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "CAMPAIGN_IMAGE",
    group: "Show images",
    title: "Campaign image",
    subtitle:
      "One wide image on its own or above your offers, for a collection, a sale, or an announcement. Link it to a page on your store.",
    icon: "image",
    description:
      "One wide image on its own or above your offers, for a collection, a sale, or an announcement. Link it to a page on your store.",
    how: [
      "Shows one wide image from Shopify Files, on its own or above your offers.",
      "Link it to a collection or page on your store.",
    ],
    best: ["Announcing a sale or a new collection at checkout.", "Giving the offers under it a headline and a mood."],
    sample: {
      type: "CAMPAIGN_IMAGE",
      image: SAMPLE_IMAGE,
      alt: "Campaign image",
      decorative: false,
      link: "",
      width: "FULL",
      corners: "SMALL",
      ...DEFAULT_LOOK,
    },
  },
  {
    type: "IMAGE",
    group: "Show images",
    title: "Image",
    subtitle: "One image, with an optional link",
    icon: "image",
    description: "Show one image at its own size, like a size chart, a badge or a product detail.",
    how: [
      "Shows one image from Shopify Files, aligned left, center or right.",
      "Add alt text, and a link to a page on your store if you like.",
    ],
    best: ["Size charts, care labels and certificates.", "A badge or award that builds trust."],
    sample: {
      type: "IMAGE",
      image: SAMPLE_IMAGE,
      alt: "Announcement",
      decorative: false,
      link: "",
      align: "center",
      width: "FULL",
      corners: "SMALL",
      ...DEFAULT_LOOK,
    },
  },
];

export const TEMPLATE_BY_TYPE = Object.fromEntries(CONTENT_TEMPLATES.map((t) => [t.type, t])) as Record<
  ContentType,
  ContentTemplate
>;

/** A fresh copy of a template's starting block. */
export const newBlock = (type: ContentType): ContentBlock =>
  JSON.parse(JSON.stringify(TEMPLATE_BY_TYPE[type].sample)) as ContentBlock;

/* --------------------------------------------------------------- helpers */

/** Text with its [label](url) links turned into parts; unsafe links stay plain text. */
export function linkParts(text: string): Array<{ text: string; href?: string }> {
  const out: Array<{ text: string; href?: string }> = [];
  const re = /\[([^\]]{1,200})\]\(([^)\s]{1,500})\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    const href = cleanLink(m[2], true);
    out.push(href ? { text: m[1], href } : { text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/**
 * Text with **bold** words and [label](url) links, as parts. Unsafe links stay
 * plain text. (The extensions' ContentBlocks.jsx has the same code.)
 */
export function richParts(text: string): Array<{ text: string; bold?: boolean; href?: string }> {
  const out: Array<{ text: string; bold?: boolean; href?: string }> = [];
  for (const p of linkParts(text)) {
    if (p.href) {
      out.push(p);
      continue;
    }
    for (const t of p.text.split(/(\*\*[^*]+\*\*)/)) {
      if (!t) continue;
      out.push(/^\*\*[^*]+\*\*$/.test(t) ? { text: t.slice(2, -2), bold: true } : { text: t });
    }
  }
  return out;
}

/** "Generate" on the block page: the type and what the block is about. */
export function generateName(b: ContentBlock): string {
  const title = TEMPLATE_BY_TYPE[b.type].title;
  const plain = (t: string) =>
    richParts(t)
      .map((p) => p.text)
      .join("")
      .trim();
  let about = "";
  if (b.type === "REASSURANCE" && b.heading) about = b.heading;
  else if (b.type === "TRUST_BADGES" || b.type === "REASSURANCE")
    about = b.items
      .map((i) => plain(i.headline))
      .filter(Boolean)
      .slice(0, 2)
      .join(" + ");
  else if (b.type === "REVIEW")
    about = b.items
      .map((i) => i.author || i.title)
      .filter(Boolean)
      .slice(0, 2)
      .join(" + ");
  else if (b.type === "SUBSCRIPTION") about = b.heading || b.items.map((i) => i.label).slice(0, 2).join(" + ");
  else if (b.type === "INCLUDED") about = b.items.slice(0, 2).join(" + ");
  else if (b.type === "FAQ") about = `${b.items.length} question${b.items.length === 1 ? "" : "s"}`;
  else if (b.type === "BANNER") about = plain(b.heading || b.text);
  else if (b.type === "TEXT") about = plain(b.rows[0]?.text ?? "");
  else if (b.type === "CHECKBOX" || b.type === "TEXT_BOX") about = b.key;
  else if (b.type === "SURVEY") about = b.question;
  else if (b.type === "REWARDS") about = b.tiers.map((t) => t.name).join(" + ");
  else if (b.type === "CAMPAIGN_IMAGE" || b.type === "IMAGE") about = b.decorative ? "" : b.alt;
  else if (b.type === "PAYMENT_ICONS") {
    const names = b.icons.map((i) => PAYMENT_METHODS.find((p) => p.id === i)?.label ?? i);
    about = names.slice(0, 3).join(", ") + (names.length > 3 ? " +" + (names.length - 3) : "");
  }
  return (about ? `${title} · ${about}` : title).slice(0, 200);
}

/** "Spend $remaining more to unlock $reward" with the values filled in. */
export const fillReward = (t: string, v: { remaining: string; reward: string; target: string; cart: string }) =>
  t
    .replace(/\$remaining/g, () => v.remaining)
    .replace(/\$reward/g, () => v.reward)
    .replace(/\$target/g, () => v.target)
    .replace(/\$cart/g, () => v.cart);

/** One line about the block for the strategy page. */
export function blockSummary(b: ContentBlock): string {
  const cut = (s: string) => (s.length > 70 ? `${s.slice(0, 70)}…` : s);
  const plain = (s: string) => linkParts(s).map((p) => p.text).join("");
  switch (b.type) {
    case "TRUST_BADGES":
      return cut(b.items.map((i) => i.headline).filter(Boolean).join(" · "));
    case "REVIEW":
      return cut(
        b.items.length > 1
          ? `${b.items.length} reviews`
          : `${"★".repeat(b.items[0]?.rating ?? 0)} ${b.items[0]?.title || b.items[0]?.quote || ""}`,
      );
    case "REASSURANCE":
      return cut(b.heading || b.items.map((i) => i.headline).join(" · "));
    case "PAYMENT_ICONS":
      return cut(
        b.icons.map((i) => PAYMENT_METHODS.find((p) => p.id === i)?.label ?? i).join(", "),
      );
    case "SUBSCRIPTION":
      return cut(b.heading || b.items.map((i) => i.label).join(" · "));
    case "INCLUDED":
      return cut(b.items.join(" · "));
    case "FAQ":
      return cut(`${b.items.length} question${b.items.length === 1 ? "" : "s"}${b.heading ? ` · ${b.heading}` : ""}`);
    case "BANNER":
      return cut(b.heading || b.text);
    case "TEXT":
      return cut(plain(b.rows[0]?.text ?? ""));
    case "CHECKBOX":
      return cut(`${b.label} → saved as “${b.key}”`);
    case "TEXT_BOX":
      return cut(`${b.label || b.heading} → saved as “${b.key}”`);
    case "SURVEY":
      return cut(`${b.question} → saved as “${b.key}”`);
    case "REWARDS":
      return cut(b.tiers.map((t) => t.name).join(" · "));
    case "CAMPAIGN_IMAGE":
    case "IMAGE":
      return cut(b.alt || b.image.split("/").pop()?.split("?")[0] || "Image");
  }
}

/* ---------------------------------------------------------------- parser */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const str = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  (list as readonly string[]).includes(String(v)) ? (v as T) : fallback;
const icon = (v: unknown): CheckoutIcon | "" => oneOf<CheckoutIcon | "">([...CHECKOUT_ICONS, ""], v, "");
const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max) : []);

/** https URL (images) or one of the app's icons (/block-icons/…svg), or "" when it isn't one. */
export const cleanImage = (v: unknown) => {
  const s = String(v ?? "").trim().slice(0, 500);
  return /^https:\/\/[^\s"'<>]+$/.test(s) ||
    /^\/block-icons\/[a-z0-9-]{1,60}\.svg$/.test(s) ||
    /^\/block-images\/[a-z0-9-]{1,60}\.(png|jpg|svg)$/.test(s)
    ? s
    : "";
};
/** Iconoir icon name ("star", or "star--solid" for the filled one); "" when it isn't one. */
export const cleanIconoir = (v: unknown) => {
  const s = String(v ?? "")
    .trim()
    .toLowerCase();
  return s.length <= 70 && /^[a-z0-9]+(-[a-z0-9]+)*(--solid)?$/.test(s) ? s : "";
};
/** #RRGGBB (upper case), or the fallback. */
export const cleanColor = (v: unknown, fallback = "#323232") => {
  const s = String(v ?? "").trim();
  return /^#?[0-9a-fA-F]{6}$/.test(s) ? `#${s.replace("#", "").toUpperCase()}` : fallback;
};
const parseLook = (v: Record<string, unknown>): Look => ({
  style: oneOf(LOOK_STYLES, v.style, "PLAIN"),
  spacing: oneOf(SPACINGS, v.spacing, "DEFAULT"),
  gap: Math.max(0, Math.min(48, Math.round(Number(v.gap ?? 16)) || 0)),
});
const parsePick = (v: unknown, color: string): IconPick => {
  const o = isObj(v) ? v : {};
  return { iconoir: cleanIconoir(o.iconoir), image: cleanImage(o.image), color: cleanColor(o.color, color) };
};

/** A strategy's content: the saved blocks' ids, in order (entries are { ref }). */
export function parseRefs(json: string | null | undefined): string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json || "[]");
  } catch {
    raw = [];
  }
  const ids = (Array.isArray(raw) ? raw : [])
    .map((e) => (isObj(e) ? String(e.ref ?? "") : ""))
    .filter((id) => /^[a-z0-9]{8,40}$/i.test(id));
  return [...new Set(ids)].slice(0, MAX_CONTENT_BLOCKS);
}

/**
 * A link a shopper can follow: https, a path on the store ("/collections/sale"),
 * and with `contact` also tel: and mailto:. "" when it isn't one of those.
 */
export function cleanLink(v: unknown, contact = false): string {
  const s = String(v ?? "").trim().slice(0, 500);
  if (/^https:\/\/[^\s"'<>]+$/.test(s)) return s;
  if (/^\/(?!\/)[^\s"'<>]*$/.test(s)) return s;
  if (contact && /^tel:\+?[\d\s().-]{3,30}$/.test(s)) return s.replace(/\s/g, "");
  if (contact && /^mailto:[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]+$/.test(s)) return s;
  return "";
}

/** Name of the order's Additional details line: letters, digits, spaces, _ and -. */
export const cleanKey = (v: unknown) =>
  String(v ?? "")
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);

const iconRows = (v: unknown, max = 6): IconRow[] =>
  list(v, max)
    .filter(isObj)
    .map((r) => ({
      icon: icon(r.icon),
      image: cleanImage(r.image),
      iconoir: cleanIconoir(r.iconoir),
      color: cleanColor(r.color),
      tone: oneOf(TONES, r.tone, "auto"),
      headline: str(r.headline, 120),
      text: str(r.text, 300),
    }))
    .filter((r) => r.headline || r.text);

/** One block from the editor or the database, cleaned; null if it's not a block or has nothing to show. */
export function parseBlock(v: unknown): ContentBlock | null {
  if (!isObj(v)) return null;
  const align = oneOf(ALIGNS, v.align, "start");
  let b: ContentBlock;
  switch (v.type) {
    case "TRUST_BADGES":
      b = {
        type: "TRUST_BADGES",
        items: iconRows(v.items),
        align,
        layout: v.layout === "SIDE" ? "SIDE" : "STACKED",
        boldHeadings: v.boldHeadings !== false,
        ...parseLook(v),
      };
      return b.items.length ? b : null;
    case "REVIEW": {
      // Saved before several reviews: one review in rating / quote / author.
      const raw = Array.isArray(v.items) ? v.items : [{ rating: v.rating, title: "", quote: v.quote, author: v.author }];
      b = {
        type: "REVIEW",
        items: list(raw, 5)
          .filter(isObj)
          .map((r) => ({
            rating: Math.max(0, Math.min(5, Math.round(Number(r.rating) || 0))),
            title: str(r.title, 120),
            quote: str(r.quote, 500),
            author: str(r.author, 80),
          }))
          .filter((r) => r.quote || r.title),
        star: isObj(v.star) ? parsePick(v.star, "#E8A317") : { iconoir: "star--solid", image: "", color: "#E8A317" },
        align,
        titleStyle: oneOf(TEXT_LOOKS, v.titleStyle, "BOLD"),
        reviewStyle: oneOf(TEXT_LOOKS, v.reviewStyle, "REGULAR"),
        nameStyle: oneOf(TEXT_LOOKS, v.nameStyle, "REGULAR"),
        dividers: v.dividers === "BETWEEN" ? "BETWEEN" : "NONE",
        ...parseLook(v),
      };
      return b.items.length ? b : null;
    }
    case "REASSURANCE":
      b = {
        type: "REASSURANCE",
        heading: str(v.heading, 120),
        items: iconRows(v.items),
        align,
        boldHeadings: v.boldHeadings !== false,
        ...parseLook(v),
      };
      return b.items.length || b.heading ? b : null;
    case "PAYMENT_ICONS": {
      const known = new Set(PAYMENT_METHODS.map((p) => p.id));
      const icons = [...new Set(list(v.icons, 20).map(String))].filter((i) => known.has(i)).slice(0, 10);
      b = {
        type: "PAYMENT_ICONS",
        icons,
        text: str(v.text, 120),
        align: oneOf(ALIGNS, v.align, "center"),
        ...parseLook(v),
      };
      return icons.length ? b : null;
    }
    case "SUBSCRIPTION":
      b = {
        type: "SUBSCRIPTION",
        heading: str(v.heading, 120),
        items: list(v.items, 8)
          .filter(isObj)
          .map((r) => ({
            icon: icon(r.icon),
            tone: oneOf(TONES, r.tone, "auto"),
            iconoir: cleanIconoir(r.iconoir),
            image: cleanImage(r.image),
            color: cleanColor(r.color, "#1A1A1A"),
            label: str(r.label, 120),
          }))
          .filter((r) => r.label),
        align,
        boldText: v.boldText === true,
        ...parseLook(v),
      };
      return b.items.length ? b : null;
    case "INCLUDED": {
      const tone = oneOf(TONES, v.tone, "success");
      // Older blocks had only a tone: its colour becomes the checkmark colour.
      const toneColor: Record<Tone, string> = {
        auto: "#303030",
        neutral: "#616161",
        info: "#005BD3",
        success: "#2D6A4F",
        warning: "#B28400",
        critical: "#C70A24",
      };
      b = {
        type: "INCLUDED",
        items: list(v.items, 10)
          .map((i) => str(i, 150))
          .filter(Boolean),
        tone,
        color: cleanColor(v.color, toneColor[tone]),
        align,
        boldText: v.boldText === true,
        ...parseLook(v),
      };
      return b.items.length ? b : null;
    }
    case "FAQ":
      b = {
        type: "FAQ",
        heading: str(v.heading, 120),
        items: list(v.items, 12)
          .filter(isObj)
          .map((r) => ({ q: str(r.q, 150), a: str(r.a, 600), icon: icon(r.icon), open: r.open === true }))
          .filter((r) => r.q && r.a),
        layout: oneOf(FAQ_LAYOUTS, v.layout, "SEPARATE"),
        corners: oneOf(CORNERS, v.corners, "MEDIUM"),
        ...parseLook(v),
        style: oneOf(LOOK_STYLES, v.style, "OUTLINED"),
      };
      return b.items.length ? b : null;
    case "BANNER":
      b = {
        type: "BANNER",
        tone: oneOf(BANNER_TONES, v.tone, "info"),
        heading: str(v.heading, 120),
        text: str(v.text, 500),
        collapsible: v.collapsible === true,
        dismissible: v.dismissible === true,
        ...parseLook(v),
      };
      return b.heading || b.text ? b : null;
    case "TEXT": {
      const rows = list(v.rows, 10)
        .filter(isObj)
        .map((r) => ({
          style: oneOf(TEXT_STYLES, r.style, "body"),
          tone: oneOf(TONES, r.tone, "auto"),
          align: oneOf(ALIGNS, r.align, "start"),
          icon: icon(r.icon),
          iconoir: cleanIconoir(r.iconoir),
          image: cleanImage(r.image),
          color: cleanColor(r.color, "#303030"),
          text: str(r.text, 600),
        }))
        .filter((r) => r.text);
      const side = (x: unknown) => oneOf(PADDINGS, x, "DEFAULT");
      b = {
        type: "TEXT",
        rows,
        // Older blocks aligned each row: their first row's alignment.
        align: v.align === undefined ? (rows[0]?.align ?? "start") : align,
        padding: side(v.padding),
        sides: isObj(v.sides) ? { top: side(v.sides.top), right: side(v.sides.right), bottom: side(v.sides.bottom), left: side(v.sides.left) } : null,
        rowGap: Math.max(0, Math.min(24, Math.round(Number(v.rowGap ?? 8)) || 0)),
        ...parseLook(v),
      };
      return b.rows.length ? b : null;
    }
    case "CHECKBOX": {
      const label = str(v.label, 300);
      b = {
        type: "CHECKBOX",
        heading: str(v.heading, 120),
        text: str(v.text, 300),
        label,
        required: v.required === true,
        key: cleanKey(v.key) || cleanKey(label),
        align,
        ...parseLook(v),
      };
      return label && b.key ? b : null;
    }
    case "TEXT_BOX": {
      const label = str(v.label, 120);
      b = {
        type: "TEXT_BOX",
        heading: str(v.heading, 120),
        text: str(v.text, 300),
        label,
        multiline: v.multiline === true,
        maxLength: Math.max(1, Math.min(500, Math.round(Number(v.maxLength) || 200))),
        key: cleanKey(v.key) || cleanKey(label),
        ...parseLook(v),
      };
      return label && b.key ? b : null;
    }
    case "SURVEY": {
      const question = str(v.question, 200);
      const options = [
        ...new Set(
          list(v.options, 12)
            .map((o) => str(o, 80).replace(/,/g, " "))
            .filter(Boolean),
        ),
      ].slice(0, 8);
      b = {
        type: "SURVEY",
        question,
        options,
        multiple: v.multiple === true,
        key: cleanKey(v.key) || cleanKey(question),
        ...parseLook(v),
      };
      return question && options.length >= 2 && b.key ? b : null;
    }
    case "REWARDS": {
      const basis = oneOf(REWARD_BASES, v.basis, "SUBTOTAL");
      const money = basis === "SUBTOTAL";
      const tiers = list(v.tiers, 3)
        .filter(isObj)
        .map((t) => {
          const n = Number(t.amount) || 0;
          return {
            amount: Math.max(0, Math.min(1_000_000, money ? Math.round(n * 100) / 100 : Math.round(n))),
            name: str(t.name, 20),
            icon: icon(t.icon),
          };
        })
        .filter((t) => t.amount > 0 && t.name)
        .sort((a, b2) => a.amount - b2.amount);
      const currency = String(v.currency ?? "").toUpperCase();
      // Saved before the $ words: {remaining} / {reward}.
      const tokens = (t: string) => t.replace(/\{remaining\}/g, () => "$remaining").replace(/\{reward\}/g, () => "$reward");
      b = {
        type: "REWARDS",
        basis,
        tag: basis === "TAGGED" ? str(v.tag, 100) : "",
        products: list(v.products, 50)
          .filter(isObj)
          .filter((p) => /^gid:\/\/shopify\/Product\/\d+$/.test(String(p.id)))
          .map((p) => ({ id: String(p.id), title: str(p.title, 200) })),
        currency: /^[A-Z]{3}$/.test(currency) ? currency : "",
        heading: tokens(str(v.heading, 120)),
        subtext: str(v.subtext, 120),
        doneMode: v.doneMode === "HIDE" ? "HIDE" : "MESSAGE",
        doneText: str(v.doneText, 120),
        tiers,
        barStyle: v.barStyle === "ONE" ? "ONE" : "STEPS",
        align,
        ...parseLook(v),
      };
      return tiers.length && (basis !== "TAGGED" || b.tag) ? b : null;
    }
    case "CAMPAIGN_IMAGE":
    case "IMAGE": {
      const image = cleanImage(v.image);
      if (!image) return null;
      const common = { image, alt: str(v.alt, 200), decorative: v.decorative === true, link: cleanLink(v.link) };
      const look = parseLook(v);
      const sizing = {
        width: oneOf(WIDTHS, v.width, "FULL"),
        corners: oneOf(CORNERS, v.corners, "SMALL"),
        ...look,
        // Image blocks have no Filled style.
        style: look.style === "FILLED" ? ("PLAIN" as const) : look.style,
      };
      return v.type === "IMAGE"
        ? { type: "IMAGE", ...common, align: oneOf(ALIGNS, v.align, "center"), ...sizing }
        : { type: "CAMPAIGN_IMAGE", ...common, ...sizing };
    }
  }
  return null;
}

/**
 * The strategy's blocks. Blocks saved before the block types (`{heading, text,
 * image}`) become a Campaign image (their picture) and a Text block.
 */
export function parseContent(json: string | null | undefined): ContentBlock[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json || "[]");
  } catch {
    raw = [];
  }
  const out: ContentBlock[] = [];
  for (const v of Array.isArray(raw) ? raw : []) {
    if (!isObj(v)) continue;
    if (v.type === undefined) {
      const image = cleanImage(v.image);
      const heading = str(v.heading, 120);
      const text = str(v.text, 500);
      const pic = image ? parseBlock({ type: "CAMPAIGN_IMAGE", image, alt: heading }) : null;
      if (pic) out.push(pic);
      const rows: TextRow[] = [];
      if (heading) rows.push(textRow("heading", "auto", "", "", heading));
      if (text) rows.push(textRow("body", "auto", "", "", text));
      const t = rows.length ? parseBlock({ type: "TEXT", rows }) : null;
      if (t) out.push(t);
      continue;
    }
    const b = parseBlock(v);
    if (b) out.push(b);
  }
  return out.slice(0, MAX_CONTENT_BLOCKS);
}

/**
 * What still stops the block from being added (the editor shows it), or null.
 * `others` = the strategy's other blocks (answer names must differ).
 */
export function blockProblem(b: ContentBlock, others: ContentBlock[] = []): string | null {
  const parsed = parseBlock(b);
  if (isInputBlock(b)) {
    const key = cleanKey(b.key) || cleanKey(b.type === "SURVEY" ? b.question : b.label);
    if (key && others.some((o) => isInputBlock(o) && o.key.toLowerCase() === key.toLowerCase()))
      return `Another block already saves its answer as “${key}”. Use a different name.`;
  }
  if (parsed) return null;
  switch (b.type) {
    case "TRUST_BADGES":
    case "SUBSCRIPTION":
      return "Add at least one row with a text.";
    case "REASSURANCE":
      return "Add a heading or a row.";
    case "REVIEW":
      return "Add at least one review.";
    case "PAYMENT_ICONS":
      return "Pick at least one payment method.";
    case "INCLUDED":
      return "Add at least one line.";
    case "FAQ":
      return "Add at least one question with its answer.";
    case "BANNER":
      return "Add a heading or a message.";
    case "TEXT":
      return "Add some text.";
    case "CHECKBOX":
      return "Add the checkbox text.";
    case "TEXT_BOX":
      return "Add a label for the text box.";
    case "SURVEY":
      return "Add the question and at least two answers.";
    case "REWARDS":
      return b.basis === "TAGGED" && !b.tag.trim()
        ? "Enter the product tag to count."
        : "Add at least one reward with an amount and a name.";
    case "CAMPAIGN_IMAGE":
    case "IMAGE":
      return "Add an image link that starts with https://.";
  }
}
