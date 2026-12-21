import { useId, type JSX } from "react";
import type { Placement } from "../lib/strategies";

type IconName = NonNullable<JSX.IntrinsicElements["s-icon"]["type"]>;

/** One card: icon tile, title, text, radio. */
export type PlacementCard = {
  key: string;
  title: string;
  text: string;
  icon: IconName;
  placements: readonly Placement[];
  /** Grey tab in the card's top-right corner. */
  badge?: string;
  /** Coloured tab in the same corner (e.g. Available / Not available). */
  tag?: { label: string; tone: "success" | "neutral" };
  /** Dimmed, can't be picked; `note` says why. */
  disabled?: boolean;
  note?: string;
  /** "Works with" line with two small round icons under the text (like the reference). */
  worksWith?: boolean;
};

/**
 * "Where should this strategy show?" choices, shared by Templates → Create custom
 * and the strategy editor's Placement popup. One choice at a time.
 */
export const PLACEMENT_CHOICES = [
  {
    key: "thank-you",
    title: "Thank you",
    text: "Once the order is placed",
    icon: "cart",
    placements: ["THANK_YOU"],
  },
  {
    key: "order-status",
    title: "Order status",
    text: "Where customers check their order",
    icon: "check-circle",
    placements: ["ORDER_STATUS"],
    worksWith: true,
  },
  {
    key: "both",
    title: "Both pages",
    text: "Thank You & Order Status",
    icon: "layout-columns-3",
    placements: ["THANK_YOU", "ORDER_STATUS"],
    badge: "Recommended",
  },
] as const satisfies ReadonlyArray<PlacementCard>;
export type PlacementChoiceKey = (typeof PLACEMENT_CHOICES)[number]["key"];

/**
 * The post-purchase page (One-click upsell). Only in Templates → Create custom,
 * where it's tagged Available / Not available by Shopify Payments.
 */
export const ONE_CLICK_CHOICE = {
  key: "one-click",
  title: "One-click upsell",
  text: "Right after payment, before Thank you",
  icon: "button-press",
  placements: ["POST_PURCHASE"],
} as const satisfies PlacementCard;

/** The choice these placements are exactly, if any (older strategies can be on others, e.g. Checkout). */
export function choiceOf(placements: readonly Placement[]) {
  const set = new Set(placements);
  return (
    PLACEMENT_CHOICES.find(
      (c) =>
        c.placements.length === set.size &&
        c.placements.every((p) => set.has(p)),
    ) ?? null
  );
}

/** One card per choice (icon tile, title, text, radio), centred question above. */
export function PlacementCards<K extends string>({
  question,
  choices,
  value,
  onChange,
}: {
  question: string;
  choices: ReadonlyArray<PlacementCard & { key: K }>;
  value: K | null;
  onChange: (key: K) => void;
}) {
  const id = useId();
  return (
    <>
      <style>{PLACEMENT_CARDS_CSS}</style>
      <s-stack gap="base">
        <p className="st-q" id={id}>
          {question}
        </p>
        <div
          className={`st-grid${choices.length === 4 ? " st-four" : ""}`}
          role="radiogroup"
          aria-labelledby={id}
        >
          {choices.map((o) => (
            <button
              key={o.key}
              type="button"
              role="radio"
              className="st-card"
              aria-checked={value === o.key && !o.disabled}
              aria-disabled={o.disabled || undefined}
              onClick={() => (o.disabled ? undefined : onChange(o.key))}
            >
              {o.tag ? (
                <span className={`st-badge ${o.tag.tone}`}>{o.tag.label}</span>
              ) : o.badge ? (
                <span className="st-badge">{o.badge}</span>
              ) : null}
              <span className="st-icon" aria-hidden="true">
                <s-icon type={o.icon} />
              </span>
              <span className="st-title">{o.title}</span>
              <span className="st-text">{o.text}</span>
              {o.worksWith ? <WorksWith /> : null}
              {o.disabled && o.note ? (
                <span className="st-note">{o.note}</span>
              ) : null}
              <span className="st-radio" aria-hidden="true" />
            </button>
          ))}
        </div>
      </s-stack>
    </>
  );
}

