import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useActionData, useFetcher, useLoaderData, useNavigation, useSubmit } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { endTestsFor } from "../models/split-tests.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { discountedPrice } from "../lib/shared";
import { PLACEMENTS, STATUSES, STATUS_LABEL, parsePlacements, type Placement, type Status } from "../lib/strategies";
import {
  parseConditions,
  parseMarkets,
  parseModules,
  utcToZoned,
  zoneLabel,
  zonedToUtc,
  type Condition,
  type OfferModule,
} from "../lib/strategy-config";
import { parseProductDiscounts, type ProductDiscount } from "../lib/strategy-globals";
import { parseExcludedProducts, type ExcludedProduct } from "../lib/edit-rules";
import { formatMoney } from "../components/ui";

/* ------------------------------------------------------------------ form */

interface StrategyForm {
  title: string;
  status: Status;
  buildMode: "ADVANCED" | "GUIDED";
  markets: string[]; // [] = all markets
  placements: Placement[];
  audience: "ALL" | "FILTER";
  conditions: Condition[];
  modules: OfferModule[];
  headline: string;
  description: string;
  buttonText: string;
  discountType: string;
  discountValue: number;
  discountCode: string;
  stackWithSale: boolean;
  buyQty: number;
  getQty: number;
  getPercent: number;
  maxQuantity: number | null;
  offerBehavior: "RESHOW" | "FALLBACK" | "NONE";
  fallbackOfferId: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  tz: string;
  countdownMinutes: number | null;
  productSelection: "FIRST" | "GRID";
  freeShippingPick: "SELECTED" | "ANY";
}

const DISCOUNT_TYPES = ["PERCENTAGE", "FIXED_AMOUNT", "SET_PRICE", "BUY_X_GET_Y"];

/** "36% off", "Set price 400 kr", "Buy 2, get 1 free" … */
function discountSummary(f: Pick<StrategyForm, "discountType" | "discountValue" | "buyQty" | "getQty" | "getPercent">, money: (n: number) => string) {
  if (f.discountType === "BUY_X_GET_Y")
    return `buy ${f.buyQty}, get ${f.getQty} ${f.getPercent >= 100 ? "free" : `at ${f.getPercent}% off`}`;
  if (!(f.discountValue > 0)) return "no discount";
  if (f.discountType === "SET_PRICE") return `set price ${money(f.discountValue)}`;
  if (f.discountType === "FIXED_AMOUNT") return `${money(f.discountValue)} off`;
  return `${f.discountValue}% off`;
}

/** Placement groups as shown in the editor (thank-you + order status go together). */
const PLACEMENT_GROUPS: { key: string; label: string; values: Placement[]; live: boolean }[] = [
  { key: "pp", label: "One-Click Upsell", values: ["POST_PURCHASE"], live: true },
  { key: "ty", label: "Thank You Page + Order Status Page", values: ["THANK_YOU", "ORDER_STATUS"], live: false },
  { key: "co", label: "Checkout", values: ["CHECKOUT"], live: false },
];

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const offer = await db.offer.findFirst({ where: { id: params.id, shop } });
  if (!offer) throw redirect("/app/strategies");

  const [settings, others, res] = await Promise.all([
    getSettings(shop),
    db.offer.findMany({ where: { shop, id: { not: offer.id } }, select: { id: true, title: true }, orderBy: { updatedAt: "desc" } }),
    admin.graphql(`#graphql
      query StrategyEditorShop { shop { currencyCode shipsToCountries ianaTimezone } }`),
  ]);
  const shopData = (await res.json()).data?.shop;
  const shopTz = (shopData?.ianaTimezone as string) || "UTC";
  const tz = offer.scheduleTz || shopTz;
  const start = utcToZoned(offer.startsAt, tz);
  const end = utcToZoned(offer.endsAt, tz);

  // Older strategies kept the product on the offer itself.
  let modules = parseModules(offer.modules);
  if (!modules.length && offer.productId)
    modules = [{ productId: offer.productId, variantId: offer.variantId, title: offer.productTitle, image: offer.productImage, price: 0 }];
  // Live prices for the preview.
  if (modules.length) {
    const pr = await admin.graphql(
      `#graphql
      query StrategyModulePrices($ids: [ID!]!) { nodes(ids: $ids) { ... on ProductVariant { id price } } }`,
      { variables: { ids: modules.map((m) => m.variantId).filter(Boolean) } },
    );
    const nodes = ((await pr.json()).data?.nodes ?? []) as ({ id?: string; price?: string } | null)[];
    const price = new Map(nodes.filter((n) => n?.id).map((n) => [n!.id!, Number(n!.price)]));
    modules = modules.map((m) => ({ ...m, price: price.get(m.variantId) ?? m.price }));
  }
  const conditions = parseConditions(offer.conditions);
  // Variant B of a split test: link back to the test.
  const splitTest = await db.splitTest.findFirst({
    where: { shop, variantId: offer.id, status: { in: ["DRAFT", "RUNNING"] } },
    select: { id: true, name: true, status: true },
  });

  return {
    splitTest,
    id: offer.id,
    currency: (shopData?.currencyCode as string) || "USD",
    countries: ((shopData?.shipsToCountries ?? []) as string[]).filter((c) => /^[A-Z]{2}$/.test(c)),
    shopTz,
    others,
    globals: {
      globalDiscount: settings.globalDiscount,
      productDiscounts: parseProductDiscounts(settings.productDiscounts),
      hidden: parseExcludedProducts(settings.productExclusions),
    },
    form: {
      title: offer.title,
      status: ((STATUSES as readonly string[]).includes(offer.status) ? offer.status : "DRAFT") as Status,
      buildMode: offer.buildMode === "GUIDED" ? "GUIDED" : "ADVANCED",
      markets: parseMarkets(offer.market),
      placements: parsePlacements(offer.placements),
      audience: conditions.length ? "FILTER" : "ALL",
      conditions,
      modules,
      headline: offer.headline,
      description: offer.description,
      buttonText: offer.buttonText,
      discountType: offer.discountType,
      discountValue: offer.discountValue,
      discountCode: offer.discountCode,
      stackWithSale: offer.stackWithSale,
      buyQty: offer.buyQty,
      getQty: offer.getQty,
      getPercent: offer.getPercent,
      maxQuantity: offer.maxQuantity,
      offerBehavior: (["RESHOW", "FALLBACK", "NONE"].includes(offer.offerBehavior) ? offer.offerBehavior : "RESHOW") as StrategyForm["offerBehavior"],
      fallbackOfferId: offer.fallbackOfferId,
      startDate: start.date,
      startTime: start.time,
      endDate: end.date,
      endTime: end.time,
      tz,
      countdownMinutes: offer.countdownMinutes,
      productSelection: offer.productSelection === "GRID" ? "GRID" : "FIRST",
      freeShippingPick: offer.freeShippingPick === "SELECTED" ? "SELECTED" : "ANY",
    } satisfies StrategyForm as StrategyForm,
  };
};

const isZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const intent = String(fd.get("intent") ?? "save");

  if (intent === "delete") {
    await endTestsFor(shop, [String(params.id)]);
    await db.offer.deleteMany({ where: { id: params.id, shop } });
    return redirect("/app/strategies");
  }

  // Global settings (shared by every strategy), saved on their own.
  if (intent === "globalDiscount") {
    const raw = String(fd.get("value") ?? "").trim();
    const n = Number(raw);
    if (raw && (!Number.isFinite(n) || n < 0 || n > 100)) return { ok: false, message: "Use a percentage from 0 to 100" };
    await updateSettings(shop, { globalDiscount: raw && n > 0 ? n : null });
    return { ok: true, message: "Global discount saved" };
  }
  if (intent === "productDiscounts") {
    const list = parseProductDiscounts(String(fd.get("value") ?? "[]"));
    await updateSettings(shop, { productDiscounts: JSON.stringify(list) });
    return { ok: true, message: "Product discounts saved" };
  }
  if (intent === "hiddenProducts") {
    const list = parseExcludedProducts(String(fd.get("value") ?? "[]")).slice(0, 100);
    await updateSettings(shop, { productExclusions: JSON.stringify(list) });
    return { ok: true, message: "Hidden products saved" };
  }

  let f: StrategyForm;
  try {
    f = JSON.parse(String(fd.get("data") ?? "{}")) as StrategyForm;
  } catch {
    return { ok: false, message: "Could not read the form" };
  }
  const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  const modules = parseModules(JSON.stringify(f.modules ?? []));
  const conditions = f.audience === "FILTER" ? parseConditions(JSON.stringify(f.conditions ?? [])) : [];
  const placements = parsePlacements(JSON.stringify(f.placements ?? []));
  const markets = (Array.isArray(f.markets) ? f.markets : []).map((m) => String(m).toUpperCase()).filter((m) => /^[A-Z]{2}$/.test(m));
  const tz = isZone(String(f.tz)) ? String(f.tz) : "UTC";
  const startsAt = f.startDate ? zonedToUtc(String(f.startDate), String(f.startTime || "00:00"), tz) : null;
  const endsAt = f.endDate ? zonedToUtc(String(f.endDate), String(f.endTime || "00:00"), tz) : null;
  let status: Status = (STATUSES as readonly string[]).includes(f.status) ? f.status : "DRAFT";
  // A future go-live time means "scheduled", whatever the select says.
  if (status === "ACTIVE" && startsAt && startsAt.getTime() > Date.now()) status = "SCHEDULED";
  if (status === "SCHEDULED" && startsAt && startsAt.getTime() <= Date.now()) status = "ACTIVE";

  const errors: string[] = [];
  const goingLive = status === "ACTIVE" || status === "SCHEDULED";
  if (goingLive && !modules.length) errors.push("Add a product under What to offer");
  if (goingLive && !placements.length) errors.push("Pick at least one placement");
  if (status === "SCHEDULED" && !startsAt) errors.push("Set when the strategy goes live");
  if (startsAt && endsAt && endsAt <= startsAt) errors.push("Turns off must be after goes live");
  if (goingLive && endsAt && endsAt.getTime() <= Date.now()) errors.push("Turns off is in the past");
  const discountValue = Math.max(0, Number(f.discountValue) || 0);
  if (f.discountType === "PERCENTAGE" && discountValue > 100) errors.push("Discount can't be more than 100%");
  if (errors.length) return { ok: false, message: errors[0], errors };

  const first = modules[0];
  await db.offer.updateMany({
    where: { id: params.id, shop },
    data: {
      title: str(f.title, 120) || "Untitled Strategy",
      status,
      active: status === "ACTIVE",
      buildMode: f.buildMode === "GUIDED" ? "GUIDED" : "ADVANCED",
      market: markets.length ? [...new Set(markets)].join(",") : "ALL",
      placements: JSON.stringify(placements),
      conditions: JSON.stringify(conditions),
      modules: JSON.stringify(modules),
      // First module mirrors into the old single-product fields.
      productId: first?.productId ?? "",
      variantId: first?.variantId ?? "",
      productTitle: first?.title ?? "",
      productImage: first?.image ?? null,
      triggerType: "ALL",
      headline: str(f.headline, 80),
      description: str(f.description, 300),
      buttonText: str(f.buttonText, 30) || "Add to order",
      discountType: DISCOUNT_TYPES.includes(f.discountType) ? f.discountType : "PERCENTAGE",
      discountValue,
      discountCode: str(f.discountCode, 40).toUpperCase(),
      stackWithSale: !!f.stackWithSale,
      buyQty: Math.max(1, Math.min(10, Math.round(Number(f.buyQty) || 1))),
      getQty: Math.max(1, Math.min(10, Math.round(Number(f.getQty) || 1))),
      getPercent: Math.max(0, Math.min(100, Number(f.getPercent) || 0)),
      maxQuantity: f.maxQuantity == null || !(Number(f.maxQuantity) > 0) ? null : Math.min(99, Math.round(Number(f.maxQuantity))),
      offerBehavior: ["RESHOW", "FALLBACK", "NONE"].includes(f.offerBehavior) ? f.offerBehavior : "RESHOW",
      fallbackOfferId: f.offerBehavior === "FALLBACK" ? str(f.fallbackOfferId, 40) : "",
      startsAt,
      endsAt,
      scheduleTz: tz,
      countdownMinutes:
        f.countdownMinutes == null || !(Number(f.countdownMinutes) > 0) ? null : Math.min(120, Math.round(Number(f.countdownMinutes))),
      productSelection: f.productSelection === "GRID" ? "GRID" : "FIRST",
      freeShippingPick: f.freeShippingPick === "SELECTED" ? "SELECTED" : "ANY",
    },
  });
  return { ok: true, message: status === "SCHEDULED" ? "Saved. The strategy is scheduled." : "Strategy saved" };
};

/* ---------------------------------------------------------------- styles */

const STYLE = `
.pp-ed { container-type:inline-size; }
.pp-ed-grid { display:grid; gap:20px; grid-template-columns:1fr; max-width:900px; margin:0 auto; align-items:start; }
@container (inline-size > 820px) { .pp-ed-grid { grid-template-columns:minmax(0,1fr) 280px; } }
.pp-ed-aside { position:sticky; top:12px; display:flex; flex-direction:column; align-items:center; gap:10px; }
.pp-ed-h1 { margin:0; font-size:1.25rem; line-height:1.75rem; font-weight:650; }
.pp-pills { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.pp-pill { display:inline-flex; align-items:center; gap:6px; background:#f1f1f1; border-radius:8px; padding:4px 10px; font-size:13px; }
.pp-seg { display:inline-flex; gap:6px; }
.pp-seg button { all:unset; cursor:pointer; font-size:12px; font-weight:550; padding:5px 10px; border-radius:8px; border:1px solid #c9c9c9; background:#fff; }
.pp-seg button[aria-pressed="true"] { background:#303030; color:#fff; border-color:#303030; }
.pp-seg button:focus-visible { outline:2px solid #005bd3; outline-offset:2px; }
.pp-filter { border:1px solid #e3e3e3; border-radius:10px; padding:10px 12px; display:flex; flex-direction:column; gap:10px; }
.pp-filter-head { display:flex; align-items:center; gap:8px; }
.pp-filter-head .grow { flex:1; font-size:13px; font-weight:550; }
.pp-module { border:1px solid #e3e3e3; border-radius:10px; padding:12px; display:flex; gap:12px; align-items:center; background:#fff; }
.pp-module[data-over="true"] { border-color:#005bd3; box-shadow:0 0 0 1px #005bd3; }
.pp-module .grow { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; font-size:13px; }
.pp-module .grow span { color:#616161; font-size:12px; }
.pp-grip { all:unset; cursor:grab; color:#8a8a8a; padding:4px 2px; border-radius:6px; display:flex; }
.pp-grip:focus-visible { outline:2px solid #005bd3; }
.pp-dotg { width:7px; height:7px; border-radius:50%; background:#29845a; display:inline-block; margin-left:6px; vertical-align:middle; }
.pp-slider { display:flex; align-items:center; gap:12px; font-size:13px; }
.pp-slider input { flex:1; -webkit-appearance:none; appearance:none; height:4px; border-radius:2px; cursor:pointer;
  background:linear-gradient(to right, #c5280c 0 var(--fill), #e3e3e3 var(--fill) 100%); }
.pp-slider input::-webkit-slider-thumb { -webkit-appearance:none; width:14px; height:14px; border-radius:50%; background:#fff; border:1px solid #8a8a8a; box-shadow:0 1px 2px rgba(0,0,0,.2); }
.pp-slider input::-moz-range-thumb { width:14px; height:14px; border-radius:50%; background:#fff; border:1px solid #8a8a8a; }
.pp-slider input:focus-visible { outline:2px solid #005bd3; outline-offset:4px; }
.pp-slider[data-readonly="true"] input { cursor:default; }
.pp-slider[data-readonly="true"] input::-webkit-slider-thumb { display:none; }
.pp-slider[data-readonly="true"] input::-moz-range-thumb { opacity:0; }
.pp-slider strong { font-weight:500; min-width:40px; text-align:right; }
.pp-sched { display:grid; grid-template-columns:1fr 130px 1.3fr auto; gap:8px; align-items:center; }
.pp-field { position:relative; display:block; min-width:0; }
.pp-field > s-icon { position:absolute; left:9px; top:50%; transform:translateY(-50%); pointer-events:none; color:#616161; }
.pp-field > input, .pp-field > select { padding-left:32px !important; }
.pp-sched input, .pp-sched select { font:inherit; font-size:13px; height:34px; border:1px solid #8a8a8a; border-radius:8px; padding:0 8px; background:#fff; color:#303030; min-width:0; box-sizing:border-box; width:100%; }
.pp-sched input:focus-visible, .pp-sched select:focus-visible { outline:2px solid #005bd3; outline-offset:1px; }
.pp-toggle { all:unset; cursor:pointer; display:flex; align-items:center; gap:6px; justify-content:center; font-size:12px; font-weight:550; padding:6px; margin:0 auto; }
.pp-toggle:focus-visible { outline:2px solid #005bd3; border-radius:6px; }
.pp-sentence { display:grid; grid-template-columns:auto minmax(0,1fr); gap:10px 18px; align-items:center; font-size:15px; }
.pp-sentence > span { color:#303030; }
.pp-chipbtn { all:unset; box-sizing:border-box; cursor:pointer; justify-self:start; max-width:100%; display:inline-flex; align-items:center; gap:6px;
  background:#f1f1f1; border:1px solid #d4d4d4; border-radius:999px; padding:4px 12px; font-size:14.5px; font-weight:600; }
.pp-chipbtn > span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.pp-chipbtn:hover { background:#e8e8e8; }
.pp-chipbtn:focus-visible { outline:2px solid #005bd3; outline-offset:2px; }
.pp-chipbtn[data-empty="true"] { background:#fff; border-style:dashed; color:#616161; }
.pp-modicon { width:30px; height:30px; border-radius:8px; background:#eaf4ff; color:#005bd3; display:flex; align-items:center; justify-content:center; flex:none; }
/* phone preview */
.pp-tabs2 { display:flex; flex-direction:column; align-items:center; gap:4px; }
.pp-tabs2 button { all:unset; cursor:pointer; font-size:10.5px; font-weight:600; padding:3px 10px; border-radius:999px; border:1px solid #c9c9c9; background:#fff; }
.pp-tabs2 button[aria-pressed="true"] { background:#1a1a1a; color:#fff; border-color:#1a1a1a; }
.pp-tabs2 button:focus-visible { outline:2px solid #005bd3; outline-offset:2px; }
.pp-phone { width:260px; border:1px solid #d4d4d4; border-radius:22px; background:#fff; padding:10px 10px 14px; box-shadow:0 2px 6px rgba(0,0,0,.06); color:#303030; }
.pp-phone-notch { width:40px; height:4px; border-radius:2px; background:#d4d4d4; margin:0 auto 10px; }
.pp-phone-store { display:flex; gap:8px; align-items:center; font-size:12px; font-weight:600; padding-bottom:10px; border-bottom:1px solid #eee; }
.pp-phone-store i { width:14px; height:14px; border-radius:3px; background:#1a1a1a; display:inline-block; }
.pp-phone-thanks { display:flex; gap:8px; align-items:center; font-size:13px; font-weight:650; margin:12px 0 10px; }
.pp-phone-thanks i { width:18px; height:18px; border-radius:50%; background:#29845a; color:#fff; font-style:normal; display:inline-flex; align-items:center; justify-content:center; font-size:11px; }
.pp-phone h4 { margin:0; font-size:12px; }
.pp-phone p { margin:2px 0 8px; font-size:11px; color:#616161; }
.pp-pcard { border:1px solid #e3e3e3; border-radius:10px; padding:8px; display:flex; flex-direction:column; gap:6px; }
.pp-pbadge { align-self:flex-start; background:#cdfee1; color:#0c5132; font-size:10px; font-weight:650; border-radius:6px; padding:1px 6px; }
.pp-pimg { aspect-ratio:1/1; border-radius:8px; background:#f4f4f4 center/contain no-repeat; border:1px solid #eee; }
.pp-pcard b { font-size:11.5px; }
.pp-pcard small { font-size:10.5px; color:#616161; }
.pp-price { font-size:11.5px; }
.pp-price s { color:#8a8a8a; margin-right:6px; }
.pp-price em { color:#c5280c; font-style:normal; font-weight:650; }
.pp-pbtn { background:#1a1a1a; color:#fff; border-radius:8px; text-align:center; font-size:11px; font-weight:600; padding:7px; }
.pp-pgrid { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
.pp-timer { font-size:10.5px; text-align:center; color:#616161; }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .pp-pill { background:#2a2a2a; }
  :root:where(:not([data-theme="light"])) .pp-module, :root:where(:not([data-theme="light"])) .pp-seg button { background:transparent; border-color:#444; }
}
`;

