import { Sparkline } from "./charts";
import { BRAND, TONE_TINT, type TileTone } from "./theme";
import { CalcLabel, NAME_UNDERLINE_COLOR, type Calc } from "./calc-tip";

/** Small shared building blocks for the admin pages. */

/** `exact`: always keep the cents (product prices); otherwise amounts from 1,000 are rounded (totals). */
export function formatMoney(amount: number, currency = "USD", exact = false) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: !exact && amount >= 1000 ? 0 : 2,
    }).format(amount);
  } catch {
    return amount.toFixed(2);
  }
}

export const formatPercent = (n: number) =>
  `${n.toFixed(n >= 10 || n === 0 ? 0 : 1)}%`;

export function timeAgo(iso: string | Date) {
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} d ago`;
}

/** One KPI tile. Grids of these collapse to 2 columns on phones. */
export function StatTile({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card padding={16}>
      <s-stack gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{value}</s-heading>
        {hint ? <s-text color="subdued">{hint}</s-text> : null}
      </s-stack>
    </Card>
  );
}

/** Four columns on desktop, two on tablets/phones. */
export const KPI_COLUMNS =
  "@container (inline-size > 720px) 1fr 1fr 1fr 1fr, 1fr 1fr";

/** Two columns on desktop, one on phones. */
export const TWO_COLUMNS = "@container (inline-size > 560px) 1fr 1fr, 1fr";

/** Placeholder for a page that is planned but not built yet. */
export function ComingSoon({
  heading,
  intro,
  items,
}: {
  heading: string;
  intro: string;
  items: string[];
}) {
  return (
    <s-page heading={heading}>
      <s-section>
        <s-stack gap="base">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-badge tone="info">Coming next</s-badge>
            <s-text color="subdued">{intro}</s-text>
          </s-stack>
          <s-unordered-list>
            {items.map((i) => (
              <s-list-item key={i}>{i}</s-list-item>
            ))}
          </s-unordered-list>
          <s-link href="/app">Back to dashboard</s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}

/** Large in-page title with subtitle (and optional badge), like the reference pages. */
export function PageTitle({
  title,
  subtitle,
  badge,
}: {
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
}) {
  return (
    <s-stack gap="small-300">
      <s-stack direction="inline" gap="small" alignItems="center">
        {/* Shopify page-title size (20px, semibold), as in the reference. */}
        <s-heading>
          <span style={{ fontSize: 20, lineHeight: "24px", fontWeight: 650 }}>
            {title}
          </span>
        </s-heading>
        {badge}
      </s-stack>
      {subtitle ? <s-text color="subdued">{subtitle}</s-text> : null}
    </s-stack>
  );
}

/** A KPI value: Polaris heading style, not announced as a heading. */
export function BigNumber({ children }: { children: React.ReactNode }) {
  return <s-heading accessibilityRole="none">{children}</s-heading>;
}

/** Metric label; hovering it shows the explanation, signalled by a dotted underline (as in the reference). */
export function DashedLabel({
  id,
  children,
  note,
}: {
  id?: string;
  children: React.ReactNode;
  note?: string;
}) {
  const explained = !!(note && id);
  return (
    <s-stack direction="inline">
      <span
        style={
          explained
            ? { display: "inline-block", alignSelf: "flex-start", borderBottom: `1px dotted ${NAME_UNDERLINE_COLOR}` }
            : undefined
        }
      >
        <s-text interestFor={explained ? id : undefined}>{children}</s-text>
      </span>
      {explained ? <s-tooltip id={id}>{note}</s-tooltip> : null}
    </s-stack>
  );
}

/** Cells in one card, separated by thin lines (KPI strip, funnel). Columns without repeat(): the responsive syntax splits on commas. */
export function CellGrid({
  columns,
  children,
}: {
  columns: string;
  children: React.ReactNode;
}) {
  return (
    <s-grid gridTemplateColumns={columns} gap="none">
      {children}
    </s-grid>
  );
}

/** A cell with a line on its left (not the first one) and optionally below. */
export function Cell({
  first = false,
  bottom = true,
  children,
}: {
  first?: boolean;
  bottom?: boolean;
  children: React.ReactNode;
}) {
  return (
    <s-box
      padding="base"
      borderStyle={`none none ${bottom ? "solid" : "none"} ${first ? "none" : "solid"}`}
      borderWidth={`none none ${bottom ? "base" : "none"} ${first ? "none" : "base"}`}
      borderColor="base"
    >
      {children}
    </s-box>
  );
}

/** One KPI: label, period on the right, big value with an optional sparkline, hint below. */
export function KpiCell({
  label,
  value,
  hint,
  spark,
  range,
  first,
}: {
  label: string;
  value: string;
  hint?: string;
  spark?: number[];
  range?: string;
  first?: boolean;
}) {
  return (
    <Cell first={first}>
      <s-stack gap="small-300">
        <s-grid
          gridTemplateColumns="minmax(0, 1fr) auto"
          gap="small"
          alignItems="center"
        >
          <DashedLabel>{label}</DashedLabel>
          {range ? <s-text color="subdued">{range}</s-text> : null}
        </s-grid>
        {spark ? (
          <s-grid
            gridTemplateColumns="auto minmax(0, 1fr)"
            gap="base"
            alignItems="center"
          >
            <BigNumber>{value}</BigNumber>
            <Sparkline data={spark} />
          </s-grid>
        ) : (
          <BigNumber>{value}</BigNumber>
        )}
        {hint ? <s-text color="subdued">{hint}</s-text> : null}
      </s-stack>
    </Cell>
  );
}

/* ------------------------------------------------------------ premium bits */

/**
 * Card surface like Shopify Analytics: 20px corners, hairline edge and a soft
 * drop shadow. Used where a page draws its own card instead of <s-section>.
 */
/** Corner radius of every block, measured from Shopify Analytics at the same scale as ours (20px). */
export const CARD_RADIUS = 20;
/**
 * Shadow all the way around each block, fitted to pixels of Shopify Analytics cards:
 * a 1px edge (9% black), a tight 1px glow, and a soft shadow shifted down 3px
 * (~7px above, ~12px at the sides, ~17px below).
 */
export const CARD_SHADOW =
  "0 0 0 1px rgba(0, 0, 0, 0.09), 0 0 1px rgba(0, 0, 0, 0.07), 0 3px 14px rgba(0, 0, 0, 0.05)";

/**
 * Applies the same look to Polaris' own components, app-wide (design only):
 * - s-section blocks get our corners and shadow,
 * - s-button CTAs get Shopify's 12px corners (measured on its 28px buttons),
 * - s-text with a tooltip loses Polaris' own dotted underline (its only use of
 *   --p-color-border): Polaris draws it for mouse pointers only, so names with a hover
 *   explanation draw the same dotted line themselves (DashedLabel, CalcLabel) on every device.
 * Polaris reads these variables inside its shadow DOM.
 */
export const BLOCK_CSS = [
  `s-section{--s-section-border-radius-f4125:${CARD_RADIUS}px;--s-section-shadow-f4125:${CARD_SHADOW};--p-border-radius-container-f4125:${CARD_RADIUS}px;--p-shadow-container-f4125:${CARD_SHADOW}}`,
  `s-button{--p-border-radius-action-f4125:12px}`,
  `s-text{--p-color-border-f4125:transparent}`,
].join("");

export function Card({
  children,
  padding = 0,
  style,
}: {
  children: React.ReactNode;
  padding?: number | string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={{
        background: "#fff",
        borderRadius: CARD_RADIUS,
        boxShadow: CARD_SHADOW,
        overflow: "hidden",
        padding,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Small KPI card like Shopify Analytics: label, value, sparkline on the right. `calc`: how it's calculated, on hover. */
export function KpiCard({
  label,
  value,
  spark,
  hint,
  calc,
}: {
  label: string;
  value: string;
  spark?: number[];
  hint?: string;
  calc?: Calc;
}) {
  return (
    <Card
      padding="12px 16px"
      style={{ height: "100%", boxSizing: "border-box" }}
    >
      {/* Text on the left, trend centred vertically on the right. The label stays on one
          line (full text on hover) so every card in a row lines up. */}
      <s-grid gridTemplateColumns="minmax(0, 1fr) auto" gap="small" alignItems="center">
        <s-stack gap="small-400">
          <span
            title={calc ? undefined : label}
            style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
          >
            {calc ? (
              <CalcLabel title={label} calc={calc}>
                <s-text type="strong">{label}</s-text>
              </CalcLabel>
            ) : (
              <s-text type="strong">{label}</s-text>
            )}
          </span>
          <s-text type="strong">{value}</s-text>
          {hint ? <s-text color="subdued">{hint}</s-text> : null}
        </s-stack>
        {spark ? <Sparkline data={spark} width={90} height={36} /> : null}
      </s-grid>
    </Card>
  );
}

/** Polaris icon on a soft tinted square: the coloured anchor of a row or card. */
export function IconTile({
  icon,
  tone = "accent",
  size = "base",
}: {
  icon: string;
  tone?: TileTone;
  size?: "base" | "large";
}) {
  const box = size === "large" ? 44 : 36;
  return (
    <div
      aria-hidden="true"
      style={{
        inlineSize: box,
        blockSize: box,
        minInlineSize: box,
        borderRadius: size === "large" ? 12 : 10,
        background: TONE_TINT[tone],
        display: "grid",
        placeItems: "center",
      }}
    >
      {/* Icons have no "accent" tone: the tint carries the brand, the glyph stays ink. */}
      <s-icon
        type={icon as "apps"}
        tone={tone === "accent" ? undefined : tone}
      />
    </div>
  );
}

const STATUS_STYLE = {
  ACTIVE: { tone: "success", icon: "status-active", label: "Active" },
  SCHEDULED: { tone: "info", icon: "clock", label: "Scheduled" },
  DRAFT: { tone: "neutral", icon: "edit", label: "Draft" },
  ARCHIVED: { tone: "neutral", icon: "archive", label: "Archived" },
  RUNNING: { tone: "info", icon: "play-circle", label: "Running" },
  ENDED: { tone: "neutral", icon: "check-circle", label: "Ended" },
} as const;

/** Status with tone + icon (never colour alone). */
export function StatusBadge({
  status,
  label,
}: {
  status: keyof typeof STATUS_STYLE;
  label?: string;
}) {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.DRAFT;
  return (
    <s-badge tone={s.tone} icon={s.icon}>
      {label ?? s.label}
    </s-badge>
  );
}

/** Friendly empty state: tinted icon, a line of context and an optional action. */
export function EmptyState({
  icon,
  heading,
  text,
  action,
}: {
  icon: string;
  heading: string;
  text?: string;
  action?: React.ReactNode;
}) {
  return (
    <s-box padding="large-200">
      <s-stack alignItems="center" gap="small">
        <IconTile icon={icon} size="large" />
        <s-text type="strong">{heading}</s-text>
        {text ? <s-text color="subdued">{text}</s-text> : null}
        {action}
      </s-stack>
    </s-box>
  );
}

/**
 * Page intro on a soft brand gradient: title, one line of context and the
 * page's controls on the right. Used once per page, at the top.
 */
export function Hero({
  icon,
  title,
  subtitle,
  badge,
  actions,
}: {
  icon: string;
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div
      style={{
        borderRadius: CARD_RADIUS,
        padding: 20,
        boxShadow: CARD_SHADOW,
        background: `linear-gradient(120deg, ${TONE_TINT.accent} 0%, #f6f9ff 55%, #f2fbf8 100%)`,
      }}
    >
      {/* Icon + text, with the actions beside them on wide screens and below on phones. */}
      <s-query-container>
        <s-grid
          gridTemplateColumns="@container (inline-size > 640px) 1fr auto, 1fr"
          gap="base"
          alignItems="center"
        >
          <s-grid
            gridTemplateColumns="auto minmax(0, 1fr)"
            gap="base"
            alignItems="center"
          >
            <div
              aria-hidden="true"
              style={{
                inlineSize: 48,
                blockSize: 48,
                borderRadius: 14,
                background: `linear-gradient(135deg, ${BRAND.indigo}, #8a7df0)`,
                display: "grid",
                placeItems: "center",
                boxShadow: "0 6px 16px rgba(91, 75, 230, 0.25)",
              }}
            >
              <span
                style={{ filter: "brightness(0) invert(1)", display: "grid" }}
              >
                <s-icon type={icon as "apps"} />
              </span>
            </div>
            <s-stack gap="small-300">
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-heading>{title}</s-heading>
                {badge}
              </s-stack>
              {subtitle ? <s-text color="subdued">{subtitle}</s-text> : null}
            </s-stack>
          </s-grid>
          {actions ? (
            <s-stack
              direction="inline"
              gap="small"
              alignItems="center"
              justifyContent="end"
            >
              {actions}
            </s-stack>
          ) : null}
        </s-grid>
      </s-query-container>
    </div>
  );
}
