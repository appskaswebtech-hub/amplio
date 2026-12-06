import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { redirect, useFetcher } from "react-router";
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
    points: ["Detects your store's free-shipping threshold", "Adds a recommended item in one click", "Fully configurable modules & rules"],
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
    points: ["Automated multi-step upsell flow", "Strategic discount progression", "Best-seller recommendations"],
    badge: "Recommended",
    badgeTone: "success",
    preview: "aov-flow",
    preset: {
      placements: ["POST_PURCHASE"],
      headline: "Wait! Add this to your order",
      description: "Add it now with one click - no need to enter your payment details again.",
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

const STYLE = `
.tp-scratch { border:1px dashed #c9c9c9; border-radius:10px; padding:22px 24px; display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; }
.tp-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); gap:16px; }
.tp-card { border:1px solid #e3e3e3; border-radius:10px; overflow:hidden; display:flex; flex-direction:column; background:#fff; }
.tp-preview { position:relative; height:180px; background:#f3f3f3; border-bottom:1px solid #e3e3e3; overflow:hidden; display:flex; align-items:center; justify-content:center; color:#303030; font-size:13px; }
.tp-badge { position:absolute; top:8px; right:8px; z-index:1; }
.tp-body { padding:16px; display:flex; flex-direction:column; gap:12px; flex:1; }
.tp-points { list-style:none; margin:0; padding:0; display:grid; gap:6px; }
.tp-points li { display:grid; grid-template-columns:20px 1fr; gap:6px; align-items:start; }
.tp-cta { margin-top:auto; }
.tp-cta button { width:100%; height:38px; border:0; border-radius:8px; background:#1a1a1a; color:#fff; font:600 14px/1 inherit; cursor:pointer; }
.tp-cta button:hover { background:#303030; }
.tp-cta button:focus-visible { outline:2px solid #005bd3; outline-offset:2px; }
.tp-cta button[disabled] { opacity:.6; cursor:default; }
/* mini mock-ups */
.tp-mock { position:absolute; inset:0; padding:14px 12px 0; font-size:9px; color:#303030; }
.tp-panel { background:#fff; border:1px solid #d4d4d4; border-radius:6px; padding:8px; }
.tp-row { display:flex; align-items:center; gap:6px; }
.tp-thumb { width:22px; height:18px; border-radius:3px; background:linear-gradient(135deg,#d9a520,#a8730f); flex:none; }
.tp-btn { background:#111; color:#fff; border-radius:4px; text-align:center; padding:5px; font-weight:600; }
.tp-add { margin-left:auto; background:#111; color:#fff; border-radius:3px; padding:4px 6px; font-weight:600; }
.tp-muted { color:#8a8a8a; }
.tp-flow { display:flex; align-items:center; justify-content:center; gap:8px; height:100%; }
.tp-screen { background:#fff; border:1px solid #d4d4d4; border-radius:4px; width:58px; height:72px; padding:5px; display:grid; gap:3px; align-content:start; }
.tp-screen.big { width:96px; height:104px; }
.tp-bar { height:5px; border-radius:2px; background:#e3e3e3; }
.tp-bar.blue { background:#2c6ecb; }
.tp-arrow { color:#8a8a8a; font-size:14px; }
`;

export default function Templates() {
  const fetcher = useFetcher();
  const busy = fetcher.state !== "idle" ? String(fetcher.formData?.get("template") ?? "") : null;
  const create = (template: string) => fetcher.submit({ template }, { method: "post" });

  return (
    <s-page heading="Templates">
      <style>{STYLE}</style>
      <s-link slot="breadcrumb-actions" href="/app/strategies">
        Strategies
      </s-link>

      <s-section>
        <s-stack gap="small-300">
          <s-heading>Select a template</s-heading>
          <s-text color="subdued">Choose a proven strategy to boost your revenue.</s-text>
        </s-stack>
      </s-section>

      <s-section>
        <div className="tp-scratch">
          <s-stack gap="small-300">
            <s-heading>Start from scratch</s-heading>
            <s-text color="subdued">Build a completely custom strategy tailored to your unique business needs.</s-text>
          </s-stack>
          <s-button variant="primary" onClick={() => create("")} {...(busy === "" ? { loading: true } : {})}>
            Create custom
          </s-button>
        </div>
      </s-section>

      <s-section heading="Popular templates">
        <s-stack gap="base">
          <s-text color="subdued">Pre-built strategies designed by conversion experts.</s-text>
          <div className="tp-grid">
            {TEMPLATES.map((t) => (
              <div className="tp-card" key={t.key}>
                <div className="tp-preview">
                  <span className="tp-badge">
                    <s-badge tone={t.badgeTone}>{t.badge}</s-badge>
                  </span>
                  <Preview kind={t.preview} />
                </div>
                <div className="tp-body">
                  <s-stack gap="small-300">
                    <s-heading>{t.title}</s-heading>
                    <s-text color="subdued">{t.text}</s-text>
                  </s-stack>
                  <ul className="tp-points">
                    {t.points.map((pt) => (
                      <li key={pt}>
                        <s-icon type="check" tone="success" />
                        <s-text>{pt}</s-text>
                      </li>
                    ))}
                  </ul>
                  <div className="tp-cta">
                    <button type="button" disabled={busy !== null} onClick={() => create(t.key)}>
                      {busy === t.key ? "Creating…" : "→ Create strategy"}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </s-stack>
      </s-section>
    </s-page>
  );
}

/** Small illustrations of where each template shows up. */
function Preview({ kind }: { kind: Template["preview"] }) {
  if (kind === "free-shipping") {
    return (
      <div className="tp-mock" aria-hidden="true">
        <div className="tp-panel" style={{ marginBottom: 8 }}>
          <div className="tp-row">
            <strong>● Standard</strong>
          </div>
          <div className="tp-muted">Ships next business day</div>
        </div>
        <div className="tp-panel" style={{ display: "grid", gap: 6 }}>
          <div>Add another item to qualify for free shipping.</div>
          <div className="tp-row">
            <span className="tp-thumb" />
            <span>
              Sample product
              <br />
              <span className="tp-muted">24,95</span>
            </span>
          </div>
          <div className="tp-btn">Yes, I want free shipping</div>
        </div>
      </div>
    );
  }
  if (kind === "checkout-offers") {
    return (
      <div className="tp-mock" aria-hidden="true">
        <div className="tp-row" style={{ marginBottom: 10 }}>
          <span className="tp-thumb" />
          <span>Sample product</span>
        </div>
        <div className="tp-panel" style={{ display: "grid", gap: 6 }}>
          <strong>Don&apos;t miss out on our most loved</strong>
          {["Sample product", "Another product"].map((n) => (
            <div className="tp-panel tp-row" key={n}>
              <span className="tp-thumb" />
              <span>
                {n}
                <br />
                <span className="tp-muted">9,95</span>
              </span>
              <span className="tp-add">Add</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (kind === "aov-flow") {
    return (
      <div className="tp-flow" aria-hidden="true">
        <div className="tp-screen">
          <div className="tp-bar" />
          <div className="tp-bar" />
          <div className="tp-bar" />
          <div className="tp-bar blue" />
        </div>
        <span className="tp-arrow">→</span>
        <div className="tp-screen big">
          <div className="tp-bar" style={{ width: "70%" }} />
          <div style={{ height: 44, borderRadius: 3, background: "#cfd8e3" }} />
          <div className="tp-bar" />
          <div className="tp-bar blue" />
        </div>
        <span className="tp-arrow">→</span>
        <div className="tp-screen">
          <div className="tp-bar" style={{ width: "60%" }} />
          <div className="tp-bar" />
          <div className="tp-bar blue" />
        </div>
      </div>
    );
  }
  return <span>Preview</span>;
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
