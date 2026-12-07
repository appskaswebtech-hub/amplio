import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { Link, redirect, useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import type { Placement } from "../lib/strategies";

/**
 * Strategies → Create strategy → Templates.
 * "Create custom" starts an empty draft; each template starts a draft with
 * its placements, texts and options already filled in.
 */

type Template = {
  key: string;
  title: string;
  text: string;
  points: string[];
  badge: string;
  badgeTone: "success" | "info";
  preview: "free-shipping" | "checkout-offers" | "aov-flow" | null;
  preset: {
    placements: Placement[];
    headline: string;
    description?: string;
    buttonText: string;
    discountValue: number;
    productSelection?: "FIRST" | "GRID";
    freeShippingPick?: "SELECTED" | "ANY";
    offerBehavior?: "RESHOW" | "FALLBACK" | "NONE";
  };
};

const TEMPLATES: Template[] = [
  {
    key: "free-shipping",
    title: "One-click Free Shipping",
    text: "Help shoppers qualify for free shipping by recommending a product they can add in one click at checkout.",
    points: [
      "Detects your store's free-shipping threshold",
      "Adds a recommended item in one click",
      "Fully configurable modules & rules",
    ],
    badge: "Recommended",
    badgeTone: "success",
    preview: "free-shipping",
    preset: {
      placements: ["CHECKOUT"],
      headline: "Add another item to qualify for free shipping",
      buttonText: "Yes, I want free shipping",
      discountValue: 0,
      freeShippingPick: "SELECTED",
    },
  },
  {
    key: "checkout-offers",
    title: "Checkout Offers",
    text: "Show a list of recommended products in the checkout order summary. Use rules and modules to control which products appear and when.",
    points: [
      "Renders in the order summary (after cart line list)",
      "Single product, best product, and recently viewed modules",
      "Optional locked strategy ID from app block settings",
    ],
    badge: "Order summary",
    badgeTone: "info",
    preview: "checkout-offers",
    preset: {
      placements: ["CHECKOUT"],
      headline: "Don't miss out on our most loved",
      buttonText: "Add",
      discountValue: 0,
      productSelection: "GRID",
    },
  },
  {
    key: "checkbox-upsell",
    title: "Checkbox Upsell",
    text: "A single tick-to-add offer inside checkout. Shoppers tick a checkbox to add the product and untick to remove it, with no page reload.",
    points: [
      "One hand-picked product with your own headline",
      "Tick adds it to the order, untick removes it again",
      "Place it anywhere with the Checkbox Upsell block in the checkout editor",
    ],
    badge: "Checkout",
    badgeTone: "info",
    preview: null,
    preset: {
      placements: ["CHECKOUT"],
      headline: "Add this to your order",
      buttonText: "Add",
      discountValue: 0,
    },
  },
  {
    key: "aov-booster",
    title: "One Click AOV Booster",
    text: "Upsell right after checkout with a tailored offer, as well as follow-up offers depending if the customer accepts or declines the first offer.",
    points: [
      "Automated multi-step upsell flow",
      "Strategic discount progression",
      "Best-seller recommendations",
    ],
    badge: "Recommended",
    badgeTone: "success",
    preview: "aov-flow",
    preset: {
      placements: ["POST_PURCHASE"],
      headline: "Wait! Add this to your order",
      description:
        "Add it now with one click - no need to enter your payment details again.",
      buttonText: "Pay now",
      discountValue: 10,
      offerBehavior: "FALLBACK",
    },
  },
  {
    key: "bundle-upgrade",
    title: "Bundle Upgrade",
    text: "Offer the next-tier bundle to customers who already bought the trigger product. Renders on the thank-you page and the customer-account order-status page.",
    points: [
      "Auto-detected from Shopify automatic discounts",
      "Renders on thank-you + order-status surfaces",
      "One-click upgrade - adjusts the existing order line",
    ],
    badge: "Post-purchase",
    badgeTone: "info",
    preview: null,
    preset: {
      placements: ["THANK_YOU", "ORDER_STATUS"],
      headline: "Upgrade to the bundle",
      buttonText: "Upgrade",
      discountValue: 0,
    },
  },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const template = TEMPLATES.find((t) => t.key === String(fd.get("template")));
  const p = template?.preset;

  const offer = await db.offer.create({
    data: {
      shop: session.shop,
      title: template?.title ?? "Untitled Strategy",
      productId: "",
      variantId: "",
      productTitle: "",
      status: "DRAFT",
      active: false,
      placements: JSON.stringify(p?.placements ?? []),
      ...(p
        ? {
            headline: p.headline,
            description: p.description ?? "",
            buttonText: p.buttonText,
            discountValue: p.discountValue,
            productSelection: p.productSelection ?? "FIRST",
            freeShippingPick: p.freeShippingPick ?? "ANY",
            offerBehavior: p.offerBehavior ?? "RESHOW",
          }
        : {}),
    },
  });
  return redirect(`/app/strategies/${offer.id}`);
};

function TemplateIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    layers: <path d="m16 3 13 7-13 7L3 10ZM3 16l13 7 13-7M3 22l13 7 13-7" />,
    custom: (
      <>
        <rect x="2" y="3" width="25" height="24" rx="3" />
        <path d="M2 10h25M6 7h.01M10 7h.01M14 7h.01" />
        <circle
          cx="25"
          cy="24"
          r="8"
          fill="#0751ff"
          stroke="white"
          strokeWidth="1"
        />
        <path d="M25 20v8M21 24h8" stroke="white" />
      </>
    ),
    arrow: <path d="M4 17h26M23 10l7 7-7 7" />,
    plus: <path d="M17 6v22M6 17h22" />,
    check: <path d="m6 17 7 7L28 7" />,
    cart: (
      <>
        <path d="M2 5h5l5 18h16l4-13H8M12 27h15" />
        <circle cx="14" cy="31" r="1" />
        <circle cx="26" cy="31" r="1" />
      </>
    ),
    star: (
      <path d="m17 2 4.5 9 10 1.5-7.3 7 1.8 10L17 25l-9 4.5 1.8-10-7.3-7 10-1.5Z" />
    ),
    bag: (
      <>
        <path d="M6 12h22l3 20H3ZM11 13V7a6 6 0 0 1 12 0v6" />
      </>
    ),
    truck: (
      <>
        <path d="M2 7h19v18H2ZM21 14h7l5 7v4H21M26 14v7h7" />
        <circle cx="9" cy="27" r="4" />
        <circle cx="27" cy="27" r="4" />
      </>
    ),
  };
  return (
    <svg
      className="tp-icon"
      viewBox="0 0 36 36"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

const STYLE = `
body:has(.tp-page) { margin:0; min-height:100vh; background:radial-gradient(ellipse at 90% 5%,#dbe5ff99,transparent 45%),linear-gradient(115deg,#fff,#f7faff 55%,#edf3ff); }
.tp-page { box-sizing:border-box; position:relative; isolation:isolate; width:100%; max-width:1200px; margin:0 auto; padding:14px 20px 44px; color:#080b3d; font:15px/1.4 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.tp-page *,.tp-page *::before,.tp-page *::after { box-sizing:border-box; }
.tp-page :is(a,button):focus-visible { outline:3px solid #0751ff; outline-offset:3px; }
.tp-page-wave { position:absolute; z-index:-1; top:0; right:0; width:70%; height:140px; pointer-events:none; mask-image:linear-gradient(to right,transparent,#000 30%); -webkit-mask-image:linear-gradient(to right,transparent,#000 30%); }
.tp-icon { display:block; flex:none; width:25px; height:25px; color:#0751ff; }
.tp-header { position:relative; display:flex; align-items:center; gap:20px; margin-bottom:27px; padding-right:70px; }
.tp-logo { display:grid; place-items:center; width:59px; height:59px; flex:none; border:1px solid #0099ff; border-radius:16px; background:linear-gradient(140deg,#08c4f9,#008bff 62%,#0059e1); box-shadow:0 4px 7px #2367d62a,inset 0 1px 1px #6ce4ff; }
.tp-logo .tp-icon { width:37px; height:37px; color:white; }
.tp-header h1 { margin:0; font-size:33px; font-weight:800; line-height:1.1; letter-spacing:-1.2px; }.tp-header h1 span { color:#0751ff; }
.tp-header p { margin:5px 0 0; font-size:16px; letter-spacing:-.3px; }
.tp-breadcrumb { position:absolute; right:0; top:4px; color:#32579a; font-size:13px; text-decoration:none; }.tp-breadcrumb:hover { text-decoration:underline; }
.tp-scratch { position:relative; isolation:isolate; overflow:hidden; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:20px; padding:21px 26px; border:1px solid #bbceff; border-radius:20px; background:linear-gradient(110deg,#f9fbff,#e1eaff); box-shadow:0 6px 8px #2367d62c,inset 0 0 0 3px #ffffffd9; }
.tp-scratch-wave { position:absolute; z-index:-1; top:0; right:0; bottom:0; width:60%; height:100%; pointer-events:none; mask-image:linear-gradient(to right,transparent,#000 45%); -webkit-mask-image:linear-gradient(to right,transparent,#000 45%); }
.tp-scratch-copy { display:flex; align-items:center; gap:25px; }.tp-scratch-copy>.tp-icon { width:65px; height:65px; }.tp-scratch h2 { margin:0; font-size:21px; font-weight:800; letter-spacing:-.6px; }.tp-scratch p { margin:3px 0 0; font-size:14px; }
.tp-button { display:inline-flex; align-items:center; justify-content:center; gap:10px; min-height:41px; padding:10px 21px; border:1px solid #0751ff; border-radius:14px; background:linear-gradient(#078bff,#0751ff 62%,#0035c7); color:white; box-shadow:0 4px 6px #2367d629,inset 0 1px 1px #64b8ff; font:750 14px/1.2 Inter,sans-serif; cursor:pointer; white-space:nowrap; }.tp-button .tp-icon { width:21px; height:21px; color:inherit; }.tp-button:hover { background:linear-gradient(#087bff,#0038cf); }.tp-button:disabled { opacity:.65; cursor:wait; }
.tp-popular { margin-top:25px; }.tp-popular-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; }.tp-popular h2 { margin:0; font-size:22px; font-weight:800; letter-spacing:-.6px; }.tp-eyebrow { color:#52648e; font-size:13px; }.tp-popular>p { margin:3px 0 22px; font-size:16px; }
.tp-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:22px 20px; }
.tp-card { min-width:0; overflow:hidden; display:flex; flex-direction:column; padding:5px; border:1px solid #c8d7ff; border-top-color:#e2eaff; border-radius:21px; background:linear-gradient(120deg,#ffffffd9,#f7faff); box-shadow:0 5px 7px #2367d621,inset 0 0 0 2px #fff; }
.tp-preview { position:relative; display:flex; align-items:center; justify-content:center; height:210px; flex:none; overflow:hidden; border-radius:16px; background:radial-gradient(ellipse at 50% 55%,#dfd9ff,#f3f0ff); }
.tp-card[data-template="checkout-offers"] .tp-preview { background:radial-gradient(ellipse at 50% 55%,#fae4e4,#fff6f1); }.tp-card[data-template="checkbox-upsell"] .tp-preview { background:radial-gradient(ellipse at 50% 60%,#bceced,#e9fbfa); }.tp-card[data-template="bundle-upgrade"] .tp-preview { background:linear-gradient(135deg,#edf6ff,#d5e4ff); }
.tp-card:nth-child(n+4) .tp-preview { height:165px; }
.tp-badge { position:absolute; top:6px; right:6px; z-index:2; display:flex; align-items:center; gap:7px; padding:7px 13px; border:1px solid #cef1bf; border-radius:20px; background:linear-gradient(#f8fff4,#ebffdf); box-shadow:0 2px 3px #548b2c33; color:#059e2c; font-size:13px; font-weight:700; }.tp-badge .tp-icon { width:18px; height:18px; color:inherit; }
.tp-badge[data-tone="info"] { color:#0751ff; border-color:#b5d9ff; background:linear-gradient(#edfaff,#d1f1ff); box-shadow:0 2px 3px #2c6db333; }.tp-card[data-template="checkout-offers"] .tp-badge { color:#e66d00; border-color:#ffd5a4; background:linear-gradient(#fff9ef,#fff0d4); }
.tp-body { display:flex; flex-direction:column; gap:12px; flex:1; padding:13px 13px 10px; }.tp-body h3 { margin:0; font-size:18px; font-weight:800; line-height:1.2; letter-spacing:-.7px; }.tp-description { margin:5px 0 0; font-size:15px; line-height:1.3; letter-spacing:-.2px; }
.tp-points { display:grid; gap:9px; list-style:none; margin:0 0 3px; padding:0; }.tp-points li { display:grid; grid-template-columns:23px minmax(0,1fr); align-items:start; gap:9px; font-size:14px; line-height:1.3; color:#101327; }.tp-points .tp-icon { width:22px; height:22px; }
.tp-cta { margin-top:auto; padding-top:4px; }.tp-cta .tp-button { width:100%; }
/* Decorative checkout previews are illustrations, not interactive controls. */
.tp-preview-window { position:relative; width:82%; padding:12px 15px; margin-top:20px; border:1px solid #fff; border-radius:16px; background:linear-gradient(120deg,#fff,#f9faff); box-shadow:0 10px 17px #6a62d52a; }
.tp-preview-header { display:flex; align-items:center; gap:10px; padding-bottom:9px; border-bottom:1px solid #e2e6fb; font-size:13px; font-weight:750; }.tp-preview-header .tp-icon { width:23px; height:23px; color:#3825d5; }
.tp-line { display:block; width:100%; height:8px; border-radius:8px; background:#aebbed; }.tp-line.short { width:60%; height:6px; background:#c7d2f2; }.tp-line.tiny { height:5px; width:78%; background:#b4c3ee; }
.tp-preview-product { display:flex; align-items:center; gap:15px; margin-top:11px; }.tp-product-tile { width:76px; height:70px; flex:none; display:grid; place-items:center; border-radius:12px; background:linear-gradient(135deg,#e3e7ff,#d3dcff); }.tp-product-tile svg { width:62px; height:60px; filter:drop-shadow(0 3px 3px #2555a32a); }.tp-product-lines { flex:1; min-width:0; display:grid; gap:9px; }.tp-preview-check { display:flex; align-items:center; gap:6px; }.tp-preview-check .tp-icon { width:14px; height:14px; }
.tp-offer-row { display:flex; align-items:center; gap:10px; padding-top:9px; }.tp-offer-row .tp-product-tile { width:51px; height:36px; border-radius:8px; }.tp-offer-row .tp-product-tile svg { width:44px; height:32px; }.tp-offer-row .tp-product-lines { gap:6px; }.tp-fake-add { margin-left:auto; padding:4px 11px; border-radius:7px; background:linear-gradient(#076aff,#0034cd); color:white; font-size:11px; font-weight:700; }
.tp-product-success { width:26px; height:26px; flex:none; border-radius:50%; display:grid; place-items:center; background:linear-gradient(#43df98,#04b66c); }.tp-product-success .tp-icon { width:20px; height:20px; color:white; }
.tp-delivery { display:flex; align-items:center; justify-content:space-between; position:relative; border-top:1px solid #e4e9fb; margin-top:14px; padding:10px 14px 0; }.tp-delivery::before { content:""; position:absolute; height:2px; background:#c0d5ff; left:27px; right:27px; top:24px; }.tp-delivery>span { position:relative; display:grid; place-items:center; width:29px; height:29px; border-radius:50%; background:linear-gradient(#9ad6ff,#71aaff); }.tp-delivery>span:nth-child(n+2) { background:linear-gradient(#e1ebff,#afc8ff); }.tp-delivery .tp-icon { width:18px; height:18px; color:#0751ff; }.tp-delivery>span:first-child .tp-icon { color:white; }
.tp-flow { width:92%; display:flex; align-items:center; justify-content:center; gap:9px; margin-top:14px; }.tp-screen { width:66px; height:83px; flex:none; padding:6px; border:1px solid #b1b7ff; border-radius:6px; background:white; box-shadow:0 4px 6px #5a61ce24; }.tp-screen.big { width:98px; height:116px; }.tp-screen-top { display:flex; gap:3px; padding-bottom:5px; border-bottom:1px solid #dce2ff; }.tp-screen-top i { width:3px; height:3px; border-radius:50%; background:#a0b9f2; }.tp-bar { height:5px; margin-top:4px; border-radius:3px; background:#c2cdf9; }.tp-bar.blue { background:#0751ff; }.tp-screen-product { margin-top:5px; height:47px; border-radius:4px; background:linear-gradient(135deg,#b0baff,#99b9f7); }.tp-flow-arrow .tp-icon { width:17px; height:17px; color:#8c9bff; }
.tp-bundle-art { width:195px; height:135px; margin-top:18px; overflow:visible; filter:drop-shadow(0 7px 5px #4d83d42a); }
@media(max-width:1000px) { .tp-page { padding:15px 18px 32px; }.tp-grid { gap:18px 16px; }.tp-body { padding:13px 10px 10px; }.tp-body h3 { font-size:16px; }.tp-description { font-size:14px; }.tp-points li { font-size:13px; gap:7px; }.tp-preview { height:190px; }.tp-preview-window { width:86%; padding:12px; }.tp-scratch { padding:19px 22px; }.tp-scratch-copy { gap:18px; }.tp-scratch-copy>.tp-icon { width:57px; }.tp-scratch h2 { font-size:19px; }.tp-scratch p { max-width:470px; }.tp-screen { width:56px; }.tp-screen.big { width:85px; } }
@media(max-width:800px) { .tp-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }.tp-preview { height:200px; }.tp-card:nth-child(n+4) .tp-preview { height:200px; }.tp-body h3 { font-size:18px; }.tp-description { font-size:15px; }.tp-points li { font-size:14px; }.tp-header h1 { font-size:29px; }.tp-scratch { gap:16px; }.tp-scratch-copy { flex:1 1 100%; }.tp-scratch>.tp-button { margin-left:75px; }.tp-page-wave { width:76%; opacity:.7; } }
@media(max-width:520px) { .tp-page { padding:14px 12px 28px; }.tp-header { gap:13px; padding-right:0; margin-bottom:22px; }.tp-header h1 { font-size:27px; }.tp-header p { font-size:14px; }.tp-logo { width:51px; height:51px; border-radius:14px; }.tp-logo .tp-icon { width:32px; }.tp-breadcrumb { top:-10px; font-size:11px; }.tp-grid { grid-template-columns:minmax(0,1fr); gap:19px; }.tp-preview,.tp-card:nth-child(n+4) .tp-preview { height:205px; }.tp-body { padding:15px 13px 12px; }.tp-preview-window { width:78%; max-width:290px; }.tp-scratch { padding:18px; }.tp-scratch-copy { align-items:flex-start; gap:14px; }.tp-scratch h2 { font-size:18px; }.tp-scratch p { font-size:13px; }.tp-scratch-copy>.tp-icon { width:44px; height:48px; }.tp-scratch>.tp-button { width:100%; margin-left:0; }.tp-popular-heading { align-items:flex-start; }.tp-popular h2 { font-size:20px; }.tp-eyebrow { font-size:11px; padding-top:5px; }.tp-popular>p { font-size:14px; margin-bottom:17px; }.tp-screen { width:65px; }.tp-screen.big { width:105px; } }
`;

export default function Templates() {
  const fetcher = useFetcher();
  const busy =
    fetcher.state !== "idle"
      ? String(fetcher.formData?.get("template") ?? "")
      : null;
  const create = (template: string) =>
    fetcher.submit({ template }, { method: "post" });

  return (
    <main className="tp-page">
      <style>{STYLE}</style>
      <svg
        className="tp-page-wave"
        viewBox="0 0 900 140"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M-40-20H940V20C784 0 754 114 570 90S407-18 280 25 112 139-40 92Z"
          fill="#c4d5ff"
          opacity=".55"
        />
        <path
          d="M-40-20H940V45C746 38 743 144 570 123S407 6 280 47 112 155-40 113Z"
          fill="#b8b5ff"
          opacity=".28"
        />
      </svg>
      <header className="tp-header">
        <div className="tp-logo">
          <TemplateIcon name="layers" />
        </div>
        <div>
          <h1>
            Temp<span>lates</span>
          </h1>
          <p>Choose a proven strategy to boost your revenue.</p>
        </div>
        <Link className="tp-breadcrumb" to="/app/strategies">
          Strategies
        </Link>
      </header>
      <section className="tp-scratch" aria-labelledby="tp-scratch-heading">
        <svg
          className="tp-scratch-wave"
          viewBox="0 0 600 110"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M0 110C160 97 185 111 262 42S458 6 600 0V110Z"
            fill="#b4d3ff"
            opacity=".6"
          />
          <path
            d="M90 110C292 104 264 45 398 72S511 86 600 42V110Z"
            fill="#9bc3ff"
            opacity=".4"
          />
        </svg>
        <div className="tp-scratch-copy">
          <TemplateIcon name="custom" />
          <div>
            <h2 id="tp-scratch-heading">Start from scratch</h2>
            <p>
              Build a completely custom strategy tailored to your unique
              business needs.
            </p>
          </div>
        </div>
        <button
          type="button"
          className="tp-button"
          onClick={() => create("")}
          disabled={busy === ""}
          aria-busy={busy === ""}
        >
          <TemplateIcon name="plus" />
          Create custom
        </button>
      </section>
      <section className="tp-popular" aria-labelledby="tp-popular-heading">
        <div className="tp-popular-heading">
          <h2 id="tp-popular-heading">Popular templates</h2>
          <span className="tp-eyebrow">Select a template</span>
        </div>
        <p>Pre-built strategies designed by conversion experts.</p>
        <div className="tp-grid">
          {TEMPLATES.map((t) => (
            <article className="tp-card" data-template={t.key} key={t.key}>
              <div className="tp-preview">
                <span className="tp-badge" data-tone={t.badgeTone}>
                  <TemplateIcon
                    name={
                      t.badgeTone === "success"
                        ? "star"
                        : t.key === "bundle-upgrade"
                          ? "bag"
                          : "cart"
                    }
                  />
                  {t.badge}
                </span>
                <Preview kind={t.preview} templateKey={t.key} />
              </div>
              <div className="tp-body">
                <div>
                  <h3>{t.title}</h3>
                  <p className="tp-description">{t.text}</p>
                </div>
                <ul className="tp-points">
                  {t.points.map((point) => (
                    <li key={point}>
                      <TemplateIcon name="check" />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
                <div className="tp-cta">
                  <button
                    type="button"
                    className="tp-button"
                    disabled={busy !== null}
                    onClick={() => create(t.key)}
                    aria-busy={busy === t.key}
                  >
                    {busy === t.key ? (
                      "Creating…"
                    ) : (
                      <>
                        <TemplateIcon name="arrow" />
                        Create strategy
                      </>
                    )}
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}

/** Decorative product shapes inside the template previews. */
function ProductArt({
  kind,
}: {
  kind: "headphones" | "cap" | "glasses" | "shoe";
}) {
  return (
    <svg viewBox="0 0 80 70" fill="none" aria-hidden="true">
      <defs>
        <linearGradient
          id={`tp-product-${kind}`}
          x1="10"
          y1="8"
          x2="63"
          y2="65"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#18b6ff" />
          <stop offset=".55" stopColor="#0878f6" />
          <stop offset="1" stopColor="#0036b4" />
        </linearGradient>
      </defs>
      {kind === "headphones" ? (
        <>
          <path
            d="M17 45V33C17 2 63 2 63 33v12"
            stroke="#054292"
            strokeWidth="8"
          />
          <path
            d="M17 36v-5C17 6 63 6 63 31v5"
            stroke="#2aaaff"
            strokeWidth="5"
          />
          <path
            d="M18 34 12 37c-8 5-5 23 2 25l8-1ZM62 34l6 3c8 5 5 23-2 25l-8-1Z"
            fill={`url(#tp-product-${kind})`}
            stroke="#0560cf"
            strokeWidth="2"
          />
          <ellipse
            cx="25"
            cy="49"
            rx="10"
            ry="17"
            fill="#0375e7"
            stroke="#38aaff"
            strokeWidth="3"
          />
          <ellipse cx="26" cy="49" rx="5" ry="11" fill="#033e8e" />
          <ellipse
            cx="55"
            cy="49"
            rx="10"
            ry="17"
            fill="#067be6"
            stroke="#38aaff"
            strokeWidth="3"
          />
          <ellipse cx="54" cy="49" rx="5" ry="11" fill="#033e8e" />
        </>
      ) : null}
      {kind === "cap" ? (
        <>
          <path d="M14 43C13 11 60 5 63 41l-26 9Z" fill="#123d7d" />
          <path d="M34 17c11 1 13 16 10 29" stroke="#2d5fa4" strokeWidth="2" />
          <path
            d="M14 40C2 46 3 52 18 53l32-6 19 6c9 0 6-10-7-12l-23 4Z"
            fill="#08275a"
          />
          <path d="m17 39 22 6" stroke="#5983b6" strokeWidth="2" />
        </>
      ) : null}
      {kind === "glasses" ? (
        <>
          <path
            d="m5 25 10 3m50 0 10-3M32 34c5-6 11-6 16 0"
            stroke="#082c3a"
            strokeWidth="4"
          />
          <path
            d="m11 29 22 3-2 16c-2 13-23 10-23-3ZM69 29l-22 3 2 16c2 13 23 10 23-3Z"
            fill="#123e4a"
            stroke="#062630"
            strokeWidth="2"
          />
          <path d="m14 34 13 2M53 36l12-2" stroke="#557e88" strokeWidth="2" />
        </>
      ) : null}
      {kind === "shoe" ? (
        <>
          <path
            d="m8 42 18-9 12-16 12 4 6 15 15 6 3 12-22 6-42-6Z"
            fill={`url(#tp-product-${kind})`}
            stroke="#0878d9"
            strokeWidth="2"
          />
          <path
            d="m9 51 43 5 22-5-1 8-22 6-41-6Z"
            fill="#e2f4ff"
            stroke="#79b1e3"
          />
          <path
            d="m31 30 14 8M35 25l14 8M25 35l12 7"
            stroke="#c6edff"
            strokeWidth="2"
          />
          <path d="m44 44 13-8-8 12-18 2" stroke="white" strokeWidth="2.5" />
        </>
      ) : null}
    </svg>
  );
}

function Preview({
  kind,
  templateKey,
}: {
  kind: Template["preview"];
  templateKey: string;
}) {
  if (kind === "aov-flow")
    return (
      <div className="tp-flow" aria-hidden="true">
        {[false, true, false].map((big, i) => (
          <div key={i} style={{ display: "contents" }}>
            {i ? (
              <span className="tp-flow-arrow">
                <TemplateIcon name="arrow" />
              </span>
            ) : null}
            <div className={`tp-screen${big ? " big" : ""}`}>
              <div className="tp-screen-top">
                <i />
                <i />
                <i />
              </div>
              {big ? (
                <>
                  <div className="tp-bar" />
                  <div className="tp-screen-product" />
                </>
              ) : (
                <div className="tp-bar" />
              )}
              <div className="tp-bar" />
              <div className="tp-bar blue" />
            </div>
          </div>
        ))}
      </div>
    );
  if (templateKey === "bundle-upgrade")
    return (
      <svg
        className="tp-bundle-art"
        viewBox="0 0 210 145"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient
            id="tp-bundle-bag"
            x1="61"
            y1="52"
            x2="139"
            y2="134"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#a8d6ff" />
            <stop offset="1" stopColor="#7a99ff" />
          </linearGradient>
          <linearGradient
            id="tp-bundle-check"
            x1="119"
            y1="93"
            x2="154"
            y2="135"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#00c4fa" />
            <stop offset="1" stopColor="#0645f1" />
          </linearGradient>
        </defs>
        <path
          d="M66 57h69l9 78H58Z"
          fill="url(#tp-bundle-bag)"
          stroke="#729cff"
          strokeWidth="3"
        />
        <path
          d="M82 66V45c0-34 38-34 38 0v21"
          stroke="#0751ff"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <circle
          cx="139"
          cy="115"
          r="27"
          fill="url(#tp-bundle-check)"
          stroke="#d9f2ff"
          strokeWidth="3"
        />
        <path
          d="m124 115 10 10 20-23"
          stroke="white"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="m32 92-11-12M35 110l-21-5M172 65l11-17M182 83l21-6M182 103l11 2"
          stroke="#4b96ff"
          strokeWidth="4"
          strokeLinecap="round"
        />
      </svg>
    );
  if (kind === "checkout-offers")
    return (
      <div className="tp-preview-window" aria-hidden="true">
        <div className="tp-preview-header">
          <TemplateIcon name="cart" />
          <span>Order Summary</span>
        </div>
        {(["cap", "glasses"] as const).map((product) => (
          <div className="tp-offer-row" key={product}>
            <span className="tp-product-tile">
              <ProductArt kind={product} />
            </span>
            <span className="tp-product-lines">
              <span className="tp-line" />
              <span className="tp-line short" />
            </span>
            <span className="tp-fake-add">Add</span>
          </div>
        ))}
      </div>
    );
  if (templateKey === "checkbox-upsell")
    return (
      <div className="tp-preview-window" aria-hidden="true">
        <div className="tp-preview-header">
          <TemplateIcon name="cart" />
          <span>Checkout</span>
        </div>
        <div className="tp-preview-product">
          <span className="tp-product-tile" style={{ width: 62, height: 45 }}>
            <ProductArt kind="shoe" />
          </span>
          <span className="tp-product-lines">
            <span className="tp-line" />
            <span className="tp-line short" />
          </span>
          <span className="tp-product-success">
            <TemplateIcon name="check" />
          </span>
        </div>
        <div className="tp-delivery">
          <span>
            <TemplateIcon name="cart" />
          </span>
          <span>
            <TemplateIcon name="truck" />
          </span>
          <span>
            <TemplateIcon name="check" />
          </span>
        </div>
      </div>
    );
  return (
    <div className="tp-preview-window" aria-hidden="true">
      <div className="tp-preview-header">
        <TemplateIcon name="cart" />
        <span className="tp-line" style={{ width: "45%" }} />
      </div>
      <div className="tp-preview-product">
        <span className="tp-product-tile">
          <ProductArt kind="headphones" />
        </span>
        <span className="tp-product-lines">
          <span className="tp-line" />
          <span className="tp-line short" />
          <span className="tp-preview-check">
            <TemplateIcon name="check" />
            <span className="tp-line tiny" />
          </span>
          <span className="tp-preview-check">
            <TemplateIcon name="check" />
            <span className="tp-line tiny" />
          </span>
        </span>
      </div>
    </div>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