/** "Works with" and two small round icons (decorative, like the reference). */
function WorksWith() {
  return (
    <span className="st-works" aria-hidden="true">
      Works with
      <i className="st-chip">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <rect x="2" y="3.5" width="8" height="5" rx="1.4" fill="#1a1a1a" />
        </svg>
      </i>
      <i className="st-chip">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <rect x="1.5" y="3" width="9" height="6" rx="3" fill="#5a31f4" />
          <path d="M4 7V5.9a.9.9 0 0 1 1.8 0V7m0-1.1a.9.9 0 0 1 1.8 0V7" fill="none" stroke="#fff" strokeWidth=".8" strokeLinecap="round" />
        </svg>
      </i>
    </span>
  );
}

/** Styles for the cards (rendered inside the popup, like the other modal styles). */
const PLACEMENT_CARDS_CSS = `
.st-q{margin:0;text-align:center;font-size:14px;line-height:20px;font-weight:650;color:#000}
.st-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.st-grid.st-four{grid-template-columns:repeat(4,minmax(0,1fr))}
@media (max-width:720px){.st-grid.st-four{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:560px){.st-grid,.st-grid.st-four{grid-template-columns:minmax(0,1fr)}}
.st-card{all:unset;box-sizing:border-box;position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:center;gap:4px;min-height:200px;padding:20px 12px 16px;border:1px solid #e3e3e3;border-radius:12px;background:#fff;text-align:center;cursor:pointer;font-size:13px;line-height:20px;color:#303030}
.st-card[aria-disabled="true"]{cursor:not-allowed;background:#fafafa}
.st-card[aria-disabled="true"] :is(.st-icon,.st-title,.st-text,.st-works,.st-radio){opacity:.5}
.st-card:focus-visible{outline:2px solid #005bd3;outline-offset:2px}
.st-card[aria-checked="true"]{border-color:#303030;box-shadow:inset 0 0 0 1px #303030}
.st-badge{position:absolute;top:0;right:0;padding:4px 10px;border-bottom-left-radius:10px;background:#e3e3e3;color:#303030;font-size:12px;line-height:16px;font-weight:600;pointer-events:none}
.st-badge.success{background:#cdfee1;color:#0c5132}
.st-badge.neutral{background:#e3e3e3;color:#303030}
.st-note{font-size:12px;line-height:16px;color:#8e1f0b}
.st-works{display:inline-flex;align-items:center;gap:4px;margin-top:2px;font-size:12px;line-height:16px;color:#616161}
.st-chip{width:18px;height:18px;border-radius:50%;box-shadow:inset 0 0 0 1px #e3e3e3;background:#fff;display:grid;place-items:center}
.st-icon{width:40px;height:40px;margin-bottom:8px;border-radius:10px;background:#f1f1f1;display:grid;place-items:center}
.st-title{font-weight:650;color:#000}
.st-text{color:#616161}
.st-radio{margin-top:auto;width:16px;height:16px;border-radius:50%;border:1px solid #8a8a8a;background:#fff;box-sizing:border-box}
.st-card[aria-checked="true"] .st-radio{border:5px solid #303030}
.ap-dialog.st-dialog{width:min(980px,calc(100vw - 32px));max-height:min(680px,calc(100vh - 32px))}
.st-dialog .ap-body{padding:4px 16px 24px}
.st-dialog .ap-foot{padding:12px 16px 16px}
.st-dialog .st-error{margin:12px 0 0;color:#8e1f0b}
.st-dialog .st-note-line{margin:12px 0 0;color:#616161}
.st-dialog .ap-btn{gap:4px;box-shadow:inset 0 0 0 1px #e3e3e3}
.st-dialog .ap-btn:hover{background:#f7f7f7;box-shadow:inset 0 0 0 1px #e3e3e3}
.st-dialog .ap-btn.primary{background:#303030;box-shadow:none;color:#fff}
.st-dialog .ap-btn.primary:hover{background:#1a1a1a;box-shadow:none}
.st-dialog .ap-btn.primary:disabled{background:#dadada;cursor:default}
`;
