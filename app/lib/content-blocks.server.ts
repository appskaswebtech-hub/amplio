import db from "../db.server";
import type { PurchaseContext } from "../models/offers.server";
import {
  isInputBlock,
  MAX_CONTENT_BLOCKS,
  parseBlock,
  parseContent,
  parseRefs,
  TEMPLATE_BY_TYPE,
  type ContentBlock,
  type IconRow,
  type PreparedBlock,
} from "./content-blocks";
import { orderFacts } from "./strategy-rules.server";

export type Device = "MOBILE" | "DESKTOP";

/** The shopper's device, from their browser (extension requests come from it). */
export const deviceOf = (request: Request): Device =>
  /Mobi|Android|iPhone|iPod/i.test(request.headers.get("user-agent") ?? "") ? "MOBILE" : "DESKTOP";

/**
 * A strategy's blocks, in order: its saved blocks ({ ref }) that are Active and
 * shown on this device, plus blocks stored in the strategy itself (strategies
 * saved before blocks were shared).
 */
export async function resolveContent(
  shop: string,
  json: string | null | undefined,
  device?: Device,
): Promise<ContentBlock[]> {
  let raw: unknown[] = [];
  try {
    const v = JSON.parse(json || "[]");
    raw = Array.isArray(v) ? v : [];
  } catch {
    raw = [];
  }
  const refOf = (e: unknown) =>
    typeof e === "object" && e !== null && typeof (e as { ref?: unknown }).ref === "string"
      ? (e as { ref: string }).ref
      : null;
  const ids = raw.map(refOf).filter((id): id is string => !!id);
  const rows = ids.length
    ? await db.savedBlock.findMany({ where: { shop, id: { in: ids.slice(0, 20) } } })
    : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: ContentBlock[] = [];
  for (const e of raw) {
    const id = refOf(e);
    if (id) {
      const r = byId.get(id);
      if (!r || r.status !== "ACTIVE") continue;
      if (device && r.devices !== "ALL" && r.devices !== device) continue;
      const b = blockOf(r.block);
      if (b) out.push(b);
    } else out.push(...parseContent(JSON.stringify([e])));
  }
  return out.slice(0, MAX_CONTENT_BLOCKS);
}

/** The app's address, for icons the shopper's page loads from it. */
const appUrl = () => (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");
/** An icon pick as an absolute image URL (own image, app icon, or Iconoir in its colour); "" for none. */
const iconUrl = (p: { image?: string; iconoir?: string; color?: string }) => {
  const src = p.image
    ? p.image
    : p.iconoir
      ? `/icons/iconoir/${p.iconoir}.svg?c=${(p.color || "#323232").replace("#", "")}`
      : "";
  return src.startsWith("/") ? `${appUrl()}${src}` : src;
};
const withIcons = (items: IconRow[]) => items.map((r) => ({ ...r, image: iconUrl(r) }));

/**
 * The strategy's content blocks as the shopper's page gets them:
 * - Rewards bar counting tagged items: `taggedIds`, the cart's products with the tag.
 * - On a placed order (Thank you, Order status): the Rewards bar's `current`
 *   value, and the `answer` already saved for Checkbox / Text box / Surveys.
 * - A Rewards bar counting money only shows to shoppers paying in the store
 *   currency it was set up in (there's no exchange rate to convert with).
 */
export async function prepareContent(
  shop: string,
  blocks: ContentBlock[],
  ctx: PurchaseContext,
): Promise<PreparedBlock[]> {
  const shopper = (ctx.shopperCurrency ?? ctx.currencyCode ?? "").toUpperCase();
  const needsTags = blocks.some((b) => b.type === "REWARDS" && b.basis === "TAGGED");
  const facts = needsTags
    ? await orderFacts(shop, ctx.productIds).catch((e) => {
        console.error("content blocks: product tags", e);
        return null;
      })
    : null;

  const out: PreparedBlock[] = [];
  for (const b of blocks) {
    // Icons: the extensions draw every picked icon as an image.
    if (b.type === "TRUST_BADGES" || b.type === "REASSURANCE") {
      out.push({ ...b, items: withIcons(b.items) });
      continue;
    }
    if (b.type === "REVIEW") {
      out.push({ ...b, star: { ...b.star, image: iconUrl(b.star) } });
      continue;
    }
    if (b.type === "SUBSCRIPTION") {
      out.push({ ...b, items: b.items.map((r) => ({ ...r, image: iconUrl(r) })) });
      continue;
    }
    if (b.type === "INCLUDED") {
      out.push({ ...b, checkImage: iconUrl({ iconoir: "check", color: b.color }) });
      continue;
    }
    if (b.type === "TEXT") {
      out.push({ ...b, rows: b.rows.map((r) => ({ ...r, image: iconUrl(r) })) });
      continue;
    }
    if (b.type === "CAMPAIGN_IMAGE" || b.type === "IMAGE") {
      out.push({ ...b, image: iconUrl({ image: b.image }) });
      continue;
    }
    if (b.type === "REWARDS") {
      // The bar follows the cart, so it shows in checkout only.
      if (ctx.placed) continue;
      if (b.basis === "SUBTOTAL" && b.currency && shopper && b.currency !== shopper) continue;
      const tag = b.tag.trim().toLowerCase();
      const taggedIds =
        b.basis === "TAGGED"
          ? (facts?.products ?? [])
              .filter((p) => p.tags.some((t) => t.trim().toLowerCase() === tag))
              .map((p) => p.id)
          : undefined;
      const units = (ids?: string[]) =>
        Object.entries(ctx.quantities ?? {})
          .filter(([id]) => !ids || ids.includes(id))
          .reduce((n, [, q]) => n + q, 0);
      const current = ctx.placed
        ? b.basis === "SUBTOTAL"
          ? (ctx.subtotal ?? ctx.total)
          : units(taggedIds)
        : undefined;
      out.push({
        ...b,
        ...(taggedIds ? { taggedIds } : {}),
        ...(current !== undefined ? { current } : {}),
      });
      continue;
    }
    if (isInputBlock(b) && ctx.placed) {
      const key = b.key.toLowerCase();
      const saved = (ctx.attributes ?? []).find((a) => a.key.trim().toLowerCase() === key);
      out.push(saved?.value != null ? { ...b, answer: saved.value } : b);
      continue;
    }
    out.push(b);
  }
  return out;
}

/**
 * Checks an answer a shopper sends for one of the offer's input blocks and
 * returns the value to save (or an error). Survey answers must be among its
 * answers; text is cut to the block's limit.
 */
export function answerFor(
  blocks: ContentBlock[],
  key: unknown,
  value: unknown,
): { ok: true; key: string; value: string } | { ok: false; error: string } {
  const k = String(key ?? "").trim().toLowerCase();
  const block = blocks.find((b) => isInputBlock(b) && b.key.toLowerCase() === k);
  if (!block || !isInputBlock(block)) return { ok: false, error: "This question is no longer available." };
  const raw = String(value ?? "");
  if (block.type === "CHECKBOX") return { ok: true, key: block.key, value: raw === "Yes" ? "Yes" : "No" };
  if (block.type === "TEXT_BOX")
    return { ok: true, key: block.key, value: raw.replace(/\r\n/g, "\n").trim().slice(0, block.maxLength) };
  const picked = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => block.options.includes(s));
  if (!block.multiple && picked.length > 1) return { ok: false, error: "Pick one answer." };
  return { ok: true, key: block.key, value: [...new Set(picked)].join(", ") };
}

