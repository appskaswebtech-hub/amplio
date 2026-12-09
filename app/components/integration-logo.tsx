import type { Integration } from "../lib/integrations";

/** Coloured initial in place of a vendor logo (we don't ship third-party logos). */
export function IntegrationLogo({ item, size = 40 }: { item: Integration; size?: number }) {
  return (
    <div
      aria-hidden="true"
      style={{
        inlineSize: size,
        blockSize: size,
        minInlineSize: size,
        borderRadius: 10,
        background: item.color,
        color: "#fff",
        display: "grid",
        placeItems: "center",
        fontWeight: 650,
        fontSize: size * 0.42,
      }}
    >
      {item.name.charAt(0)}
    </div>
  );
}