/* ------------------------------------------------------------ components */

const region = (code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};
const flag = (code: string) =>
  code.length === 2 ? String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "";

function Card({
  heading,
  description,
  aside,
  children,
}: {
  heading: React.ReactNode;
  description?: React.ReactNode;
  aside?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <s-section>
      <s-stack gap="base">
        <s-stack direction="inline" justifyContent="space-between" alignItems="start" gap="base">
          <s-stack gap="small-300">
            <s-heading>{heading}</s-heading>
            {description ? <s-text color="subdued">{description}</s-text> : null}
          </s-stack>
          {aside}
        </s-stack>
        {children}
      </s-stack>
    </s-section>
  );
}

/** "00:00" … "23:30" every 30 minutes. */
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
/** "13:30" → "1:30 PM". */
const time12 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

function SentenceChip({ text, onClick, empty = false }: { text: string; onClick: () => void; empty?: boolean }) {
  return (
    <button type="button" className="pp-chipbtn" data-empty={empty} title={text} onClick={onClick}>
      <span>{text}</span>
      <s-icon type="edit" size="small" />
    </button>
  );
}

type PickedProduct = {
  id: string;
  title: string;
  images?: Array<{ originalSrc?: string; url?: string }>;
  variants?: Array<{ id?: string; price?: string }>;
};

function Preview({ f, currency, tab, setTab }: { f: StrategyForm; currency: string; tab: "pp" | "ty"; setTab: (t: "pp" | "ty") => void }) {
  const money = (n: number) => formatMoney(n, currency);
  const items = (f.productSelection === "GRID" && tab === "pp" ? f.modules.slice(0, 4) : f.modules.slice(0, 1)).map((m) => ({
    ...m,
    final: discountedPrice(m.price, f),
  }));
  const pct = f.discountType === "PERCENTAGE" ? f.discountValue : 0;
  const card = (m: (typeof items)[number] | null, small = false) => (
    <div className="pp-pcard" key={m?.productId ?? "empty"}>
      {pct > 0 ? <span className="pp-pbadge">-{Math.round(pct)}%</span> : null}
      <div className="pp-pimg" style={m?.image ? { backgroundImage: `url("${m.image}")` } : undefined} />
      <b>{m?.title || "Your product"}</b>
      {!small && f.description ? <small>{f.description}</small> : null}
      {m && m.price > 0 ? (
        <span className="pp-price">
          {m.final < m.price ? <s>{money(m.price)}</s> : null}
          <em>{money(m.final)}</em>
        </span>
      ) : null}
      <div className="pp-pbtn">+ {f.buttonText || "Add to order"}</div>
    </div>
  );

  return (
    <>
      <div className="pp-tabs2" role="group" aria-label="Preview">
        <button type="button" aria-pressed={tab === "pp"} onClick={() => setTab("pp")}>
          One-Click Upsell
        </button>
        <button type="button" aria-pressed={tab === "ty"} onClick={() => setTab("ty")}>
          Thank You Page + Order Status Page
        </button>
      </div>
      <div className="pp-phone" aria-label="Preview of what customers see">
        <div className="pp-phone-notch" />
        <div className="pp-phone-store">
          <i /> My Store
        </div>
        <div className="pp-phone-thanks">
          <i>✓</i> Thank you, Taylor!
        </div>
        <h4>{f.headline || "Before you go..."}</h4>
        <p>{tab === "pp" ? "Add these items to your order" : "Add more to the order you just placed"}</p>
        {f.countdownMinutes && tab === "pp" ? <div className="pp-timer">Offer ends in {f.countdownMinutes}:00</div> : null}
        {items.length > 1 ? <div className="pp-pgrid">{items.map((m) => card(m, true))}</div> : card(items[0] ?? null)}
      </div>
      <s-text color="subdued">Preview - {tab === "pp" ? "one-click post-purchase" : "thank you and order status pages"}</s-text>
    </>
  );
}

/* ---------------------------------------------------------------- editor */

