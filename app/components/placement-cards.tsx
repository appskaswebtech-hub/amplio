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

/** Styles for the cards (rendered inside the popup, like the other modal styles). */
const PLACEMENT_CARDS_CSS = `
.st-q{margin:0;text-align:center;font-size:14px;line-height:20px;font-weight:650;color:#303030}
.st-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.st-grid.st-four{grid-template-columns:repeat(4,minmax(0,1fr))}
@media (max-width:720px){.st-grid.st-four{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:560px){.st-grid,.st-grid.st-four{grid-template-columns:minmax(0,1fr)}}
.st-card{all:unset;box-sizing:border-box;position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:center;gap:4px;min-height:176px;padding:20px 12px 16px;border:1px solid #e3e3e3;border-radius:12px;background:#fff;text-align:center;cursor:pointer;font-size:13px;line-height:20px;color:#303030}
.st-card:hover:not([aria-disabled="true"]){background:#f7f7f7}
.st-card[aria-disabled="true"]{cursor:not-allowed;background:#fafafa}
.st-card[aria-disabled="true"] :is(.st-icon,.st-title,.st-text,.st-radio){opacity:.5}
.st-card:focus-visible{outline:2px solid #005bd3;outline-offset:2px}
.st-card[aria-checked="true"]{border-color:#303030;box-shadow:inset 0 0 0 1px #303030}
.st-badge{position:absolute;top:0;right:0;padding:4px 10px;border-bottom-left-radius:10px;background:#e3e3e3;color:#303030;font-size:12px;line-height:16px;font-weight:600;pointer-events:none}
.st-badge.success{background:#cdfee1;color:#0c5132}
.st-badge.neutral{background:#e3e3e3;color:#303030}
.st-note{font-size:12px;line-height:16px;color:#8e1f0b}
.st-icon{width:40px;height:40px;margin-bottom:8px;border-radius:10px;background:#f1f1f1;display:grid;place-items:center}
.st-title{font-weight:650}
.st-text{color:#616161}
.st-radio{margin-top:auto;width:16px;height:16px;border-radius:50%;border:1px solid #8a8a8a;background:#fff;box-sizing:border-box}
.st-card[aria-checked="true"] .st-radio{border:5px solid #303030}
`;