/* ------------------------------------------------- shared block library */

export interface LibraryBlock {
  id: string;
  name: string;
  status: "ACTIVE" | "DRAFT";
  devices: "ALL" | "DESKTOP" | "MOBILE";
  block: ContentBlock;
  /** Strategies that use the block. */
  usedBy: { id: string; title: string }[];
}

/** Block id → the strategies whose content links it. */
export async function blockUsage(shop: string) {
  const offers = await db.offer.findMany({
    where: { shop, content: { contains: '"ref"' } },
    select: { id: true, title: true, content: true },
  });
  const usage = new Map<string, { id: string; title: string }[]>();
  for (const o of offers)
    for (const id of parseRefs(o.content)) usage.set(id, [...(usage.get(id) ?? []), { id: o.id, title: o.title }]);
  return usage;
}

/** The shop's saved blocks (newest first), with where each is used. */
export async function blockLibrary(shop: string, take = 100): Promise<LibraryBlock[]> {
  const [rows, usage] = await Promise.all([
    db.savedBlock.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take }),
    blockUsage(shop),
  ]);
  return rows.flatMap((r) => {
    const block = blockOf(r.block);
    return block
      ? [
          {
            id: r.id,
            name: r.name,
            status: r.status === "DRAFT" ? ("DRAFT" as const) : ("ACTIVE" as const),
            devices: (["DESKTOP", "MOBILE"].includes(r.devices) ? r.devices : "ALL") as LibraryBlock["devices"],
            block,
            usedBy: usage.get(r.id) ?? [],
          },
        ]
      : [];
  });
}

/** A saved block's JSON, parsed. */
export function blockOf(json: string): ContentBlock | null {
  try {
    return parseBlock(JSON.parse(json));
  } catch {
    return null;
  }
}

/**
 * Blocks stored inside a strategy (before blocks were shared) become saved
 * blocks, and the strategy links them instead. Returns the strategy's new
 * content JSON (unchanged when there was nothing to move).
 */
export async function moveInlineBlocks(shop: string, offerId: string, json: string): Promise<string> {
  let raw: unknown[] = [];
  try {
    const v = JSON.parse(json || "[]");
    raw = Array.isArray(v) ? v : [];
  } catch {
    return json;
  }
  const isRef = (e: unknown) => typeof e === "object" && e !== null && typeof (e as { ref?: unknown }).ref === "string";
  if (raw.every(isRef)) return json;
  const out: { ref: string }[] = [];
  for (const e of raw) {
    if (isRef(e)) {
      out.push({ ref: (e as { ref: string }).ref });
      continue;
    }
    for (const b of parseContent(JSON.stringify([e]))) {
      const row = await db.savedBlock.create({
        data: { shop, name: TEMPLATE_BY_TYPE[b.type].title, type: b.type, block: JSON.stringify(b) },
      });
      out.push({ ref: row.id });
    }
  }
  const next = JSON.stringify(out.slice(0, MAX_CONTENT_BLOCKS));
  await db.offer.updateMany({ where: { id: offerId, shop }, data: { content: next } });
  return next;
}
