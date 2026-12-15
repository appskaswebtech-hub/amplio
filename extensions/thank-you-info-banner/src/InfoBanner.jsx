/**
 * Amplio – Info Banner (thank-you page block).
 * One line while the order can still be edited, e.g. "Up to 20% off — 29:59 left".
 * The discount is the best one on the products offered for this order; without
 * a discount it just shows the time left to edit. Shares loading with the
 * Amplio thank-you block (thank-you-widgets).
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { ErrorBoundary, reportError } from "../../thank-you-widgets/src/debug.jsx";
import { countdown, danish, useOrderEdit } from "../../thank-you-widgets/src/AddToOrder.jsx";

export default async () => {
  try {
    render(
      <ErrorBoundary>
        <InfoBanner />
      </ErrorBoundary>,
      document.body,
    );
  } catch (error) {
    reportError("mount-info-banner", error);
  }
};

function InfoBanner() {
  const { data, left } = useOrderEdit();
  if (!data) return null;
  const offered = [...(data.offer?.products ?? []), ...(data.products ?? [])];
  const best = Math.max(0, ...offered.map((p) => Number(p.discountPercent) || 0));
  const time = countdown(left);
  const da = danish();
  const text =
    best > 0
      ? da
        ? `Op til ${Math.round(best)}% rabat — ${time} tilbage`
        : `Up to ${Math.round(best)}% off — ${time} left`
      : da
        ? `${time} tilbage til at rette din ordre`
        : `${time} left to edit your order`;
  // Flat grey status bar with a small info icon (the client's design, made with props: blocks take no CSS).
  return (
    <s-box accessibilityRole="status" border="base" background="subdued" borderRadius="none" paddingBlock="small" paddingInline="base">
      <s-grid gridTemplateColumns="auto 1fr" gap="base" alignItems="center">
        <s-icon type="info" size="small" tone="neutral" />
        <s-text>{text}</s-text>
      </s-grid>
    </s-box>
  );
}
