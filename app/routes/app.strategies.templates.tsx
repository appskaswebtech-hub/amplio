import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import type { Placement } from "../lib/strategies";
import { shopifyPaymentsOn } from "../lib/shopify-payments.server";
import { Card } from "../components/ui";
import { DIALOG_CSS } from "../components/app-dialog";
import {
  ONE_CLICK_CHOICE,
  PLACEMENT_CHOICES,
  PlacementCards,
  type PlacementChoiceKey,
} from "../components/placement-cards";

/**
 * Strategies → Create strategy → Templates.
 * "Create custom" asks where the strategy should show (One-click upsell only
 * with Shopify Payments on), then starts an empty draft with that placement; each template starts a draft with its
 * placements, texts and options already filled in.
 */


type Template = {
  key: string;
  title: string;
  text: string;
  points: string[];
  badge: string;
  badgeTone: "success" | "info";
  preview:
    "free-shipping" | "checkout-offers" | "checkbox" | "aov-flow" | "bundle";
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
      placements: ["FREE_SHIPPING"],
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
    preview: "checkbox",
    preset: {
      placements: ["CHECKBOX"],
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
    preview: "bundle",
    preset: {
      placements: ["THANK_YOU", "ORDER_STATUS"],
      headline: "Upgrade to the bundle",
      buttonText: "Upgrade",
      discountValue: 0,
    },
  },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  // The One-click upsell (post-purchase page) needs Shopify Payments.
  return { shopifyPayments: await shopifyPaymentsOn(admin) };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const fd = await request.formData();
  const template = TEMPLATES.find((t) => t.key === String(fd.get("template")));
  const p = template?.preset;
  // "Create custom": the placement picked in the "Where should this show?" modal.
  const start = [...PLACEMENT_CHOICES, ONE_CLICK_CHOICE].find(
    (o) => o.key === String(fd.get("start")),
  );
  // Greyed out without Shopify Payments; checked again here.
  if (start?.key === ONE_CLICK_CHOICE.key && !(await shopifyPaymentsOn(admin)))
    return { error: "One-click upsell needs Shopify Payments." };

  const offer = await db.offer.create({
    data: {
      shop: session.shop,
      title: template?.title ?? "Untitled Strategy",
      productId: "",
      variantId: "",
      productTitle: "",
      status: "DRAFT",
      active: false,
      placements: JSON.stringify(p?.placements ?? start?.placements ?? []),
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
  // The page opens the editor itself (after closing its popup).
  return { id: offer.id };
};

export default function Templates() {
  const { shopifyPayments } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();
  // Draft created: close the "Create strategy" popup, then open the editor.
  const createdId =
    fetcher.data && "id" in fetcher.data ? fetcher.data.id : null;
  useEffect(() => {
    if (!createdId) return;
    const dialog = document.getElementById("start-modal");
    if (dialog instanceof HTMLDialogElement) dialog.close();
    navigate(`/app/strategies/${createdId}`);
  }, [createdId, navigate]);
  // "Creating…" until the editor opens.
  const busy =
    fetcher.state !== "idle"
      ? String(fetcher.formData?.get("template") ?? "")
      : createdId
        ? "opening"
        : null;
  const create = (template: string) =>
    fetcher.submit({ template }, { method: "post" });
  // The "Create strategy" popup (the app's own <dialog>, like the reference).
  const openStart = () => {
    const d = document.getElementById("start-modal");
    if (d instanceof HTMLDialogElement && !d.open) d.showModal();
  };
  const closeStart = () => {
    const d = document.getElementById("start-modal");
    if (d instanceof HTMLDialogElement) d.close();
  };
  // "Create custom" → which placement the new draft starts with.
  const [start, setStart] = useState<
    PlacementChoiceKey | typeof ONE_CLICK_CHOICE.key | null
  >(null);
  // One-click upsell first (left), then the Thank you / Order status cards.
  const startChoices = [
    {
      ...ONE_CLICK_CHOICE,
      tag: shopifyPayments
        ? { label: "Available", tone: "success" as const }
        : { label: "Not available", tone: "neutral" as const },
      disabled: !shopifyPayments,
      note: "Needs Shopify Payments",
    },
    ...PLACEMENT_CHOICES,
  ];

  return (
    <s-page heading="Templates">
      <s-link slot="breadcrumb-actions" href="/app/strategies">
        Strategies
      </s-link>
      <style>{DIALOG_CSS + TPL_CSS}</style>

      <s-stack gap="base">
        <Card padding={16}>
          <s-stack gap="small-300">
            <span className="tpl-h">Select a template</span>
            <s-text color="subdued">
              Choose a proven strategy to boost your revenue.
            </s-text>
          </s-stack>
        </Card>

        <Card padding={16}>
          <div className="tpl-scratch">
            <s-stack gap="small-300">
              <span className="tpl-h">Start from scratch</span>
              <s-text color="subdued">
                Build a completely custom strategy tailored to your unique
                business needs.
              </s-text>
            </s-stack>
            <s-button
              variant="primary"
              onClick={openStart}
              disabled={busy !== null}
            >
              Create custom
            </s-button>
          </div>
        </Card>

        <Card padding={16}>
          <s-stack gap="base">
            <s-stack gap="small-300">
              <span className="tpl-h">Popular templates</span>
              <s-text>
                Pre-built strategies designed by conversion experts.
              </s-text>
            </s-stack>
            <div className="tpl-grid">
              {TEMPLATES.map((t) => (
                <article className="tpl-card" key={t.key}>
                  <div className="tpl-preview" aria-hidden="true">
                    <span className={`tpl-badge ${t.badgeTone}`}>
                      {t.badge}
                    </span>
                    <Preview kind={t.preview} />
                  </div>
                  <div className="tpl-body">
                    <h3 className="tpl-title">{t.title}</h3>
                    <p className="tpl-text">{t.text}</p>
                    <ul className="tpl-points">
                      {t.points.map((pt) => (
                        <li key={pt}>
                          <s-icon type="check" tone="success" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="tpl-cta"
                      onClick={() => create(t.key)}
                      disabled={busy !== null}
                      aria-busy={busy === t.key}
                    >
                      {busy === t.key ? "Creating…" : "→ Create strategy"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </s-stack>
        </Card>
      </s-stack>

      {/* Create custom → where should it show? (one card per choice, pick one).
          A click on the backdrop closes it; Esc is the keyboard way (built into <dialog>). */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog
        id="start-modal"
        className="ap-dialog st-dialog"
        aria-labelledby="start-heading"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="ap-head">
          <h2 id="start-heading" className="ap-heading">
            Create strategy
          </h2>
          <button
            type="button"
            className="ap-close"
            aria-label="Close"
            onClick={closeStart}
          >
            <s-icon type="x" />
          </button>
        </div>
        <div className="ap-body">
          <PlacementCards
            question="Where should this strategy show?"
            choices={startChoices}
            value={start}
            onChange={setStart}
          />
          {fetcher.data && "error" in fetcher.data ? (
            <p className="st-error" role="alert">
              {fetcher.data.error}
            </p>
          ) : null}
        </div>
        <div className="ap-foot">
          <button type="button" className="ap-btn" onClick={closeStart}>
            <s-icon type="arrow-left" size="small" />
            Back
          </button>
          <button
            type="button"
            className="ap-btn primary"
            disabled={!start || busy !== null}
            aria-busy={busy === "" || busy === "opening"}
            onClick={() =>
              start &&
              fetcher.submit({ template: "", start }, { method: "post" })
            }
          >
            {busy === "" || busy === "opening" ? "Creating…" : "Continue"}
          </button>
        </div>
      </dialog>
    </s-page>
  );
}

/** Scoped styles for the template gallery (like the reference: grey preview on top, button pinned to the bottom). */
const TPL_CSS = `
.tpl-h{font-size:16px;line-height:24px;font-weight:650;color:#303030}
.tpl-scratch{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;border:1px dashed #c9c9c9;border-radius:12px;padding:24px}
.tpl-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
@media (max-width:900px){.tpl-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:560px){.tpl-grid{grid-template-columns:minmax(0,1fr)}}
.tpl-card{display:flex;flex-direction:column;border:1px solid #e3e3e3;border-radius:12px;overflow:hidden;background:#fff;min-width:0}
.tpl-preview{position:relative;height:180px;background:#f1f1f1;overflow:hidden;border-bottom:1px solid #e3e3e3;padding:12px 12px 0;box-sizing:border-box}
.tpl-badge{position:absolute;top:8px;right:8px;z-index:1;font-size:12px;line-height:16px;font-weight:550;padding:2px 8px;border-radius:8px}
.tpl-badge.success{background:#cdfee1;color:#0c5132}
.tpl-badge.info{background:#e0f0ff;color:#00527c}
.tpl-body{flex:1;display:flex;flex-direction:column;padding:16px}
.tpl-title{margin:0 0 4px;font-size:16px;line-height:24px;font-weight:650;color:#303030}
.tpl-text{margin:0 0 16px;color:#616161}
.tpl-points{list-style:none;margin:0 0 16px;padding:0;display:flex;flex-direction:column;gap:6px}
.tpl-points li{display:grid;grid-template-columns:20px minmax(0,1fr);gap:4px;align-items:start;color:#303030}
.tpl-cta{margin-top:auto;height:40px;border:0;border-radius:10px;background:#303030;color:#fff;font:inherit;font-weight:650;cursor:pointer;box-shadow:inset 0 -1px 0 rgba(255,255,255,.1),0 1px 0 rgba(0,0,0,.2)}
.tpl-cta:hover:not([disabled]){background:#1a1a1a}
.tpl-cta[disabled]{opacity:.6;cursor:default}
.tpl-cta:focus-visible{outline:2px solid #005bd3;outline-offset:2px}
/* Mini checkout mock-ups */
.mk{font-size:9px;line-height:12px;color:#303030}
.mk-box{background:#fff;border:1px solid #d4d4d4;border-radius:6px;padding:8px}
.mk-row{display:flex;align-items:center;gap:6px}
.mk-img{flex:none;width:22px;height:22px;border-radius:4px;background:#fff;border:1px solid #e3e3e3;display:grid;place-items:center}
.mk-img i{display:block;width:12px;height:8px;border-radius:2px;background:#c58b1b}
.mk-sub{color:#8a8a8a}
.mk-btn{background:#1a1a1a;color:#fff;border-radius:4px;padding:6px;text-align:center;font-weight:650}
.mk-add{flex:none;margin-left:auto;background:#1a1a1a;color:#fff;border-radius:4px;padding:5px 7px;font-weight:650}
.mk-nav{margin-left:auto;display:flex;gap:3px}
.mk-nav span{width:14px;height:14px;border:1px solid #d4d4d4;border-radius:3px;display:grid;place-items:center;color:#616161}
.mk-radio{width:9px;height:9px;border-radius:50%;border:3px solid #1a1a1a;box-sizing:border-box;flex:none}
.mk-check{width:11px;height:11px;border-radius:3px;background:#1a1a1a;color:#fff;display:grid;place-items:center;font-size:8px;flex:none}
.mk-qty{position:absolute;top:-5px;right:-5px;width:12px;height:12px;border-radius:50%;background:#1a1a1a;color:#fff;font-size:8px;display:grid;place-items:center}
.mk-flow{display:flex;align-items:center;justify-content:center;gap:6px;height:100%;padding-bottom:12px;box-sizing:border-box}
.mk-screen{width:62px;height:84px;background:#fff;border:1px solid #d4d4d4;border-radius:4px;padding:5px;box-sizing:border-box;display:flex;flex-direction:column;gap:3px}
.mk-screen.on{width:78px;height:104px;box-shadow:0 2px 6px rgba(0,0,0,.12)}
.mk-line{height:4px;border-radius:2px;background:#e3e3e3}
.mk-line.dark{background:#1a1a1a}
.mk-line.blue{background:#2c6ecb}
.mk-arrow{color:#8a8a8a;font-size:12px}
`;

/** A small product line used in the previews. */
function MockProduct({
  name,
  sub,
  action,
  qty,
}: {
  name: string;
  sub: string;
  action?: string;
  qty?: number;
}) {
  return (
    <div className="mk-row">
      <span className="mk-img" style={{ position: "relative" }}>
        <i />
        {qty ? <span className="mk-qty">{qty}</span> : null}
      </span>
      <span style={{ minWidth: 0 }}>
        <div>{name}</div>
        <div className="mk-sub">{sub}</div>
      </span>
      {action ? <span className="mk-add">{action}</span> : null}
    </div>
  );
}

/** Small illustrations of where each template shows up (decorative). */
function Preview({ kind }: { kind: Template["preview"] }) {
  if (kind === "free-shipping") {
    return (
      <div
        className="mk"
        style={{ display: "flex", flexDirection: "column", gap: 8 }}
      >
        <div className="mk-row">
          <span className="mk-radio" />
          <span>
            <div>Standard</div>
            <div className="mk-sub">Ships next business day</div>
          </span>
        </div>
        <div
          className="mk-box"
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
        >
          <div className="mk-row">
            <span>Add another item to qualify for free shipping.</span>
            <span className="mk-nav">
              <span>‹</span>
              <span>›</span>
            </span>
          </div>
          <MockProduct name="Sample product - Selling plans" sub="24,95" />
          <div className="mk-btn">Yes, I want free shipping</div>
          <div className="mk-sub">You are 20,10 away from free shipping</div>
        </div>
      </div>
    );
  }
  if (kind === "checkout-offers") {
    return (
      <div
        className="mk"
        style={{ display: "flex", flexDirection: "column", gap: 10 }}
      >
        <MockProduct
          name="Selling Plans Ski Wax"
          sub="Selling Plans Ski Wax"
          qty={2}
        />
        <div
          className="mk-box"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            background: "#f7f7f7",
          }}
        >
          <div style={{ fontWeight: 650 }}>
            Don&apos;t miss out on our most loved
          </div>
          <div className="mk-box">
            <MockProduct
              name="Selling Plans Ski Wax - Sample"
              sub="9,95"
              action="Add"
            />
          </div>
          <div className="mk-box">
            <MockProduct
              name="The Complete Snowboard"
              sub="699,95"
              action="Add"
            />
          </div>
        </div>
      </div>
    );
  }
  if (kind === "checkbox") {
    return (
      <div
        className="mk"
        style={{ display: "flex", flexDirection: "column", gap: 10 }}
      >
        <MockProduct
          name="Selling Plans Ski Wax"
          sub="Selling Plans Ski Wax"
          qty={1}
        />
        <div
          className="mk-box"
          style={{ display: "flex", flexDirection: "column", gap: 6 }}
        >
          <div className="mk-row">
            <span className="mk-check">✓</span>
            <span style={{ fontWeight: 650 }}>Add this to your order</span>
          </div>
          <MockProduct name="Gift wrapping" sub="4,95" />
        </div>
        <div className="mk-row" style={{ justifyContent: "space-between" }}>
          <span>Subtotal</span>
          <span>29,90</span>
        </div>
      </div>
    );
  }
  if (kind === "bundle") {
    return (
      <div
        className="mk"
        style={{ display: "flex", flexDirection: "column", gap: 8 }}
      >
        <div className="mk-row">
          <span className="mk-check" style={{ borderRadius: "50%" }}>
            ✓
          </span>
          <span>
            <div style={{ fontWeight: 650 }}>Thank you!</div>
            <div className="mk-sub">Your order is confirmed</div>
          </span>
        </div>
        <div
          className="mk-box"
          style={{ display: "flex", flexDirection: "column", gap: 6 }}
        >
          <div style={{ fontWeight: 650 }}>Upgrade to the bundle</div>
          <MockProduct
            name="Ski Wax - 3 pack bundle"
            sub="19,95 · save 20%"
            action="Upgrade"
          />
        </div>
      </div>
    );
  }
  if (kind === "aov-flow") {
    return (
      <div className="mk mk-flow">
        <div className="mk-screen">
          <div className="mk-line" style={{ width: "60%" }} />
          <div className="mk-line" />
          <div className="mk-line" />
          <div className="mk-line blue" style={{ marginTop: "auto" }} />
        </div>
        <span className="mk-arrow">→</span>
        <div className="mk-screen on">
          <div style={{ fontWeight: 650 }}>Wait! Add this</div>
          <div style={{ flex: 1, background: "#eef1f6", borderRadius: 3 }} />
          <div className="mk-line dark" style={{ height: 8 }} />
        </div>
        <span className="mk-arrow">→</span>
        <div className="mk-screen">
          <div className="mk-line" style={{ width: "70%" }} />
          <div className="mk-line" />
          <div className="mk-line" style={{ width: "50%" }} />
          <div className="mk-line blue" style={{ marginTop: "auto" }} />
        </div>
      </div>
    );
  }
  return null;
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
