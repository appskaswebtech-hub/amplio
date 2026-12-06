/** Small shared building blocks for the admin pages. */

export function formatMoney(amount: number, currency = "USD") {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: amount >= 1000 ? 0 : 2,
    }).format(amount);
  } catch {
    return amount.toFixed(2);
  }
}

export const formatPercent = (n: number) => `${n.toFixed(n >= 10 || n === 0 ? 0 : 1)}%`;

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
    <s-box padding="base" background="base" borderWidth="base" borderRadius="large-100">
      <s-stack gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading>
          <span style={{ fontSize: "1.5rem", fontVariantNumeric: "tabular-nums" }}>{value}</span>
        </s-heading>
        {hint ? <s-text color="subdued">{hint}</s-text> : null}
      </s-stack>
    </s-box>
  );
}

/** Four columns on desktop, two on tablets/phones. */
export const KPI_COLUMNS =
  "@container (inline-size > 720px) 1fr 1fr 1fr 1fr, 1fr 1fr";

/** Two columns on desktop, one on phones. */
export const TWO_COLUMNS = "@container (inline-size > 560px) 1fr 1fr, 1fr";

/** Placeholder for a page that is planned but not built yet. */
export function ComingSoon({ heading, intro, items }: { heading: string; intro: string; items: string[] }) {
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
export function PageTitle({ title, subtitle, badge }: { title: string; subtitle?: string; badge?: React.ReactNode }) {
  return (
    <s-stack gap="small-300">
      <s-stack direction="inline" gap="small" alignItems="center">
        <h1 style={{ margin: 0, fontSize: "1.375rem", lineHeight: "1.75rem", fontWeight: 650 }}>{title}</h1>
        {badge}
      </s-stack>
      {subtitle ? <s-text color="subdued">{subtitle}</s-text> : null}
    </s-stack>
  );
}