export default function StrategyEditor() {
  const d = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const submit = useSubmit();
  const shopify = useAppBridge();
  const [f, setF] = useState<StrategyForm>(d.form);
  const [tab, setTab] = useState<"pp" | "ty">("pp");
  const [whoOpen, setWhoOpen] = useState(true);
  const [collapsed, setCollapsed] = useState<number[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(true);
  const [showGlobal, setShowGlobal] = useState(true);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [marketDraft, setMarketDraft] = useState<string[]>([]);
  const [placementDraft, setPlacementDraft] = useState<Placement[]>([]);
  const [marketSearch, setMarketSearch] = useState("");
  const [audienceDraft, setAudienceDraft] = useState<"ALL" | "SPEND">("ALL");
  const [spendDraft, setSpendDraft] = useState("");
  const hidden = useRef<HTMLInputElement>(null);
  const first = useRef(true);

  const set = <K extends keyof StrategyForm>(k: K, v: StrategyForm[K]) => setF((p) => ({ ...p, [k]: v }));
  const value = JSON.stringify(f);

  // State lives in React; tell the save bar the form changed.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    hidden.current?.dispatchEvent(new Event("change", { bubbles: true }));
  }, [value]);
  useEffect(() => {
    if (result?.message) shopify.toast.show(result.message, { isError: !result.ok });
  }, [result, shopify]);
  // After a save the loader returns the stored values (e.g. status may become Scheduled).
  const loaded = JSON.stringify(d.form);
  const lastLoaded = useRef(loaded);
  useEffect(() => {
    if (loaded !== lastLoaded.current) {
      lastLoaded.current = loaded;
      first.current = true;
      setF(d.form);
    }
  }, [loaded, d.form]);

  const money = (n: number) => formatMoney(n, d.currency);
  const open = (id: string) => (document.getElementById(id) as (HTMLElement & { showOverlay?: () => void }) | null)?.showOverlay?.();
  const close = (id: string) => (document.getElementById(id) as (HTMLElement & { hideOverlay?: () => void }) | null)?.hideOverlay?.();
  const groupOn = (g: (typeof PLACEMENT_GROUPS)[number], list: Placement[]) => g.values.every((v) => list.includes(v));

  async function pickProducts(replaceIndex?: number) {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: replaceIndex === undefined,
      filter: { variants: false },
      action: "select",
    })) as unknown as PickedProduct[] | undefined;
    if (!selected?.length) return;
    const picked: OfferModule[] = selected.map((p) => ({
      productId: p.id,
      variantId: p.variants?.[0]?.id ?? "",
      title: p.title,
      image: p.images?.[0]?.originalSrc || p.images?.[0]?.url || null,
      price: Number(p.variants?.[0]?.price ?? 0),
    }));
    setF((prev) => {
      const modules =
        replaceIndex === undefined
          ? [...prev.modules, ...picked.filter((m) => !prev.modules.some((x) => x.productId === m.productId))]
          : prev.modules.map((m, i) => (i === replaceIndex ? picked[0] : m));
      const title = prev.title && prev.title !== "Untitled Strategy" ? prev.title : `${modules[0]?.title ?? "Untitled"} upsell`;
      return { ...prev, modules, title };
    });
  }

  function moveModule(from: number, to: number) {
    if (to < 0 || to >= f.modules.length || from === to) return;
    const next = [...f.modules];
    const [m] = next.splice(from, 1);
    next.splice(to, 0, m);
    set("modules", next);
  }

  function addCondition(type: Condition["type"]) {
    const c: Condition =
      type === "ORDER_TOTAL" ? { type, op: "GTE", amount: 0, group: 1 } : { type, ids: [], titles: [], group: 1 };
    setF((p) => ({ ...p, audience: "FILTER", conditions: [...p.conditions, c] }));
  }
  const setCondition = (i: number, c: Condition) => set("conditions", f.conditions.map((x, j) => (j === i ? c : x)));

  async function pickConditionProducts(i: number) {
    const c = f.conditions[i];
    if (c.type !== "PRODUCTS") return;
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: false },
      selectionIds: c.ids.map((id) => ({ id })),
    })) as unknown as PickedProduct[] | undefined;
    if (selected) setCondition(i, { ...c, ids: selected.map((p) => p.id), titles: selected.map((p) => p.title) });
  }

  // "Before you publish" checks.
  const issues: string[] = [];
  if (!f.modules.length) issues.push("Add a product under What to offer.");
  if (!f.placements.length) issues.push("Pick at least one placement.");
  if (f.audience === "FILTER" && !f.conditions.length) issues.push("Add a filter, or show it to all customers.");
  if (f.status === "SCHEDULED" && !f.startDate) issues.push("Set when the strategy goes live.");
  const onlyLater = f.placements.length > 0 && !f.placements.includes("POST_PURCHASE");

  const pct = f.discountType === "PERCENTAGE" ? f.discountValue : 0;
  const placementWords: Record<Placement, string> = {
    POST_PURCHASE: "the one-click upsell",
    THANK_YOU: "the thank-you page",
    ORDER_STATUS: "the order-status page",
    CHECKOUT: "the checkout",
  };
  const placementList = PLACEMENTS.filter((p) => f.placements.includes(p)).map((p) => placementWords[p]);
  const sentencePlacements = !placementList.length
    ? "choose where"
    : placementList.length === 1
      ? placementList[0]
      : `${placementList.slice(0, -1).join(", ")} and ${placementList[placementList.length - 1]}`;
  // One "order total at least" filter can be edited right in the sentence.
  const simpleSpend =
    f.audience === "FILTER" && f.conditions.length === 1 && f.conditions[0].type === "ORDER_TOTAL" ? f.conditions[0] : null;
  const audienceText =
    f.audience === "ALL" || !f.conditions.length
      ? "all customers"
      : simpleSpend
        ? `customers who spend ${simpleSpend.op === "GTE" ? "over" : "under"} ${simpleSpend.amount}`
        : f.conditions.length === 1 && f.conditions[0].type === "PRODUCTS"
          ? "customers who bought selected products"
          : `customers matching ${f.conditions.length} filters`;
  const zones = (() => {
    try {
      const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
      return [...new Set([d.shopTz, f.tz, ...all])];
    } catch {
      return [d.shopTz, f.tz];
    }
  })();

  const globalFetcher = useFetcher<typeof action>();
  useEffect(() => {
    if (globalFetcher.data?.message) shopify.toast.show(globalFetcher.data.message, { isError: !globalFetcher.data.ok });
  }, [globalFetcher.data, shopify]);
  const saveGlobal = (intent: string, v: string) => globalFetcher.submit({ intent, value: v }, { method: "post" });
  const [globalDraft, setGlobalDraft] = useState(d.globals.globalDiscount == null ? "" : String(d.globals.globalDiscount));
  const [pdDraft, setPdDraft] = useState<ProductDiscount[]>(d.globals.productDiscounts);

  async function hideProducts() {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: false },
      selectionIds: d.globals.hidden.map((p) => ({ id: p.id })),
    })) as unknown as PickedProduct[] | undefined;
    if (selected) saveGlobal("hiddenProducts", JSON.stringify(selected.map((p) => ({ id: p.id, title: p.title })) satisfies ExcludedProduct[]));
  }
  async function addProductDiscounts() {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: false },
      selectionIds: pdDraft.map((p) => ({ id: p.id })),
    })) as unknown as PickedProduct[] | undefined;
    if (selected)
      setPdDraft(selected.map((p) => pdDraft.find((x) => x.id === p.id) ?? { id: p.id, title: p.title, percent: 10 }));
  }

  return (
    <s-page inlineSize="large">
      <style>{STYLE}</style>
      <s-link slot="breadcrumb-actions" href="/app/strategies">
        Strategies
      </s-link>
      <s-button slot="secondary-actions" tone="critical" onClick={() => submit({ intent: "delete" }, { method: "post" })}>
        Delete strategy
      </s-button>

      <Form method="post" data-save-bar data-discard-confirmation onReset={() => setF(d.form)}>
        <input type="hidden" name="data" value={value} ref={hidden} />
        <div className="pp-ed">
          <div className="pp-ed-grid">
            <s-stack gap="base">
              {d.splitTest ? (
                <s-banner tone="info" heading={`Variant B of split test "${d.splitTest.name}"`}>
                  <s-stack gap="small-200">
                    <s-text>
                      {d.splitTest.status === "RUNNING"
                        ? "The test is running: changes here apply to the Variant B orders right away. Keep it as a draft - the test decides who sees it."
                        : "Change what you want to test, save, then go back to the test to launch it. Keep it as a draft - the test decides who sees it."}
                    </s-text>
                    <s-stack direction="inline">
                      <s-button href={`/app/split-tests/${d.splitTest.id}`}>Back to the split test</s-button>
                    </s-stack>
                  </s-stack>
                </s-banner>
              ) : null}
              {/* Header */}
              <s-stack direction="inline" gap="small" alignItems="start">
                <s-button variant="tertiary" icon="arrow-left" href="/app/strategies" accessibilityLabel="Back to strategies" />
                <s-stack gap="small-300">
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <h1 className="pp-ed-h1">{f.title || "Untitled Strategy"}</h1>
                    <s-badge tone={f.status === "ACTIVE" ? "success" : f.status === "SCHEDULED" ? "info" : undefined}>
                      {STATUS_LABEL[f.status]}
                    </s-badge>
                  </s-stack>
                  <s-text color="subdued">Product recommendation strategy</s-text>
                </s-stack>
              </s-stack>

              <Card heading="Markets" description="Which markets should see this offer?">
                <div className="pp-pills">
                  <s-button
                    icon="edit"
                    onClick={() => {
                      setMarketDraft(f.markets);
                      setMarketSearch("");
                      open("markets-modal");
                    }}
                  >
                    Edit markets
                  </s-button>
                  {f.markets.length ? (
                    <>
                      {f.markets.map((m) => (
                        <span className="pp-pill" key={m}>
                          {flag(m)} {region(m)}
                        </span>
                      ))}
                      <s-button variant="tertiary" onClick={() => set("markets", [])}>
                        Clear
                      </s-button>
                    </>
                  ) : (
                    <span className="pp-pill">All markets</span>
                  )}
                </div>
              </Card>

              <Card heading="Placement" description="Where should this offer be shown?">
                <div className="pp-pills">
                  <s-button
                    icon="edit"
                    onClick={() => {
                      setPlacementDraft(f.placements);
                      open("placements-modal");
                    }}
                  >
                    Edit placements
                  </s-button>
                  {PLACEMENT_GROUPS.filter((g) => groupOn(g, f.placements)).map((g) => (
                    <span className="pp-pill" key={g.key}>
                      {g.label}
                    </span>
                  ))}
                  {!f.placements.length ? <s-text color="subdued">None yet</s-text> : null}
                </div>
              </Card>

              <Card
                heading="How do you want to build this?"
                description="Switch anytime - your setup is kept."
                aside={
                  <div className="pp-seg" role="group" aria-label="Builder">
                    <button type="button" aria-pressed={f.buildMode === "ADVANCED"} onClick={() => set("buildMode", "ADVANCED")}>
                      Advanced builder
                    </button>
                    <button type="button" aria-pressed={f.buildMode === "GUIDED"} onClick={() => set("buildMode", "GUIDED")}>
                      Guided sentence
                    </button>
                  </div>
                }
              />

              <Card heading="Upsell Strategy Name" description="Not shown to customers. Use a descriptive name to identify this strategy." aside={<s-badge>Internal use only</s-badge>}>
                <s-grid gridTemplateColumns="1fr 150px" gap="small" alignItems="end">
                  <s-text-field label="Internal Name" value={f.title} onInput={(e) => set("title", e.currentTarget.value)} />
                  <s-select label="Status" labelAccessibilityVisibility="exclusive" value={f.status} onChange={(e) => set("status", e.currentTarget.value as Status)}>
                    {STATUSES.map((s) => (
                      <s-option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </s-option>
                    ))}
                  </s-select>
                </s-grid>
              </Card>

              {f.buildMode === "GUIDED" ? (
                <s-section>
                  <s-stack gap="base">
                    <div className="pp-sentence">
                      <span>On</span>
                      <SentenceChip
                        text={sentencePlacements}
                        empty={!f.placements.length}
                        onClick={() => {
                          setPlacementDraft(f.placements);
                          open("placements-modal");
                        }}
                      />
                      <span>offer</span>
                      <SentenceChip
                        text={f.modules[0]?.title ?? "choose a product"}
                        empty={!f.modules.length}
                        onClick={() => (f.modules.length ? pickProducts(0) : pickProducts())}
                      />
                      <span>to</span>
                      <SentenceChip
                        text={audienceText}
                        onClick={() => {
                          setSpendDraft(simpleSpend ? String(simpleSpend.amount) : "");
                          setAudienceDraft(f.audience === "FILTER" && f.conditions.length ? "SPEND" : "ALL");
                          open("audience-modal");
                        }}
                      />
                      <span>at</span>
                      <SentenceChip
                        text={discountSummary(f, money)}
                        empty={f.discountType !== "BUY_X_GET_Y" && !(f.discountValue > 0)}
                        onClick={() => open("strategy-discount-modal")}
                      />
                    </div>
                    <s-text color="subdued">Click any highlighted field to set it up - the sentence updates as you build.</s-text>
                  </s-stack>
                </s-section>
              ) : (
                <>
                  {/* Who should see this upsell */}
                  <s-section>
                    <s-stack gap="base">
                      <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                        <s-stack direction="inline" gap="small-200" alignItems="center">
                          <s-heading>Who should see this upsell?</s-heading>
                          <s-tooltip id="who-tip">Filters use the order the customer just placed.</s-tooltip>
                          <s-icon type="info" interestFor="who-tip" />
                        </s-stack>
                        <s-button
                          variant="tertiary"
                          icon={whoOpen ? "chevron-up" : "chevron-down"}
                          accessibilityLabel={whoOpen ? "Collapse" : "Expand"}
                          onClick={() => setWhoOpen((v) => !v)}
                        />
                      </s-stack>
                      {whoOpen ? (
                        <>
                          <s-text color="subdued">Set conditions to control which customers are eligible for this upsell.</s-text>
                          <s-choice-list
                            label="Audience"
                            labelAccessibilityVisibility="exclusive"
                            values={[f.audience]}
                            onChange={(e) => set("audience", ((e.currentTarget as unknown as { values: string[] }).values[0] ?? "ALL") as "ALL" | "FILTER")}
                          >
                            <s-choice value="ALL">
                              Show to all customers <s-badge>Recommended</s-badge>
                              <s-text slot="details">Every customer who reaches this surface will see the offer.</s-text>
                            </s-choice>
                            <s-choice value="FILTER">
                              Filter to specific customers
                              <s-text slot="details">Only customers who match the filters below will see this offer.</s-text>
                            </s-choice>
                          </s-choice-list>
                          {f.audience === "FILTER" ? (
                            <s-stack gap="small">
                              <s-stack direction="inline">
                                <s-button variant="primary" icon="plus" commandFor="filter-menu">
                                  Add filter
                                </s-button>
                                <s-menu id="filter-menu" accessibilityLabel="Filters">
                                  <s-button onClick={() => addCondition("ORDER_TOTAL")}>Order Total</s-button>
                                  <s-button onClick={() => addCondition("PRODUCTS")}>Products in order</s-button>
                                </s-menu>
                              </s-stack>
                              {f.conditions.map((c, i) => {
                                const isOpen = !collapsed.includes(i);
                                return (
                                  <div className="pp-filter" key={i}>
                                    <div className="pp-filter-head">
                                      <s-button
                                        variant="tertiary"
                                        icon={isOpen ? "chevron-up" : "chevron-down"}
                                        accessibilityLabel={isOpen ? "Collapse filter" : "Expand filter"}
                                        onClick={() => setCollapsed((x) => (isOpen ? [...x, i] : x.filter((y) => y !== i)))}
                                      />
                                      <span className="grow">{c.type === "ORDER_TOTAL" ? "Order Total" : "Products in order"}</span>
                                      <s-select
                                        label="Group"
                                        labelAccessibilityVisibility="exclusive"
                                        value={String(c.group)}
                                        onChange={(e) => setCondition(i, { ...c, group: Number(e.currentTarget.value) })}
                                      >
                                        {[1, 2, 3].map((g) => (
                                          <s-option key={g} value={String(g)}>
                                            Group {g}
                                          </s-option>
                                        ))}
                                      </s-select>
                                      <s-button
                                        variant="tertiary"
                                        icon="delete"
                                        accessibilityLabel="Remove filter"
                                        onClick={() => set("conditions", f.conditions.filter((_, j) => j !== i))}
                                      />
                                    </div>
                                    {isOpen && c.type === "ORDER_TOTAL" ? (
                                      <>
                                        <s-text color="subdued">Rule is met when the order total matches the condition.</s-text>
                                        <s-select
                                          label="Condition"
                                          labelAccessibilityVisibility="exclusive"
                                          value={c.op}
                                          onChange={(e) => setCondition(i, { ...c, op: e.currentTarget.value === "LTE" ? "LTE" : "GTE" })}
                                        >
                                          <s-option value="GTE">at least (≥)</s-option>
                                          <s-option value="LTE">at most (≤)</s-option>
                                        </s-select>
                                        <s-number-field
                                          label="Amount (shop currency)"
                                          min={0}
                                          value={String(c.amount)}
                                          onInput={(e) => setCondition(i, { ...c, amount: Math.max(0, Number(e.currentTarget.value) || 0) })}
                                        />
                                      </>
                                    ) : null}
                                    {isOpen && c.type === "PRODUCTS" ? (
                                      <>
                                        <s-text color="subdued">Rule is met when the order contains at least one of these products.</s-text>
                                        {c.titles.length ? (
                                          <div className="pp-pills">
                                            {c.titles.map((t, j) => (
                                              <span className="pp-pill" key={c.ids[j] ?? t}>
                                                {t}
                                              </span>
                                            ))}
                                          </div>
                                        ) : null}
                                        <s-stack direction="inline">
                                          <s-button onClick={() => pickConditionProducts(i)}>{c.ids.length ? "Edit products" : "Choose products"}</s-button>
                                        </s-stack>
                                      </>
                                    ) : null}
                                  </div>
                                );
                              })}
                              {f.conditions.length > 1 ? (
                                <s-text color="subdued">Filters in the same group must all match; any one group matching is enough.</s-text>
                              ) : null}
                            </s-stack>
                          ) : null}
                        </>
                      ) : null}
                    </s-stack>
                  </s-section>

                  {/* What to offer */}
                  <s-section>
                    <s-stack gap="base">
                      <s-stack gap="small-300">
                        <s-stack direction="inline" gap="small-200" alignItems="center">
                          <s-heading>What to offer</s-heading>
                          <s-tooltip id="offer-tip">The first product that isn&apos;t already in the order is offered.</s-tooltip>
                          <s-icon type="info" interestFor="offer-tip" />
                        </s-stack>
                        <s-text color="subdued">
                          Select which products will be recommended to customers when this strategy applies. The order here
                          determines which product is shown first in checkout-drag to reorder.
                        </s-text>
                      </s-stack>
                      <s-stack direction="inline">
                        <s-button variant="primary" icon="plus" commandFor="module-menu">
                          Add module
                        </s-button>
                        <s-menu id="module-menu" accessibilityLabel="Modules">
                          <s-button onClick={() => pickProducts()}>Single Product Upsell</s-button>
                        </s-menu>
                      </s-stack>
                      {f.modules.map((m, i) => (
                        <div
                          key={m.productId}
                          className="pp-module"
                          data-over={dragOver === i && dragFrom !== i}
                          draggable
                          onDragStart={() => setDragFrom(i)}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOver(i);
                          }}
                          onDragEnd={() => {
                            setDragFrom(null);
                            setDragOver(null);
                          }}
                          onDrop={() => {
                            if (dragFrom !== null) moveModule(dragFrom, i);
                            setDragFrom(null);
                            setDragOver(null);
                          }}
                        >
                          <button
                            type="button"
                            className="pp-grip"
                            aria-label={`Move ${m.title}. Use the up and down arrow keys.`}
                            onKeyDown={(e) => {
                              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                                e.preventDefault();
                                moveModule(i, e.key === "ArrowUp" ? i - 1 : i + 1);
                              }
                            }}
                          >
                            <s-icon type="drag-handle" />
                          </button>
                          <span className="pp-modicon" aria-hidden="true">
                            <s-icon type="discount" />
                          </span>
                          <div className="grow">
                            <b>
                              Single Product Upsell
                              <span className="pp-dotg" aria-hidden="true" />
                            </b>
                            <span title={m.title}>Show a specific product as an upsell offer.</span>
                          </div>
                          <s-button onClick={() => open(`configure-${i}`)}>Configure</s-button>
                          <s-button
                            variant="tertiary"
                            icon="delete"
                            accessibilityLabel={`Remove ${m.title}`}
                            onClick={() => set("modules", f.modules.filter((_, j) => j !== i))}
                          />
                          <s-modal id={`configure-${i}`} heading="Single Product Upsell">
                            <s-stack gap="base">
                              <s-stack direction="inline" gap="base" alignItems="center">
                                {m.image ? <s-thumbnail src={m.image} alt="" size="base" /> : null}
                                <s-stack gap="none">
                                  <s-text type="strong">{m.title}</s-text>
                                  {m.price ? <s-text color="subdued">{money(m.price)}</s-text> : null}
                                </s-stack>
                              </s-stack>
                              <s-stack direction="inline">
                                <s-button onClick={() => pickProducts(i)}>Change product</s-button>
                              </s-stack>
                              <s-divider />
                              <s-text color="subdued">Texts for this strategy</s-text>
                              <s-text-field label="Headline" value={f.headline} maxLength={80} onInput={(e) => set("headline", e.currentTarget.value)} />
                              <s-text-area label="Description" rows={2} value={f.description} maxLength={300} onInput={(e) => set("description", e.currentTarget.value)} />
                              <s-text-field label="Button text" value={f.buttonText} maxLength={30} onInput={(e) => set("buttonText", e.currentTarget.value)} />
                            </s-stack>
                            <s-button slot="primary-action" commandFor={`configure-${i}`} command="--hide">
                              Done
                            </s-button>
                          </s-modal>
                        </div>
                      ))}
                      {!f.modules.length ? <s-text color="subdued">No products yet. Add a module to choose what to offer.</s-text> : null}
                    </s-stack>
                  </s-section>

                  {/* Discount */}
                  <Card heading="Strategy Discount" description="Offer a unique discount if customers add products from this strategy.">
                    {f.discountType === "PERCENTAGE" ? (
                      <s-stack gap="small-300">
                        <s-text type="strong">Discount percentage</s-text>
                        <div className="pp-slider" data-readonly="true">
                          <span>%</span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            disabled
                            aria-label="Discount percentage"
                            value={f.discountValue}
                            style={{ "--fill": `${f.discountValue}%` } as React.CSSProperties}
                            readOnly
                          />
                          <strong>{f.discountValue}%</strong>
                        </div>
                      </s-stack>
                    ) : (
                      <s-stack gap="small-300">
                        <s-text type="strong">Discount</s-text>
                        <s-text>{discountSummary(f, money)}</s-text>
                      </s-stack>
                    )}
                    <s-text-field
                      label="Discount code"
                      icon="discount"
                      readOnly
                      value={f.discountCode}
                      placeholder="No code"
                      details="The discount name customers will see in their cart"
                    />
                    <s-stack direction="inline" gap="small">
                      <s-button onClick={() => open("strategy-discount-modal")}>Edit discount</s-button>
                      <s-button variant="tertiary" onClick={() => setF((p) => ({ ...p, discountValue: 0, discountCode: "" }))}>
                        Remove discount
                      </s-button>
                    </s-stack>
                  </Card>

                  <Card heading="Quantity Limits" description="Limit how many discounted products customers can add from this strategy.">
                    <s-number-field
                      label="Maximum quantity per order"
                      min={1}
                      max={99}
                      value={f.maxQuantity == null ? "" : String(f.maxQuantity)}
                      placeholder="No limit"
                      onInput={(e) => {
                        const n = Math.round(Number(e.currentTarget.value));
                        set("maxQuantity", n > 0 ? n : null);
                      }}
                    />
                    <s-text color="subdued">
                      {f.maxQuantity
                        ? `Customers can add up to ${f.maxQuantity} ${f.maxQuantity === 1 ? "product" : "products"} from this strategy${pct ? ` with the ${pct}% discount` : ""}.`
                        : "No limit."}
                    </s-text>
                    {f.maxQuantity != null ? (
                      <s-stack direction="inline">
                        <s-button variant="tertiary" onClick={() => set("maxQuantity", null)}>
                          Remove quantity limit
                        </s-button>
                      </s-stack>
                    ) : null}
                  </Card>

                  <Card
                    heading={
                      <>
                        Product Offer Behavior{" "}
                        <s-tooltip id="behavior-tip">What a customer sees once every product here has been offered.</s-tooltip>
                        <s-icon type="info" interestFor="behavior-tip" size="small" />
                      </>
                    }
                    description="Define what happens after showing all products in this strategy.">
                    <s-choice-list
                      label="Behavior"
                      labelAccessibilityVisibility="exclusive"
                      values={[f.offerBehavior]}
                      onChange={(e) => set("offerBehavior", ((e.currentTarget as unknown as { values: string[] }).values[0] ?? "RESHOW") as StrategyForm["offerBehavior"])}
                    >
                      <s-choice value="RESHOW">
                        Re-show products <s-badge>Recommended</s-badge>
                        <s-text slot="details">Continue showing products after all products have been shown once.</s-text>
                      </s-choice>
                      <s-choice value="FALLBACK">
                        Use fallback strategy
                        <s-text slot="details">Use fallback strategy products after all products have been shown once.</s-text>
                      </s-choice>
                      <s-choice value="NONE">
                        Don&apos;t show any
                        <s-text slot="details">After all products have been shown once, don&apos;t show any offers.</s-text>
                      </s-choice>
                    </s-choice-list>
                    {f.offerBehavior === "FALLBACK" ? (
                      <s-select label="Fallback strategy" value={f.fallbackOfferId} onChange={(e) => set("fallbackOfferId", e.currentTarget.value)}>
                        <s-option value="">Choose a strategy</s-option>
                        {d.others.map((o) => (
                          <s-option key={o.id} value={o.id}>
                            {o.title}
                          </s-option>
                        ))}
                      </s-select>
                    ) : null}
                  </Card>
                </>
              )}

              {/* Before you publish */}
              <s-section>
                <s-stack gap="small">
                  <s-text type="strong">Before you publish</s-text>
                  {issues.length ? (
                    issues.map((i) => (
                      <s-stack direction="inline" gap="small" alignItems="center" key={i}>
                        <s-badge tone="warning">To do</s-badge>
                        <s-text>{i}</s-text>
                      </s-stack>
                    ))
                  ) : (
                    <s-stack direction="inline" gap="small" alignItems="center">
                      <s-badge tone="success">Ready</s-badge>
                      <s-text>
                        {onlyLater
                          ? "Saved for later: today only the One-Click Upsell placement shows strategies."
                          : "This strategy will show on your selected placements."}
                      </s-text>
                    </s-stack>
                  )}
                </s-stack>
              </s-section>

              {/* Schedule */}
              <Card heading="Schedule" description="Leave these empty to go live as soon as you save.">
                {(
                  [
                    { label: "Goes live", date: "startDate", time: "startTime", required: f.status === "SCHEDULED" },
                    { label: "Turns off", date: "endDate", time: "endTime", required: false },
                  ] as const
                ).map((row) => (
                  <s-stack gap="small-300" key={row.label}>
                    <s-text type="strong">
                      {row.label}
                      {row.required ? <span style={{ color: "#c5280c" }}> *</span> : null}
                    </s-text>
                    <div className="pp-sched">
                      <span className="pp-field">
                        <s-icon type="calendar" size="small" />
                        <input type="date" aria-label={`${row.label} date`} value={f[row.date]} onChange={(e) => set(row.date, e.target.value)} />
                      </span>
                      <span className="pp-field">
                        <s-icon type="clock" size="small" />
                        <select aria-label={`${row.label} time`} value={f[row.time]} onChange={(e) => set(row.time, e.target.value)}>
                          <option value="">--:--</option>
                          {(TIMES.includes(f[row.time]) || !f[row.time] ? TIMES : [...TIMES, f[row.time]].sort()).map((t) => (
                            <option key={t} value={t}>
                              {time12(t)}
                            </option>
                          ))}
                        </select>
                      </span>
                      <select aria-label="Time zone" value={f.tz} onChange={(e) => set("tz", e.target.value)}>
                        {zones.map((z) => (
                          <option key={z} value={z}>
                            {z === f.tz || z === d.shopTz ? zoneLabel(z) : z}
                          </option>
                        ))}
                      </select>
                      <s-button
                        variant="tertiary"
                        icon="x"
                        accessibilityLabel={`Clear ${row.label}`}
                        onClick={() => setF((p) => ({ ...p, [row.date]: "", [row.time]: "" }))}
                      />
                    </div>
                  </s-stack>
                ))}
                <s-text color="subdued">
                  Saving with a future go-live time sets the strategy to Scheduled - it won&apos;t show offers until then. When
                  the end time passes, it&apos;s paused automatically (reactivate or reschedule any time).
                </s-text>
              </Card>

              <button type="button" className="pp-toggle" aria-expanded={showAdvanced} onClick={() => setShowAdvanced((v) => !v)}>
                <s-icon type={showAdvanced ? "chevron-up" : "chevron-down"} size="small" />
                {showAdvanced ? "Hide" : "Show"} Advanced Strategy Settings
              </button>
              <s-stack alignItems="center">
                <s-text color="subdued">These advanced settings let you further customize the strategy.</s-text>
              </s-stack>

              {showAdvanced ? (
                <Card heading="One-Click Upsell Settings" description="Customize the appearance and behavior of your one-click upsell offers">
                  <s-divider />
                  <s-number-field
                    label="Countdown Timer: limited time offer duration (minutes)"
                    min={0}
                    max={120}
                    value={f.countdownMinutes == null ? "" : String(f.countdownMinutes)}
                    placeholder="No timer"
                    onInput={(e) => {
                      const n = Math.round(Number(e.currentTarget.value));
                      set("countdownMinutes", n > 0 ? n : null);
                    }}
                  />
                  <s-choice-list
                    label="Product Selection"
                    values={[f.productSelection]}
                    onChange={(e) => set("productSelection", ((e.currentTarget as unknown as { values: string[] }).values[0] === "GRID" ? "GRID" : "FIRST"))}
                  >
                    <s-choice value="FIRST">
                      Highlight the first offer (Recommended)
                      <s-text slot="details">Customers can only add one product at a time</s-text>
                    </s-choice>
                    <s-choice value="GRID">
                      Show all products in a grid
                      <s-text slot="details">Customers can add multiple products and adjust quantities</s-text>
                    </s-choice>
                  </s-choice-list>
                  <s-divider />
                  <s-choice-list
                    label="Free Shipping Product Selection"
                    values={[f.freeShippingPick]}
                    onChange={(e) =>
                      set("freeShippingPick", (e.currentTarget as unknown as { values: string[] }).values[0] === "SELECTED" ? "SELECTED" : "ANY")
                    }
                  >
                    <s-choice value="SELECTED">
                      Only selected products
                      <s-text slot="details">Only show products you have explicitly configured in modules</s-text>
                    </s-choice>
                    <s-choice value="ANY">
                      Any product (Recommended)
                      <s-text slot="details">Automatically find the best product to fill the remaining amount for free shipping</s-text>
                    </s-choice>
                  </s-choice-list>
                </Card>
              ) : null}

              <button type="button" className="pp-toggle" aria-expanded={showGlobal} onClick={() => setShowGlobal((v) => !v)}>
                <s-icon type={showGlobal ? "chevron-up" : "chevron-down"} size="small" />
                {showGlobal ? "Hide" : "Show"} Global Settings
              </button>
              <s-stack alignItems="center">
                <s-text color="subdued">These settings apply across all strategies. You only need to configure them once.</s-text>
              </s-stack>

              {showGlobal ? (
                <>
                  <Card heading="Post-Purchase Discounts" description="Set up discounts that will be applied to products when customers add them to their orders.">
                    <s-stack direction="inline" gap="small">
                      <s-button variant="primary" icon="discount" commandFor="global-discount-modal">
                        Set global discount
                      </s-button>
                      <s-button variant="tertiary" commandFor="product-discounts-modal">
                        Manage specific products
                      </s-button>
                    </s-stack>
                    <s-text color="subdued">
                      {d.globals.productDiscounts.length
                        ? `${d.globals.productDiscounts.length} product-specific ${d.globals.productDiscounts.length === 1 ? "discount" : "discounts"} configured`
                        : "No product-specific discounts configured"}
                    </s-text>
                    <s-text color="subdued">Current global discount: {d.globals.globalDiscount ? `${d.globals.globalDiscount}%` : "-"}</s-text>
                  </Card>

                  <Card heading="Hidden Products" description="Identify any products that should never be available for upselling.">
                    <s-stack direction="inline">
                      <s-button variant="primary" icon="hide" onClick={hideProducts}>
                        Hide products
                      </s-button>
                    </s-stack>
                    <s-text color="subdued">
                      {d.globals.hidden.length} {d.globals.hidden.length === 1 ? "product" : "products"} currently hidden from being upsold
                    </s-text>
                  </Card>
                </>
              ) : null}
            </s-stack>

            <aside className="pp-ed-aside">
              <Preview f={f} currency={d.currency} tab={tab} setTab={setTab} />
            </aside>
          </div>
        </div>
      </Form>

      {/* Guided sentence: audience */}
      <s-modal id="audience-modal" heading="Who should see this upsell?">
        <s-stack gap="base">
          {f.audience === "FILTER" && f.conditions.length && !simpleSpend ? (
            <s-banner tone="info">
              This strategy uses {f.conditions.length} filters. Edit them in the Advanced builder, or pick an option below
              to replace them.
            </s-banner>
          ) : null}
          <s-choice-list
            label="Audience"
            labelAccessibilityVisibility="exclusive"
            values={[audienceDraft]}
            onChange={(e) => setAudienceDraft((e.currentTarget as unknown as { values: string[] }).values[0] === "SPEND" ? "SPEND" : "ALL")}
          >
            <s-choice value="ALL">All customers</s-choice>
            <s-choice value="SPEND">Customers who spend over an amount</s-choice>
          </s-choice-list>
          {audienceDraft === "SPEND" ? (
            <s-number-field label={`Order total at least (${d.currency})`} min={0} value={spendDraft} onInput={(e) => setSpendDraft(e.currentTarget.value)} />
          ) : null}
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            if (audienceDraft === "ALL") setF((p) => ({ ...p, audience: "ALL", conditions: [] }));
            else
              setF((p) => ({
                ...p,
                audience: "FILTER",
                conditions: [{ type: "ORDER_TOTAL", op: "GTE", amount: Math.max(0, Number(spendDraft) || 0), group: 1 }],
              }));
            close("audience-modal");
          }}
        >
          Apply
        </s-button>
        <s-button slot="secondary-actions" commandFor="audience-modal" command="--hide">
          Cancel
        </s-button>
      </s-modal>

      {/* Strategy discount (Edit discount / guided "at") */}
      <s-modal id="strategy-discount-modal" heading="Strategy Discount">
        <s-stack gap="base">
          <s-choice-list
            label="Discount type"
            labelAccessibilityVisibility="exclusive"
            values={[f.discountType]}
            onChange={(e) => {
              const t = (e.currentTarget as unknown as { values: string[] }).values[0] ?? "PERCENTAGE";
              setF((p) => ({ ...p, discountType: t, discountValue: t === p.discountType ? p.discountValue : 0 }));
            }}
          >
            <s-choice value="PERCENTAGE">Percentage off</s-choice>
            {f.discountType === "FIXED_AMOUNT" ? <s-choice value="FIXED_AMOUNT">Amount off</s-choice> : null}
            <s-choice value="SET_PRICE">Set price</s-choice>
            <s-choice value="BUY_X_GET_Y">Buy X, get Y</s-choice>
          </s-choice-list>

          {f.discountType === "PERCENTAGE" ? (
            <s-number-field
              label="Discount percentage"
              prefix="%"
              min={0}
              max={100}
              value={String(f.discountValue)}
              onInput={(e) => set("discountValue", Math.max(0, Math.min(100, Number(e.currentTarget.value) || 0)))}
            />
          ) : null}
          {f.discountType === "FIXED_AMOUNT" ? (
            <s-money-field
              label="Amount off"
              min={0}
              value={String(f.discountValue)}
              onInput={(e) => set("discountValue", Math.max(0, Number(e.currentTarget.value) || 0))}
            />
          ) : null}
          {f.discountType === "SET_PRICE" ? (
            <s-money-field
              label={`Price customers pay (${d.currency})`}
              min={0}
              value={String(f.discountValue)}
              details="If the product already costs less, the lower price is used."
              onInput={(e) => set("discountValue", Math.max(0, Number(e.currentTarget.value) || 0))}
            />
          ) : null}
          {f.discountType === "BUY_X_GET_Y" ? (
            <s-grid gridTemplateColumns="1fr 1fr 1fr" gap="small">
              <s-number-field label="Buy" min={1} max={10} value={String(f.buyQty)} onInput={(e) => set("buyQty", Math.max(1, Math.round(Number(e.currentTarget.value) || 1)))} />
              <s-number-field label="Get" min={1} max={10} value={String(f.getQty)} onInput={(e) => set("getQty", Math.max(1, Math.round(Number(e.currentTarget.value) || 1)))} />
              <s-number-field
                label="At % off"
                min={0}
                max={100}
                suffix="%"
                value={String(f.getPercent)}
                onInput={(e) => set("getPercent", Math.max(0, Math.min(100, Number(e.currentTarget.value) || 0)))}
              />
            </s-grid>
          ) : null}

          {f.discountType === "PERCENTAGE" || f.discountType === "FIXED_AMOUNT" ? (
            <>
              <s-choice-list
                label="If the product is already on sale"
                values={[f.stackWithSale ? "STACK" : "ONCE"]}
                onChange={(e) => set("stackWithSale", (e.currentTarget as unknown as { values: string[] }).values[0] === "STACK")}
              >
                <s-choice value="STACK">Give my discount on top of the sale</s-choice>
                <s-choice value="ONCE">Don&apos;t discount it twice</s-choice>
              </s-choice-list>
              <s-box padding="base" background="subdued" borderRadius="base">
                <s-stack gap="small-200">
                  <s-text color="subdued">Say a {money(100)} product is on sale for {money(60)}:</s-text>
                  <s-stack direction="inline" justifyContent="space-between">
                    <s-text>On top of the sale</s-text>
                    <s-text type="strong">{money(discountedPrice(60, { ...f, stackWithSale: true }, 100))}</s-text>
                  </s-stack>
                  <s-stack direction="inline" justifyContent="space-between">
                    <s-text>Not twice</s-text>
                    <s-text type="strong">{money(discountedPrice(60, { ...f, stackWithSale: false }, 100))}</s-text>
                  </s-stack>
                </s-stack>
              </s-box>
            </>
          ) : null}
          {f.discountType === "BUY_X_GET_Y" ? (
            <s-text color="subdued">
              Customers pick the quantity on the one-click upsell. For every {f.buyQty + f.getQty} they add, {f.getQty}{" "}
              {f.getPercent >= 100 ? "are free" : `get ${f.getPercent}% off`}.
            </s-text>
          ) : null}

          <s-text-field
            label="Discount code"
            icon="discount"
            value={f.discountCode}
            details="The discount name customers will see in their cart"
            onInput={(e) => set("discountCode", e.currentTarget.value.toUpperCase().replace(/\s+/g, ""))}
          />
          <s-stack direction="inline">
            <s-button
              tone="critical"
              onClick={() => {
                setF((p) => ({ ...p, discountType: "PERCENTAGE", discountValue: 0, discountCode: "" }));
                close("strategy-discount-modal");
              }}
            >
              Remove discount
            </s-button>
          </s-stack>
        </s-stack>
        <s-button slot="primary-action" variant="primary" commandFor="strategy-discount-modal" command="--hide">
          Done
        </s-button>
      </s-modal>

      {/* Markets */}
      <s-modal id="markets-modal" heading="Edit markets">
        <s-stack gap="base">
          <s-text color="subdued">Leave everything unticked to show the offer in all markets.</s-text>
          <s-search-field label="Search countries" labelAccessibilityVisibility="exclusive" placeholder="Search countries" value={marketSearch} onInput={(e) => setMarketSearch(e.currentTarget.value)} />
          <s-box maxBlockSize="320px" overflow="hidden">
            <div style={{ maxHeight: 320, overflowY: "auto" }}>
              <s-stack gap="small-200">
                {d.countries
                  .filter((c) => !marketSearch || `${region(c)} ${c}`.toLowerCase().includes(marketSearch.toLowerCase()))
                  .map((c) => (
                    <s-checkbox
                      key={c}
                      label={`${flag(c)} ${region(c)} (${c})`}
                      checked={marketDraft.includes(c)}
                      onChange={() => setMarketDraft((m) => (m.includes(c) ? m.filter((x) => x !== c) : [...m, c]))}
                    />
                  ))}
              </s-stack>
            </div>
          </s-box>
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            set("markets", marketDraft);
            close("markets-modal");
          }}
        >
          Apply
        </s-button>
        <s-button slot="secondary-actions" commandFor="markets-modal" command="--hide">
          Cancel
        </s-button>
      </s-modal>

      {/* Placements */}
      <s-modal id="placements-modal" heading="Edit placements">
        <s-stack gap="small">
          {PLACEMENT_GROUPS.map((g) => (
            <s-checkbox
              key={g.key}
              label={g.label}
              details={g.live ? "Shown right after payment, accepted with one click." : "Saved now; this placement starts showing strategies in a later update."}
              checked={groupOn(g, placementDraft)}
              onChange={() =>
                setPlacementDraft((p) =>
                  groupOn(g, p) ? p.filter((x) => !g.values.includes(x)) : PLACEMENTS.filter((x) => p.includes(x) || g.values.includes(x)),
                )
              }
            />
          ))}
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            set("placements", placementDraft);
            close("placements-modal");
          }}
        >
          Apply
        </s-button>
        <s-button slot="secondary-actions" commandFor="placements-modal" command="--hide">
          Cancel
        </s-button>
      </s-modal>

      {/* Global discount */}
      <s-modal id="global-discount-modal" heading="Global discount">
        <s-stack gap="base">
          <s-text>Used for every strategy that has no discount of its own. Leave empty for none.</s-text>
          <s-number-field label="Discount" suffix="%" min={0} max={100} value={globalDraft} onInput={(e) => setGlobalDraft(e.currentTarget.value)} />
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            saveGlobal("globalDiscount", globalDraft);
            close("global-discount-modal");
          }}
        >
          Save
        </s-button>
        <s-button slot="secondary-actions" commandFor="global-discount-modal" command="--hide">
          Cancel
        </s-button>
      </s-modal>

      {/* Product-specific discounts */}
      <s-modal id="product-discounts-modal" heading="Product-specific discounts">
        <s-stack gap="base">
          <s-text>These win over the global discount for strategies without their own discount.</s-text>
          {pdDraft.map((p, i) => (
            <s-grid key={p.id} gridTemplateColumns="1fr 110px auto" gap="small" alignItems="center">
              <s-text>{p.title}</s-text>
              <s-number-field
                label={`Discount for ${p.title}`}
                labelAccessibilityVisibility="exclusive"
                suffix="%"
                min={0}
                max={100}
                value={String(p.percent)}
                onInput={(e) => setPdDraft(pdDraft.map((x, j) => (j === i ? { ...x, percent: Math.max(0, Math.min(100, Number(e.currentTarget.value) || 0)) } : x)))}
              />
              <s-button variant="tertiary" icon="delete" accessibilityLabel={`Remove ${p.title}`} onClick={() => setPdDraft(pdDraft.filter((_, j) => j !== i))} />
            </s-grid>
          ))}
          <s-stack direction="inline">
            <s-button icon="plus" onClick={addProductDiscounts}>
              Choose products
            </s-button>
          </s-stack>
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            saveGlobal("productDiscounts", JSON.stringify(pdDraft));
            close("product-discounts-modal");
          }}
        >
          Save
        </s-button>
        <s-button slot="secondary-actions" commandFor="product-discounts-modal" command="--hide">
          Cancel
        </s-button>
      </s-modal>

      {navigation.state === "submitting" ? <s-spinner accessibilityLabel="Saving" /> : null}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
