/** Strategy editor → Global Settings (shared by all strategies). Client-safe. */

export interface ProductDiscount {
  id: string; // product GID
  title: string;
  percent: number;
}

export function parseProductDiscounts(json: string | null | undefined): ProductDiscount[] {
  try {
    const v = JSON.parse(json || "[]");
    if (!Array.isArray(v)) return [];
    return v
      .filter((p) => p && typeof p.id === "string" && p.id.startsWith("gid://shopify/Product/"))
      .map((p) => ({ id: p.id, title: String(p.title ?? ""), percent: Math.max(0, Math.min(100, Number(p.percent) || 0)) }))
      .slice(0, 100);
  } catch {
    return [];
  }
}
