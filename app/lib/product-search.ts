/**
 * Live sources (Collection, Keyword Search): their Shopify product search
 * queries and the words shown for them. Client-safe (used by the editor's
 * preview and by app/lib/strategy-rules.server.ts for each offer).
 */
import {
  searchValue,
  type OfferRule,
  type ProductSearch,
  type SearchField,
  type SearchOp,
  type SearchRule,
} from "./strategy-config";

/** Field names as in the reference, and their ops. */
export const SEARCH_FIELD_LABEL: Record<SearchField, string> = {
  TAG: "Product tag",
  TITLE: "Product name",
  KEYWORD: "Keyword",
  TYPE: "Product type",
  PRICE: "Price",
};
export const SEARCH_OPS_FOR: Record<SearchField, { op: SearchOp; label: string }[]> = {
  TAG: [
    { op: "ANY", label: "is any of" },
    { op: "NONE", label: "is none of" },
  ],
  TITLE: [
    { op: "ANY", label: "contains any of" },
    { op: "NONE", label: "contains none of" },
  ],
  KEYWORD: [
    { op: "ANY", label: "matches any of" },
    { op: "NONE", label: "matches none of" },
  ],
  TYPE: [
    { op: "ANY", label: "is any of" },
    { op: "NONE", label: "is none of" },
  ],
  PRICE: [
    { op: "GT", label: "is greater than" },
    { op: "LT", label: "is less than" },
    { op: "BETWEEN", label: "is between" },
  ],
};

/** Shopify search field per rule field ("" = any field). */
const QUERY_FIELD: Record<Exclude<SearchField, "PRICE">, string> = {
  TAG: "tag:",
  TITLE: "title:",
  KEYWORD: "",
  TYPE: "product_type:",
};

/** One rule as a Shopify search clause ("" = nothing to search for yet). */
function clause(r: SearchRule): string {
  if (r.field === "PRICE") {
    const min = r.min ?? null;
    const max = r.max ?? null;
    if (r.op === "GT") return min == null ? "" : `price:>${min}`;
    if (r.op === "LT") return max == null ? "" : `price:<${max}`;
    if (min == null || max == null) return "";
    return `(price:>=${Math.min(min, max)} price:<=${Math.max(min, max)})`;
  }
  const values = r.values.map(searchValue).filter(Boolean);
  if (!values.length) return "";
  const prefix = QUERY_FIELD[r.field];
  const term = (v: string) => `${prefix}'${v}'`;
  return r.op === "NONE"
    ? values.map((v) => `-${term(v)}`).join(" ")
    : values.length === 1
      ? term(values[0])
      : `(${values.map(term).join(" OR ")})`;
}

/** The search as a Shopify product query ("" = nothing to search for yet). */
export function buildSearchQuery(search: ProductSearch): string {
  if (search.mode === "QUERY") return search.query.trim().slice(0, 500);
  const parts = search.rules.map(clause).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "";
  return search.match === "ANY"
    ? parts.map((p) => `(${p})`).join(" OR ")
    : parts.join(" ");
}

/** The query a live source's products come from (active products only); null = not set up. */
export function liveRuleQuery(r: OfferRule): string | null {
  if (r.rule === "LIVE_COLLECTION") {
    const n = (r.collectionId ?? "").split("/").pop() ?? "";
    return /^\d+$/.test(n) ? `status:active collection_id:${n}` : null;
  }
  if (r.rule === "LIVE_SEARCH" && r.search) {
    const q = buildSearchQuery(r.search);
    return q ? `status:active (${q})` : null;
  }
  return null;
}

/** "Product tag is any of snow, winter · Price is less than 100" for a source row. */
export function searchSummary(search: ProductSearch, money = (n: number) => String(n)): string {
  if (search.mode === "QUERY") return search.query.trim() ? `Search: ${search.query.trim()}` : "";
  const words = search.rules
    .map((r) => {
      const op = SEARCH_OPS_FOR[r.field].find((o) => o.op === r.op)?.label ?? "";
      if (r.field === "PRICE") {
        const v =
          r.op === "GT"
            ? r.min
            : r.op === "LT"
              ? r.max
              : null;
        if (r.op === "BETWEEN")
          return r.min != null && r.max != null
            ? `Price ${op} ${money(r.min)} and ${money(r.max)}`
            : "";
        return v == null ? "" : `Price ${op} ${money(v)}`;
      }
      return r.values.length
        ? `${SEARCH_FIELD_LABEL[r.field]} ${op} ${r.values.join(", ")}`
        : "";
    })
    .filter(Boolean);
  return words.join(search.match === "ANY" ? " or " : " · ");
}
