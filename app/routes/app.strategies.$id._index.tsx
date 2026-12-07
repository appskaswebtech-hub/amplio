import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { StateSaveBar, useResyncOnLoad } from "../components/state-save-bar";
import {
  Form,
  Link,
  redirect,
  useActionData,
  useFetcher,
  useLoaderData,
  useNavigation,
  useSubmit,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { endTestsFor } from "../models/split-tests.server";
import { getSettings, updateSettings } from "../models/settings.server";
import { discountedPrice } from "../lib/shared";
import {
  PLACEMENTS,
  STATUSES,
  STATUS_LABEL,
  parsePlacements,
  type Placement,
  type Status,
} from "../lib/strategies";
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
import {
  parseProductDiscounts,
  type ProductDiscount,
} from "../lib/strategy-globals";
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

const DISCOUNT_TYPES = [
  "PERCENTAGE",
  "FIXED_AMOUNT",
  "SET_PRICE",
  "BUY_X_GET_Y",
];

/** "36% off", "Set price 400 kr", "Buy 2, get 1 free" … */
function discountSummary(
  f: Pick<
    StrategyForm,
    "discountType" | "discountValue" | "buyQty" | "getQty" | "getPercent"
  >,
  money: (n: number) => string,
) {
  if (f.discountType === "BUY_X_GET_Y")
    return `buy ${f.buyQty}, get ${f.getQty} ${f.getPercent >= 100 ? "free" : `at ${f.getPercent}% off`}`;
  if (!(f.discountValue > 0)) return "no discount";
  if (f.discountType === "SET_PRICE")
    return `set price ${money(f.discountValue)}`;
  if (f.discountType === "FIXED_AMOUNT") return `${money(f.discountValue)} off`;
  return `${f.discountValue}% off`;
}

/** Placement groups as shown in the editor (thank-you + order status go together). */
const PLACEMENT_GROUPS: {
  key: string;
  label: string;
  values: Placement[];
  live: boolean;
}[] = [
  {
    key: "pp",
    label: "One-Click Upsell",
    values: ["POST_PURCHASE"],
    live: true,
  },
  {
    key: "ty",
    label: "Thank You Page + Order Status Page",
    values: ["THANK_YOU", "ORDER_STATUS"],
    live: false,
  },
  { key: "co", label: "Checkout", values: ["CHECKOUT"], live: false },
];

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const offer = await db.offer.findFirst({ where: { id: params.id, shop } });
  if (!offer) throw redirect("/app/strategies");

  const [settings, others, res] = await Promise.all([
    getSettings(shop),
    db.offer.findMany({
      where: { shop, id: { not: offer.id } },
      select: { id: true, title: true },
      orderBy: { updatedAt: "desc" },
    }),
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
    modules = [
      {
        productId: offer.productId,
        variantId: offer.variantId,
        title: offer.productTitle,
        image: offer.productImage,
        price: 0,
      },
    ];
  // Live prices for the preview.
  if (modules.length) {
    const pr = await admin.graphql(
      `#graphql
      query StrategyModulePrices($ids: [ID!]!) { nodes(ids: $ids) { ... on ProductVariant { id price } } }`,
      { variables: { ids: modules.map((m) => m.variantId).filter(Boolean) } },
    );
    const nodes = ((await pr.json()).data?.nodes ?? []) as ({
      id?: string;
      price?: string;
    } | null)[];
    const price = new Map(
      nodes.filter((n) => n?.id).map((n) => [n!.id!, Number(n!.price)]),
    );
    modules = modules.map((m) => ({
      ...m,
      price: price.get(m.variantId) ?? m.price,
    }));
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
    countries: ((shopData?.shipsToCountries ?? []) as string[]).filter((c) =>
      /^[A-Z]{2}$/.test(c),
    ),
    shopTz,
    others,
    globals: {
      globalDiscount: settings.globalDiscount,
      productDiscounts: parseProductDiscounts(settings.productDiscounts),
      hidden: parseExcludedProducts(settings.productExclusions),
    },
    form: {
      title: offer.title,
      status: ((STATUSES as readonly string[]).includes(offer.status)
        ? offer.status
        : "DRAFT") as Status,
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
      offerBehavior: (["RESHOW", "FALLBACK", "NONE"].includes(
        offer.offerBehavior,
      )
        ? offer.offerBehavior
        : "RESHOW") as StrategyForm["offerBehavior"],
      fallbackOfferId: offer.fallbackOfferId,
      startDate: start.date,
      startTime: start.time,
      endDate: end.date,
      endTime: end.time,
      tz,
      countdownMinutes: offer.countdownMinutes,
      productSelection: offer.productSelection === "GRID" ? "GRID" : "FIRST",
      freeShippingPick:
        offer.freeShippingPick === "SELECTED" ? "SELECTED" : "ANY",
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
    if (raw && (!Number.isFinite(n) || n < 0 || n > 100))
      return { ok: false, message: "Use a percentage from 0 to 100" };
    await updateSettings(shop, { globalDiscount: raw && n > 0 ? n : null });
    return { ok: true, message: "Global discount saved" };
  }
  if (intent === "productDiscounts") {
    const list = parseProductDiscounts(String(fd.get("value") ?? "[]"));
    await updateSettings(shop, { productDiscounts: JSON.stringify(list) });
    return { ok: true, message: "Product discounts saved" };
  }
  if (intent === "hiddenProducts") {
    const list = parseExcludedProducts(String(fd.get("value") ?? "[]")).slice(
      0,
      100,
    );
    await updateSettings(shop, { productExclusions: JSON.stringify(list) });
    return { ok: true, message: "Hidden products saved" };
  }

  let f: StrategyForm;
  try {
    f = JSON.parse(String(fd.get("data") ?? "{}")) as StrategyForm;
  } catch {
    return { ok: false, message: "Could not read the form" };
  }
  const str = (v: unknown, max: number) =>
    String(v ?? "")
      .trim()
      .slice(0, max);
  const modules = parseModules(JSON.stringify(f.modules ?? []));
  const conditions =
    f.audience === "FILTER"
      ? parseConditions(JSON.stringify(f.conditions ?? []))
      : [];
  const placements = parsePlacements(JSON.stringify(f.placements ?? []));
  const markets = (Array.isArray(f.markets) ? f.markets : [])
    .map((m) => String(m).toUpperCase())
    .filter((m) => /^[A-Z]{2}$/.test(m));
  const tz = isZone(String(f.tz)) ? String(f.tz) : "UTC";
  const startsAt = f.startDate
    ? zonedToUtc(String(f.startDate), String(f.startTime || "00:00"), tz)
    : null;
  const endsAt = f.endDate
    ? zonedToUtc(String(f.endDate), String(f.endTime || "00:00"), tz)
    : null;
  let status: Status = (STATUSES as readonly string[]).includes(f.status)
    ? f.status
    : "DRAFT";
  // A future go-live time means "scheduled", whatever the select says.
  if (status === "ACTIVE" && startsAt && startsAt.getTime() > Date.now())
    status = "SCHEDULED";
  if (status === "SCHEDULED" && startsAt && startsAt.getTime() <= Date.now())
    status = "ACTIVE";

  const errors: string[] = [];
  const goingLive = status === "ACTIVE" || status === "SCHEDULED";
  if (goingLive && !modules.length)
    errors.push("Add a product under What to offer");
  if (goingLive && !placements.length)
    errors.push("Pick at least one placement");
  if (status === "SCHEDULED" && !startsAt)
    errors.push("Set when the strategy goes live");
  if (startsAt && endsAt && endsAt <= startsAt)
    errors.push("Turns off must be after goes live");
  if (goingLive && endsAt && endsAt.getTime() <= Date.now())
    errors.push("Turns off is in the past");
  const discountValue = Math.max(0, Number(f.discountValue) || 0);
  if (f.discountType === "PERCENTAGE" && discountValue > 100)
    errors.push("Discount can't be more than 100%");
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
      discountType: DISCOUNT_TYPES.includes(f.discountType)
        ? f.discountType
        : "PERCENTAGE",
      discountValue,
      discountCode: str(f.discountCode, 40).toUpperCase(),
      stackWithSale: !!f.stackWithSale,
      buyQty: Math.max(1, Math.min(10, Math.round(Number(f.buyQty) || 1))),
      getQty: Math.max(1, Math.min(10, Math.round(Number(f.getQty) || 1))),
      getPercent: Math.max(0, Math.min(100, Number(f.getPercent) || 0)),
      maxQuantity:
        f.maxQuantity == null || !(Number(f.maxQuantity) > 0)
          ? null
          : Math.min(99, Math.round(Number(f.maxQuantity))),
      offerBehavior: ["RESHOW", "FALLBACK", "NONE"].includes(f.offerBehavior)
        ? f.offerBehavior
        : "RESHOW",
      fallbackOfferId:
        f.offerBehavior === "FALLBACK" ? str(f.fallbackOfferId, 40) : "",
      startsAt,
      endsAt,
      scheduleTz: tz,
      countdownMinutes:
        f.countdownMinutes == null || !(Number(f.countdownMinutes) > 0)
          ? null
          : Math.min(120, Math.round(Number(f.countdownMinutes))),
      productSelection: f.productSelection === "GRID" ? "GRID" : "FIRST",
      freeShippingPick: f.freeShippingPick === "SELECTED" ? "SELECTED" : "ANY",
    },
  });
  return {
    ok: true,
    message:
      status === "SCHEDULED"
        ? "Saved. The strategy is scheduled."
        : "Strategy saved",
  };
};

/* ---------------------------------------------------------------- styles */

const STYLE = `
.pp-ed { container-type:inline-size; }
.pp-ed-grid { display:grid; gap:20px; grid-template-columns:1fr; max-width:900px; margin:0 auto; align-items:start; }
@container (inline-size > 820px) { .pp-ed-grid { grid-template-columns:minmax(0,1fr) 280px; } }
.pp-ed-aside { position:sticky; top:12px; display:flex; flex-direction:column; align-items:center; gap:10px; }
.pp-ed-h1 { margin:0; font-size:1.0625rem; line-height:1.75rem; font-weight:650; }
.pp-pills { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.pp-pill { display:inline-flex; align-items:center; gap:6px; background:#eaf1ff; border-radius:8px; padding:4px 10px; font-size:13px; }
.pp-seg { display:inline-flex; gap:6px; }
.pp-seg button { all:unset; cursor:pointer; font-size:12px; font-weight:550; padding:5px 10px; border-radius:8px; border:1px solid #c1d0f2; background:#fff; }
.pp-seg button[aria-pressed="true"] { background:#101846; color:#fff; border-color:#101846; }
.pp-seg button:focus-visible { outline:2px solid #0751ff; outline-offset:2px; }
.pp-filter { border:1px solid #dbe4f7; border-radius:10px; padding:10px 12px; display:flex; flex-direction:column; gap:10px; }
.pp-filter-head { display:flex; align-items:center; gap:8px; }
.pp-filter-head .grow { flex:1; font-size:13px; font-weight:550; }
.pp-module { border:1px solid #dbe4f7; border-radius:10px; padding:12px; display:flex; gap:12px; align-items:center; background:#fff; }
.pp-module[data-over="true"] { border-color:#0751ff; box-shadow:0 0 0 1px #0751ff; }
.pp-module .grow { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; font-size:13px; }
.pp-module .grow span { color:#4b5a7e; font-size:12px; }
.pp-grip { all:unset; cursor:grab; color:#8a8a8a; padding:4px 2px; border-radius:6px; display:flex; }
.pp-grip:focus-visible { outline:2px solid #0751ff; }
.pp-dotg { width:7px; height:7px; border-radius:50%; background:#29845a; display:inline-block; margin-left:6px; vertical-align:middle; }
.pp-slider { display:flex; align-items:center; gap:12px; font-size:13px; }
.pp-slider input { flex:1; -webkit-appearance:none; appearance:none; height:4px; border-radius:2px; cursor:pointer;
  background:linear-gradient(to right, #c5280c 0 var(--fill), #dbe4f7 var(--fill) 100%); }
.pp-slider input::-webkit-slider-thumb { -webkit-appearance:none; width:14px; height:14px; border-radius:50%; background:#fff; border:1px solid #8a8a8a; box-shadow:0 1px 2px rgba(0,0,0,.2); }
.pp-slider input::-moz-range-thumb { width:14px; height:14px; border-radius:50%; background:#fff; border:1px solid #8a8a8a; }
.pp-slider input:focus-visible { outline:2px solid #0751ff; outline-offset:4px; }
.pp-slider[data-readonly="true"] input { cursor:default; }
.pp-slider[data-readonly="true"] input::-webkit-slider-thumb { display:none; }
.pp-slider[data-readonly="true"] input::-moz-range-thumb { opacity:0; }
.pp-slider strong { font-weight:500; min-width:40px; text-align:right; }
.pp-sched { display:grid; grid-template-columns:1fr 130px 1.3fr auto; gap:8px; align-items:center; }
.pp-field { position:relative; display:block; min-width:0; }
.pp-field > s-icon { position:absolute; left:9px; top:50%; transform:translateY(-50%); pointer-events:none; color:#4b5a7e; }
.pp-field > input, .pp-field > select { padding-left:32px !important; }
.pp-sched input, .pp-sched select { font:inherit; font-size:13px; height:34px; border:1px solid #8a8a8a; border-radius:8px; padding:0 8px; background:#fff; color:#101846; min-width:0; box-sizing:border-box; width:100%; }
.pp-sched input:focus-visible, .pp-sched select:focus-visible { outline:2px solid #0751ff; outline-offset:1px; }
.pp-toggle { all:unset; cursor:pointer; display:flex; align-items:center; gap:6px; justify-content:center; font-size:12px; font-weight:550; padding:6px; margin:0 auto; }
.pp-toggle:focus-visible { outline:2px solid #0751ff; border-radius:6px; }
.pp-sentence { display:grid; grid-template-columns:auto minmax(0,1fr); gap:10px 18px; align-items:center; font-size:15px; }
.pp-sentence > span { color:#101846; }
.pp-chipbtn { all:unset; box-sizing:border-box; cursor:pointer; justify-self:start; max-width:100%; display:inline-flex; align-items:center; gap:6px;
  background:#eaf1ff; border:1px solid #c8d6f5; border-radius:999px; padding:4px 12px; font-size:14.5px; font-weight:600; }
.pp-chipbtn > span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.pp-chipbtn:hover { background:#e8e8e8; }
.pp-chipbtn:focus-visible { outline:2px solid #0751ff; outline-offset:2px; }
.pp-chipbtn[data-empty="true"] { background:#fff; border-style:dashed; color:#4b5a7e; }
.pp-modicon { width:30px; height:30px; border-radius:8px; background:#eaf4ff; color:#0751ff; display:flex; align-items:center; justify-content:center; flex:none; }
/* phone preview */
.pp-tabs2 { display:flex; flex-direction:column; align-items:center; gap:4px; }
.pp-tabs2 button { all:unset; cursor:pointer; font-size:10.5px; font-weight:600; padding:3px 10px; border-radius:999px; border:1px solid #c1d0f2; background:#fff; }
.pp-tabs2 button[aria-pressed="true"] { background:#0751ff; color:#fff; border-color:#0751ff; }
.pp-tabs2 button:focus-visible { outline:2px solid #0751ff; outline-offset:2px; }
.pp-phone { width:260px; border:1px solid #c8d6f5; border-radius:22px; background:#fff; padding:10px 10px 14px; box-shadow:0 2px 6px rgba(0,0,0,.06); color:#101846; }
.pp-phone-notch { width:40px; height:4px; border-radius:2px; background:#c8d6f5; margin:0 auto 10px; }
.pp-phone-store { display:flex; gap:8px; align-items:center; font-size:12px; font-weight:600; padding-bottom:10px; border-bottom:1px solid #eee; }
.pp-phone-store i { width:14px; height:14px; border-radius:3px; background:#0751ff; display:inline-block; }
.pp-phone-thanks { display:flex; gap:8px; align-items:center; font-size:13px; font-weight:650; margin:12px 0 10px; }
.pp-phone-thanks i { width:18px; height:18px; border-radius:50%; background:#29845a; color:#fff; font-style:normal; display:inline-flex; align-items:center; justify-content:center; font-size:11px; }
.pp-phone h4 { margin:0; font-size:12px; }
.pp-phone p { margin:2px 0 8px; font-size:11px; color:#4b5a7e; }
.pp-pcard { border:1px solid #dbe4f7; border-radius:10px; padding:8px; display:flex; flex-direction:column; gap:6px; }
.pp-pbadge { align-self:flex-start; background:#cdfee1; color:#0c5132; font-size:10px; font-weight:650; border-radius:6px; padding:1px 6px; }
.pp-pimg { aspect-ratio:1/1; border-radius:8px; background:#f4f4f4 center/contain no-repeat; border:1px solid #eee; }
.pp-pcard b { font-size:11.5px; }
.pp-pcard small { font-size:10.5px; color:#4b5a7e; }
.pp-price { font-size:11.5px; }
.pp-price s { color:#8a8a8a; margin-right:6px; }
.pp-price em { color:#c5280c; font-style:normal; font-weight:650; }
.pp-pbtn { background:#0751ff; color:#fff; border-radius:8px; text-align:center; font-size:11px; font-weight:600; padding:7px; }
.pp-pgrid { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
.pp-timer { font-size:10.5px; text-align:center; color:#4b5a7e; }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .pp-pill { background:#2a2a2a; }
  :root:where(:not([data-theme="light"])) .pp-module, :root:where(:not([data-theme="light"])) .pp-seg button { background:transparent; border-color:#444; }
}
body:has(.pp-editor-page) { margin:0; min-height:100vh; background:radial-gradient(ellipse at 80% -5%,#dce5ff66,transparent 48%),linear-gradient(115deg,#fff,#f5f8ff 60%,#eaf1ff); }
.pp-editor-page { box-sizing:border-box; width:100%; max-width:1200px; margin:0 auto; padding:18px 20px 34px; color:#080d3c; font:14px/1.4 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.pp-editor-page *,.pp-editor-page *::before,.pp-editor-page *::after { box-sizing:border-box; }
.pp-editor-page :is(a,button,input,select):focus-visible { outline:3px solid #0751ff; outline-offset:3px; }
.pp-editor-icon { display:block; width:25px; height:25px; flex:none; color:#0751ff; }
.pp-editor-header { display:flex; align-items:flex-start; gap:17px; margin-bottom:22px; }
.pp-editor-back { display:grid; place-items:center; flex:none; width:47px; height:45px; border:1px solid #dbe6ff; border-radius:15px; color:#0751ff; background:linear-gradient(#eff4ff,#dce7ff); box-shadow:0 4px 5px #2d62c71c; }
.pp-editor-header-copy { min-width:0; flex:1; }.pp-editor-title-row { display:flex; align-items:center; flex-wrap:wrap; gap:14px; }.pp-editor-page .pp-ed-h1 { font-size:23px; font-weight:800; line-height:1.15; letter-spacing:-.7px; color:#0751ff; }.pp-editor-header-copy p { margin:6px 0 0; font-size:13px; }
.pp-editor-status { display:inline-flex; align-items:center; padding:3px 12px; border-radius:20px; background:#e1e7ff; color:#0b297c; font-size:12px; font-weight:700; }.pp-editor-status[data-status="ACTIVE"] { background:#c4f3d8; color:#086132; }.pp-editor-status[data-status="SCHEDULED"] { background:#d4edff; }
.pp-editor-header-actions { display:flex; align-items:center; justify-content:flex-end; flex-wrap:wrap; gap:12px; }.pp-editor-breadcrumb { color:#335d9e; text-decoration:none; font-size:13px; }.pp-editor-delete { padding:9px 14px; border:1px solid #eed3df; border-radius:20px; background:linear-gradient(#fff,#fff5f8); color:#a0234f; font:650 13px/1.2 Inter,sans-serif; cursor:pointer; box-shadow:0 3px 4px #9e3b5b0b; }
.pp-editor-page .pp-ed-grid { width:100%; max-width:none; grid-template-columns:minmax(0,1.7fr) minmax(300px,1fr); gap:20px; margin:0; }
.pp-editor-fields { display:flex; flex-direction:column; gap:12px; min-width:0; }
.pp-editor-card { min-width:0; padding:14px 16px; border:1px solid #cdd8fa; border-top-color:#dce5ff; border-radius:17px; background:linear-gradient(110deg,#fff,#f7f9ff); box-shadow:0 3px 5px #2d62c718,inset 0 1px 1px #fff; }
.pp-editor-card-heading { display:flex; align-items:flex-start; gap:13px; }.pp-editor-icon-tile { display:grid; place-items:center; flex:none; width:35px; height:35px; border-radius:12px; background:linear-gradient(130deg,#edf2ff,#dce5ff); color:#0751ff; }
.pp-editor-heading-copy { min-width:0; flex:1; }.pp-editor-card h2,.pp-editor-section-title { margin:0; color:#080d3c; font-size:14px; font-weight:800; line-height:1.3; letter-spacing:-.3px; }.pp-editor-heading-copy p { margin:3px 0 0; font-size:12px; color:#26365d; line-height:1.4; }.pp-editor-card-aside { flex:none; max-width:55%; }.pp-editor-card-body { margin:10px 0 0 48px; }
.pp-editor-standalone { padding:16px; }.pp-editor-section-title { display:flex; align-items:center; gap:9px; }.pp-editor-section-title::before { content:""; display:inline-block; width:8px; height:20px; border-radius:4px; background:linear-gradient(#5fa6ff,#0751ff); }
.pp-editor-page .pp-seg { flex-wrap:wrap; }.pp-editor-page .pp-seg button { border-color:#c1d0f2; background:linear-gradient(#fff,#f0f5ff); font-size:12px; padding:6px 10px; }.pp-editor-page .pp-seg button[aria-pressed="true"] { background:linear-gradient(#1682ff,#0751ff); color:white; border-color:#0751ff; }
.pp-editor-page .pp-pill { color:#233b7e; background:linear-gradient(#f0f5ff,#dce8ff); border:1px solid #d2dfff; border-radius:18px; font-size:12px; }.pp-editor-page .pp-filter,.pp-editor-page .pp-module { border-color:#d0dcf8; border-radius:12px; background:linear-gradient(#fff,#f5f9ff); }.pp-editor-page .pp-module .grow { font-size:14px; }.pp-editor-page .pp-slider input { height:6px; background:linear-gradient(to right,#0751ff 0 var(--fill),#dbe5ff var(--fill) 100%); }.pp-editor-page .pp-slider input::-webkit-slider-thumb { border:3px solid #0751ff; width:17px; height:17px; }
.pp-editor-page .pp-sched { grid-template-columns:minmax(0,1fr) 105px minmax(0,1.2fr) auto; gap:7px; }.pp-editor-page .pp-sched input,.pp-editor-page .pp-sched select { border-color:#b6c6e8; color:#17254b; background:linear-gradient(#fff,#f8faff); border-radius:9px; font-size:12px; }
.pp-editor-page .pp-toggle { width:100%; color:#1f3775; border:1px solid #cfddfa; border-radius:12px; padding:10px; background:linear-gradient(#fff,#eef4ff); font-size:13px; }.pp-editor-page .pp-chipbtn { color:#0c3cc2; background:#eaf2ff; border-color:#bbcff8; }.pp-editor-page .pp-chipbtn[data-empty="true"] { background:white; color:#536487; }
.pp-editor-page .pp-ed-aside { position:sticky; top:18px; width:100%; min-width:0; gap:12px; align-items:stretch; padding:0; }
.pp-editor-preview-heading { display:flex; align-items:center; gap:14px; padding:17px; border:1px solid #d2dcfc; border-radius:20px; background:linear-gradient(#fff,#f7f9ff); box-shadow:0 4px 6px #2d62c71a; }.pp-editor-preview-heading h2 { margin:0; font-size:16px; font-weight:800; letter-spacing:-.5px; }
.pp-editor-page .pp-tabs2 { flex-direction:row; justify-content:center; flex-wrap:wrap; gap:6px; }.pp-editor-page .pp-tabs2 button { color:#35487c; border-color:#c4d4f7; background:#f5f8ff; padding:6px 10px; font-size:11px; }.pp-editor-page .pp-tabs2 button[aria-pressed="true"] { background:linear-gradient(#1682ff,#0751ff); color:white; border-color:#0751ff; }
.pp-editor-page .pp-phone { width:100%; min-width:0; border:1px solid #d2dcfc; border-radius:20px; padding:15px; color:#080d3c; background:linear-gradient(130deg,#fff,#f8faff); box-shadow:0 5px 8px #2d62c724; }.pp-editor-page .pp-phone-notch { background:#c7d8ff; width:45px; margin-bottom:12px; }.pp-editor-page .pp-phone-store { font-size:14px; padding:10px 12px; border:0; border-radius:14px 14px 0 0; background:linear-gradient(110deg,#eaf2ff,#eeeaff); }.pp-editor-page .pp-phone-store i { background:#0751ff; }.pp-editor-page .pp-phone-thanks { font-size:13px; padding:0 4px; }.pp-editor-page .pp-phone h4 { font-size:15px; font-weight:800; padding:0 4px; }.pp-editor-page .pp-phone p { font-size:12px; color:#41527c; padding:0 4px; }
.pp-editor-page .pp-pcard { display:grid; grid-template-columns:76px minmax(0,1fr); gap:8px 12px; padding:12px; border:1px solid #e6eafa; border-radius:13px; background:white; }.pp-editor-page .pp-pimg { grid-column:1; grid-row:1/5; width:76px; height:76px; border:0; border-radius:10px; background-color:#eaf0ff; }.pp-editor-page .pp-pcard b { grid-column:2; grid-row:1; font-size:13px; line-height:1.3; }.pp-editor-page .pp-pcard small { grid-column:2; grid-row:2; font-size:11px; }.pp-editor-page .pp-pbadge { grid-column:2; grid-row:3; justify-self:start; border-radius:10px; font-size:10px; }.pp-editor-page .pp-price { grid-column:2; grid-row:4; font-size:12px; }.pp-editor-page .pp-price s { font-size:10px; }.pp-editor-page .pp-price em { color:#9b161d; font-weight:750; }
.pp-editor-page .pp-pbtn { grid-column:1/-1; margin-top:7px; padding:11px; border:1px solid #0751ff; border-radius:12px; color:white; background:linear-gradient(#1285ff,#0751ff 65%,#0036c7); box-shadow:0 3px 5px #2d62c726; font-size:13px; font-weight:750; }.pp-editor-page .pp-pgrid .pp-pcard { display:flex; flex-direction:column; padding:9px; }.pp-editor-page .pp-pgrid .pp-pimg { width:100%; height:auto; aspect-ratio:1; }.pp-editor-page .pp-pgrid .pp-pbtn { font-size:11px; }.pp-editor-page .pp-timer { color:#56658a; padding:6px; }
@media(max-width:950px) { .pp-editor-page .pp-ed-grid { grid-template-columns:minmax(0,1.5fr) minmax(270px,1fr); gap:15px; }.pp-editor-page { padding:16px; }.pp-editor-card { padding:14px; }.pp-editor-card-body { margin-left:0; }.pp-editor-card-heading { gap:10px; }.pp-editor-card-aside { max-width:52%; }.pp-editor-page .pp-sched { grid-template-columns:minmax(0,1fr) 95px; }.pp-editor-page .pp-sched>select { grid-column:1; } }
@media(max-width:740px) { .pp-editor-page .pp-ed-grid { grid-template-columns:minmax(0,1fr); }.pp-editor-page .pp-ed-aside { position:static; }.pp-editor-header { flex-wrap:wrap; gap:12px; }.pp-editor-header-actions { width:100%; justify-content:flex-end; }.pp-editor-page .pp-ed-h1 { font-size:21px; }.pp-editor-card-aside { max-width:100%; }.pp-editor-card-heading { flex-wrap:wrap; }.pp-editor-header-copy { flex-basis:calc(100% - 60px); }.pp-editor-page .pp-phone { max-width:460px; margin:0 auto; } }

.pp-editor-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
.pp-native-field { display:flex; flex-direction:column; gap:5px; min-width:0; width:100%; }.pp-native-label { display:block; margin:0; font-size:13px; font-weight:700; color:#101741; }
.pp-native-input-wrap { display:flex; align-items:center; min-width:0; width:100%; border:1px solid #adbce0; border-radius:9px; background:linear-gradient(#fff,#fafcff); box-shadow:0 2px 3px #274c9710; overflow:hidden; }
.pp-native-input-wrap:focus-within { outline:2px solid #0751ff; outline-offset:1px; }
.pp-native-input-wrap input,.pp-native-input-wrap textarea { width:100%; min-width:0; padding:8px 12px; border:0; border-radius:9px; background:transparent; color:#101741; font:13px/1.4 Inter,sans-serif; outline:none!important; resize:vertical; }.pp-native-input-wrap textarea { min-height:65px; }.pp-native-input-wrap input { min-height:34px; }.pp-native-input-wrap input:read-only { color:#566383; background:#f6f9ff; }
.pp-native-field>select { width:100%; min-width:0; min-height:34px; padding:7px 12px; border:1px solid #adbce0; border-radius:9px; color:#101741; background:linear-gradient(#fff,#f8faff); box-shadow:0 2px 3px #274c9710; font:13px/1.4 Inter,sans-serif; }
.pp-native-affix { padding:0 10px; color:#425984; font-size:13px; }.pp-native-field-icon { margin-left:9px; color:#0751ff; }.pp-native-field-icon .pp-editor-icon { width:18px; height:18px; }.pp-native-details { color:#4d5f85; font-size:12px; line-height:1.4; }
.pp-native-choices { display:flex; flex-direction:column; gap:3px; }.pp-native-choices>.pp-native-label { margin-bottom:4px; }.pp-native-choice { display:flex; align-items:flex-start; gap:13px; padding:7px 9px; border-radius:11px; cursor:pointer; }.pp-native-choice[data-selected="true"] { background:linear-gradient(105deg,#eef4ff,#dfe5ff); }
.pp-native-choice>input { appearance:none; width:19px; height:19px; flex:none; margin:2px 0 0; border:1.5px solid #9aa8c0; border-radius:50%; background:white; cursor:pointer; }.pp-native-choice>input:checked { border:6px solid #0751e8; }.pp-native-choice:has(input:focus-visible) { outline:2px solid #0751ff; outline-offset:2px; }.pp-native-choice-title { display:block; font-size:13px; font-weight:750; line-height:1.35; }.pp-native-choice-details { display:block; margin-top:1px; color:#32446d; font-size:12px; line-height:1.4; }
.pp-editor-card-body { margin-top:8px; }.pp-editor-card-body .pp-native-field,.pp-editor-card-body .pp-native-choices { width:100%; }

.pp-editor-save { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:36px; padding:8px 17px; border:1px solid #0751ff; border-radius:20px; background:linear-gradient(#1684ff,#0751ff 60%,#0031c4); box-shadow:0 4px 6px #2d62c726,inset 0 1px 1px #6ab3ff; color:white; font:700 13px/1.2 Inter,sans-serif; cursor:pointer; }.pp-editor-save .pp-editor-icon { width:17px; height:17px; color:white; }.pp-editor-save:disabled { opacity:.6; cursor:wait; }
.pp-editor-summary { padding:17px; border:1px solid #cdd8fa; border-radius:20px; background:linear-gradient(115deg,#fff,#f4f7ff); box-shadow:0 5px 7px #2d62c720; }.pp-editor-summary h2 { margin:6px 0 0; font-size:15px; font-weight:800; }.pp-editor-summary dl { margin:9px 0 0; }.pp-editor-summary dl>div { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.2fr); gap:12px; padding:12px 2px; border-bottom:1px solid #d8e2f8; font-size:13px; }.pp-editor-summary dl>div:last-child { border:0; padding-bottom:3px; }.pp-editor-summary dt { font-weight:750; }.pp-editor-summary dd { margin:0; text-align:right; overflow-wrap:anywhere; }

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
  code.length === 2
    ? String.fromCodePoint(
        ...[...code.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)),
      )
    : "";

interface EditorFieldProps {
  label: string;
  value?: string;
  placeholder?: string;
  details?: React.ReactNode;
  prefix?: string;
  suffix?: string;
  icon?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  rows?: number;
  readOnly?: boolean;
  labelAccessibilityVisibility?: string;
  type?: "text" | "number";
  multiline?: boolean;
  onInput?: (event: { currentTarget: { value: string } }) => void;
}
function EditorField({
  label,
  value = "",
  placeholder,
  details,
  prefix,
  suffix,
  icon,
  min,
  max,
  maxLength,
  rows,
  readOnly,
  labelAccessibilityVisibility,
  type = "text",
  multiline,
  onInput,
}: EditorFieldProps) {
  const id = useId();
  return (
    <div className="pp-native-field">
      <label
        className={
          labelAccessibilityVisibility === "exclusive"
            ? "pp-editor-sr"
            : "pp-native-label"
        }
        htmlFor={id}
      >
        {label}
      </label>
      <div className="pp-native-input-wrap">
        {prefix ? <span className="pp-native-affix">{prefix}</span> : null}
        {icon ? (
          <span className="pp-native-field-icon">
            <EditorIcon name={icon === "discount" ? "tag" : icon} />
          </span>
        ) : null}
        {multiline ? (
          <textarea
            id={id}
            value={value}
            rows={rows}
            placeholder={placeholder}
            maxLength={maxLength}
            readOnly={readOnly}
            onInput={onInput}
            aria-describedby={details ? id + "-details" : undefined}
          />
        ) : (
          <input
            id={id}
            type={type}
            step={type === "number" ? "any" : undefined}
            value={value}
            placeholder={placeholder}
            min={min}
            max={max}
            maxLength={maxLength}
            readOnly={readOnly}
            onInput={onInput}
            aria-describedby={details ? id + "-details" : undefined}
          />
        )}
        {suffix ? <span className="pp-native-affix">{suffix}</span> : null}
      </div>
      {details ? (
        <span id={id + "-details"} className="pp-native-details">
          {details}
        </span>
      ) : null}
    </div>
  );
}
function EditorSelect({
  label,
  value,
  onChange,
  children,
  labelAccessibilityVisibility,
}: {
  label: string;
  value: string;
  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => void;
  children?: React.ReactNode;
  labelAccessibilityVisibility?: string;
}) {
  const id = useId();
  return (
    <div className="pp-native-field">
      <label
        htmlFor={id}
        className={
          labelAccessibilityVisibility === "exclusive"
            ? "pp-editor-sr"
            : "pp-native-label"
        }
      >
        {label}
      </label>
      <select id={id} value={value} onChange={onChange}>
        {children}
      </select>
    </div>
  );
}
interface EditorChoiceProps {
  value: string;
  children?: React.ReactNode;
}
function EditorChoice({ children }: EditorChoiceProps) {
  return <>{children}</>;
}
function EditorChoiceList({
  label,
  values,
  onChange,
  children,
  labelAccessibilityVisibility,
}: {
  label: string;
  values: string[];
  onChange: (event: { currentTarget: { values: string[] } }) => void;
  children?: React.ReactNode;
  labelAccessibilityVisibility?: string;
}) {
  const id = useId();
  return (
    <div className="pp-native-choices" role="radiogroup" aria-label={label}>
      {labelAccessibilityVisibility !== "exclusive" ? (
        <div className="pp-native-label">{label}</div>
      ) : null}
      {Children.toArray(children)
        .filter(isValidElement<EditorChoiceProps>)
        .map((choice) => {
          const parts = Children.toArray(choice.props.children);
          const details = parts.filter(
            (part) =>
              isValidElement<{ slot?: string }>(part) &&
              part.props.slot === "details",
          );
          const body = parts.filter(
            (part) =>
              !isValidElement<{ slot?: string }>(part) ||
              part.props.slot !== "details",
          );
          return (
            <label
              className="pp-native-choice"
              data-selected={values.includes(choice.props.value)}
              key={choice.props.value}
            >
              <input
                type="radio"
                name={id}
                value={choice.props.value}
                checked={values.includes(choice.props.value)}
                onChange={() =>
                  onChange({ currentTarget: { values: [choice.props.value] } })
                }
                aria-label={
                  typeof body[0] === "string"
                    ? body[0].trim()
                    : choice.props.value
                }
              />
              <span>
                <span className="pp-native-choice-title">{body}</span>
                {details.length ? (
                  <span className="pp-native-choice-details">{details}</span>
                ) : null}
              </span>
            </label>
          );
        })}
    </div>
  );
}

function EditorIcon({ name }: { name: string }) {
  const shapes: Record<string, React.ReactNode> = {
    arrow: <path d="M28 17H5m9-9-9 9 9 9" />,
    layers: <path d="m17 3 14 7-14 7L3 10ZM3 17l14 7 14-7M3 24l14 7 14-7" />,
    eye: (
      <>
        <path d="M1 17S7 7 17 7s16 10 16 10-6 10-16 10S1 17 1 17Z" />
        <circle cx="17" cy="17" r="5" />
      </>
    ),
    globe: (
      <>
        <circle cx="17" cy="17" r="14" />
        <ellipse cx="17" cy="17" rx="6" ry="14" />
        <path d="M3 17h28M6 8h22M6 26h22" />
      </>
    ),
    cart: (
      <>
        <path d="M2 5h5l5 18h16l4-13H8M12 27h15" />
        <circle cx="14" cy="31" r="1" />
        <circle cx="26" cy="31" r="1" />
      </>
    ),
    title: <path d="M6 5h22M17 5v26M11 31h12M6 5v5M28 5v5" />,
    audience: (
      <>
        <circle cx="12" cy="9" r="5" />
        <path d="M2 28v-5c0-7 20-7 20 0v5ZM24 4a5 5 0 0 1 0 10M26 19c5 0 6 4 6 9" />
      </>
    ),
    tag: (
      <>
        <path d="M18 3h12v12L13 32 1 20Z" />
        <circle cx="25" cy="8" r="1.5" />
      </>
    ),
    calendar: (
      <>
        <rect x="4" y="7" width="26" height="24" rx="3" />
        <path d="M10 3v9M24 3v9M4 15h26M10 21h3M20 21h3M10 26h3" />
      </>
    ),
    settings: (
      <>
        <path d="m17 2 4 4 6 1 1 6 4 4-4 4-1 6-6 1-4 4-4-4-6-1-1-6-4-4 4-4 1-6 6-1Z" />
        <circle cx="17" cy="17" r="6" />
      </>
    ),
  };
  return (
    <svg
      className="pp-editor-icon"
      viewBox="0 0 36 36"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes[name] ?? shapes.layers}
    </svg>
  );
}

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
  const title = typeof heading === "string" ? heading : "";
  const icon = /market/i.test(title)
    ? "globe"
    : /placement/i.test(title)
      ? "cart"
      : /name/i.test(title)
        ? "title"
        : /discount/i.test(title)
          ? "tag"
          : /schedule/i.test(title)
            ? "calendar"
            : /settings|hidden/i.test(title)
              ? "settings"
              : "layers";
  return (
    <section className="pp-editor-card">
      <div className="pp-editor-card-heading">
        <span className="pp-editor-icon-tile">
          <EditorIcon name={icon} />
        </span>
        <div className="pp-editor-heading-copy">
          <h2>{heading}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        {aside ? <div className="pp-editor-card-aside">{aside}</div> : null}
      </div>
      {children ? (
        <div className="pp-editor-card-body">
          <s-stack gap="small">{children}</s-stack>
        </div>
      ) : null}
    </section>
  );
}

/** "00:00" … "23:30" every 30 minutes. */
const TIMES = Array.from(
  { length: 48 },
  (_, i) =>
    `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
);
/** "13:30" → "1:30 PM". */
const time12 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

function SentenceChip({
  text,
  onClick,
  empty = false,
}: {
  text: string;
  onClick: () => void;
  empty?: boolean;
}) {
  return (
    <button
      type="button"
      className="pp-chipbtn"
      data-empty={empty}
      title={text}
      onClick={onClick}
    >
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

function Preview({
  f,
  currency,
  tab,
  setTab,
}: {
  f: StrategyForm;
  currency: string;
  tab: "pp" | "ty";
  setTab: (t: "pp" | "ty") => void;
}) {
  const money = (n: number) => formatMoney(n, currency);
  const items = (
    f.productSelection === "GRID" && tab === "pp"
      ? f.modules.slice(0, 4)
      : f.modules.slice(0, 1)
  ).map((m) => ({
    ...m,
    final: discountedPrice(m.price, f),
  }));
  const pct = f.discountType === "PERCENTAGE" ? f.discountValue : 0;
  const card = (m: (typeof items)[number] | null, small = false) => (
    <div className="pp-pcard" key={m?.productId ?? "empty"}>
      {pct > 0 ? <span className="pp-pbadge">-{Math.round(pct)}%</span> : null}
      <div
        className="pp-pimg"
        style={m?.image ? { backgroundImage: `url("${m.image}")` } : undefined}
      />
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
        <button
          type="button"
          aria-pressed={tab === "pp"}
          onClick={() => setTab("pp")}
        >
          One-Click Upsell
        </button>
        <button
          type="button"
          aria-pressed={tab === "ty"}
          onClick={() => setTab("ty")}
        >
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
        <p>
          {tab === "pp"
            ? "Add these items to your order"
            : "Add more to the order you just placed"}
        </p>
        {f.countdownMinutes && tab === "pp" ? (
          <div className="pp-timer">Offer ends in {f.countdownMinutes}:00</div>
        ) : null}
        {items.length > 1 ? (
          <div className="pp-pgrid">{items.map((m) => card(m, true))}</div>
        ) : (
          card(items[0] ?? null)
        )}
      </div>
      <s-text color="subdued">
        Preview -{" "}
        {tab === "pp"
          ? "one-click post-purchase"
          : "thank you and order status pages"}
      </s-text>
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
  const formRef = useRef<HTMLFormElement>(null);

  const set = <K extends keyof StrategyForm>(k: K, v: StrategyForm[K]) =>
    setF((p) => ({ ...p, [k]: v }));
  const value = JSON.stringify(f);

  useEffect(() => {
    if (result?.message)
      shopify.toast.show(result.message, { isError: !result.ok });
  }, [result, shopify]);
  // After a save the loader returns the stored values (e.g. status may become Scheduled).
  useResyncOnLoad(d.form, setF);
  const dirty = value !== JSON.stringify(d.form);

  const money = (n: number) => formatMoney(n, d.currency);
  const open = (id: string) =>
    (
      document.getElementById(id) as
        (HTMLElement & { showOverlay?: () => void }) | null
    )?.showOverlay?.();
  const close = (id: string) =>
    (
      document.getElementById(id) as
        (HTMLElement & { hideOverlay?: () => void }) | null
    )?.hideOverlay?.();
  const groupOn = (g: (typeof PLACEMENT_GROUPS)[number], list: Placement[]) =>
    g.values.every((v) => list.includes(v));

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
          ? [
              ...prev.modules,
              ...picked.filter(
                (m) => !prev.modules.some((x) => x.productId === m.productId),
              ),
            ]
          : prev.modules.map((m, i) => (i === replaceIndex ? picked[0] : m));
      const title =
        prev.title && prev.title !== "Untitled Strategy"
          ? prev.title
          : `${modules[0]?.title ?? "Untitled"} upsell`;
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
      type === "ORDER_TOTAL"
        ? { type, op: "GTE", amount: 0, group: 1 }
        : { type, ids: [], titles: [], group: 1 };
    setF((p) => ({
      ...p,
      audience: "FILTER",
      conditions: [...p.conditions, c],
    }));
  }
  const setCondition = (i: number, c: Condition) =>
    set(
      "conditions",
      f.conditions.map((x, j) => (j === i ? c : x)),
    );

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
    if (selected)
      setCondition(i, {
        ...c,
        ids: selected.map((p) => p.id),
        titles: selected.map((p) => p.title),
      });
  }

  // "Before you publish" checks.
  const issues: string[] = [];
  if (!f.modules.length) issues.push("Add a product under What to offer.");
  if (!f.placements.length) issues.push("Pick at least one placement.");
  if (f.audience === "FILTER" && !f.conditions.length)
    issues.push("Add a filter, or show it to all customers.");
  if (f.status === "SCHEDULED" && !f.startDate)
    issues.push("Set when the strategy goes live.");
  const onlyLater =
    f.placements.length > 0 && !f.placements.includes("POST_PURCHASE");

  const pct = f.discountType === "PERCENTAGE" ? f.discountValue : 0;
  const placementWords: Record<Placement, string> = {
    POST_PURCHASE: "the one-click upsell",
    THANK_YOU: "the thank-you page",
    ORDER_STATUS: "the order-status page",
    CHECKOUT: "the checkout",
  };
  const placementList = PLACEMENTS.filter((p) => f.placements.includes(p)).map(
    (p) => placementWords[p],
  );
  const sentencePlacements = !placementList.length
    ? "choose where"
    : placementList.length === 1
      ? placementList[0]
      : `${placementList.slice(0, -1).join(", ")} and ${placementList[placementList.length - 1]}`;
  // One "order total at least" filter can be edited right in the sentence.
  const simpleSpend =
    f.audience === "FILTER" &&
    f.conditions.length === 1 &&
    f.conditions[0].type === "ORDER_TOTAL"
      ? f.conditions[0]
      : null;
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
      const all =
        (
          Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
        ).supportedValuesOf?.("timeZone") ?? [];
      return [...new Set([d.shopTz, f.tz, ...all])];
    } catch {
      return [d.shopTz, f.tz];
    }
  })();

  const globalFetcher = useFetcher<typeof action>();
  useEffect(() => {
    if (globalFetcher.data?.message)
      shopify.toast.show(globalFetcher.data.message, {
        isError: !globalFetcher.data.ok,
      });
  }, [globalFetcher.data, shopify]);
  const saveGlobal = (intent: string, v: string) =>
    globalFetcher.submit({ intent, value: v }, { method: "post" });
  const [globalDraft, setGlobalDraft] = useState(
    d.globals.globalDiscount == null ? "" : String(d.globals.globalDiscount),
  );
  const [pdDraft, setPdDraft] = useState<ProductDiscount[]>(
    d.globals.productDiscounts,
  );

  async function hideProducts() {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: false },
      selectionIds: d.globals.hidden.map((p) => ({ id: p.id })),
    })) as unknown as PickedProduct[] | undefined;
    if (selected)
      saveGlobal(
        "hiddenProducts",
        JSON.stringify(
          selected.map((p) => ({
            id: p.id,
            title: p.title,
          })) satisfies ExcludedProduct[],
        ),
      );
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
      setPdDraft(
        selected.map(
          (p) =>
            pdDraft.find((x) => x.id === p.id) ?? {
              id: p.id,
              title: p.title,
              percent: 10,
            },
        ),
      );
  }

  return (
    <main className="pp-editor-page">
      <style>{STYLE}</style>
      <header className="pp-editor-header">
        <Link
          className="pp-editor-back"
          to="/app/strategies"
          aria-label="Back to strategies"
        >
          <EditorIcon name="arrow" />
        </Link>
        <div className="pp-editor-header-copy">
          <div className="pp-editor-title-row">
            <h1 className="pp-ed-h1">{f.title || "Untitled Strategy"}</h1>
            <span className="pp-editor-status" data-status={f.status}>
              {STATUS_LABEL[f.status]}
            </span>
          </div>
          <p>Product recommendation strategy</p>
        </div>
        <div className="pp-editor-header-actions">
          <Link className="pp-editor-breadcrumb" to="/app/strategies">
            Strategies
          </Link>
          <button
            type="button"
            className="pp-editor-delete"
            onClick={() => submit({ intent: "delete" }, { method: "post" })}
          >
            Delete strategy
          </button>
          <button
            type="button"
            className="pp-editor-save"
            disabled={navigation.state === "submitting"}
            onClick={() => formRef.current?.requestSubmit()}
          >
            <EditorIcon name="layers" />
            {navigation.state === "submitting" ? "Saving..." : "Save strategy"}
          </button>
        </div>
      </header>
      <StateSaveBar
        id="strategy-save-bar"
        dirty={dirty}
        onSave={() => formRef.current?.requestSubmit()}
        onDiscard={() => setF(d.form)}
      />
      <Form method="post" ref={formRef}>
        <input type="hidden" name="data" value={value} />
        <div className="pp-ed">
          <div className="pp-ed-grid">
            <div className="pp-editor-fields">
              {d.splitTest ? (
                <s-banner
                  tone="info"
                  heading={`Variant B of split test "${d.splitTest.name}"`}
                >
                  <s-stack gap="small-200">
                    <s-text>
                      {d.splitTest.status === "RUNNING"
                        ? "The test is running: changes here apply to the Variant B orders right away. Keep it as a draft - the test decides who sees it."
                        : "Change what you want to test, save, then go back to the test to launch it. Keep it as a draft - the test decides who sees it."}
                    </s-text>
                    <s-stack direction="inline">
                      <s-button href={`/app/split-tests/${d.splitTest.id}`}>
                        Back to the split test
                      </s-button>
                    </s-stack>
                  </s-stack>
                </s-banner>
              ) : null}

              <Card
                heading="Markets"
                description="Which markets should see this offer?"
              >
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
                      <s-button
                        variant="tertiary"
                        onClick={() => set("markets", [])}
                      >
                        Clear
                      </s-button>
                    </>
                  ) : (
                    <span className="pp-pill">All markets</span>
                  )}
                </div>
              </Card>

              <Card
                heading="Placement"
                description="Where should this offer be shown?"
              >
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
                  {PLACEMENT_GROUPS.filter((g) => groupOn(g, f.placements)).map(
                    (g) => (
                      <span className="pp-pill" key={g.key}>
                        {g.label}
                      </span>
                    ),
                  )}
                  {!f.placements.length ? (
                    <s-text color="subdued">None yet</s-text>
                  ) : null}
                </div>
              </Card>

              <Card
                heading="How do you want to build this?"
                description="Switch anytime - your setup is kept."
                aside={
                  <div className="pp-seg" role="group" aria-label="Builder">
                    <button
                      type="button"
                      aria-pressed={f.buildMode === "ADVANCED"}
                      onClick={() => set("buildMode", "ADVANCED")}
                    >
                      Advanced builder
                    </button>
                    <button
                      type="button"
                      aria-pressed={f.buildMode === "GUIDED"}
                      onClick={() => set("buildMode", "GUIDED")}
                    >
                      Guided sentence
                    </button>
                  </div>
                }
              />

              <Card
                heading="Upsell Strategy Name"
                description="Not shown to customers. Use a descriptive name to identify this strategy."
                aside={<s-badge>Internal use only</s-badge>}
              >
                <s-grid
                  gridTemplateColumns="1fr 150px"
                  gap="small"
                  alignItems="end"
                >
                  <EditorField
                    label="Internal Name"
                    value={f.title}
                    onInput={(e) => set("title", e.currentTarget.value)}
                  />
                  <EditorSelect
                    label="Status"
                    labelAccessibilityVisibility="exclusive"
                    value={f.status}
                    onChange={(e) =>
                      set("status", e.currentTarget.value as Status)
                    }
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </EditorSelect>
                </s-grid>
              </Card>

              {f.buildMode === "GUIDED" ? (
                <section className="pp-editor-card pp-editor-standalone">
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
                        onClick={() =>
                          f.modules.length ? pickProducts(0) : pickProducts()
                        }
                      />
                      <span>to</span>
                      <SentenceChip
                        text={audienceText}
                        onClick={() => {
                          setSpendDraft(
                            simpleSpend ? String(simpleSpend.amount) : "",
                          );
                          setAudienceDraft(
                            f.audience === "FILTER" && f.conditions.length
                              ? "SPEND"
                              : "ALL",
                          );
                          open("audience-modal");
                        }}
                      />
                      <span>at</span>
                      <SentenceChip
                        text={discountSummary(f, money)}
                        empty={
                          f.discountType !== "BUY_X_GET_Y" &&
                          !(f.discountValue > 0)
                        }
                        onClick={() => open("strategy-discount-modal")}
                      />
                    </div>
                    <s-text color="subdued">
                      Click any highlighted field to set it up - the sentence
                      updates as you build.
                    </s-text>
                  </s-stack>
                </section>
              ) : (
                <>
                  {/* Who should see this upsell */}
                  <section className="pp-editor-card pp-editor-standalone">
                    <s-stack gap="base">
                      <s-stack
                        direction="inline"
                        justifyContent="space-between"
                        alignItems="center"
                      >
                        <s-stack
                          direction="inline"
                          gap="small-200"
                          alignItems="center"
                        >
                          <h2 className="pp-editor-section-title">
                            Who should see this upsell?
                          </h2>
                          <s-tooltip id="who-tip">
                            Filters use the order the customer just placed.
                          </s-tooltip>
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
                          <s-text color="subdued">
                            Set conditions to control which customers are
                            eligible for this upsell.
                          </s-text>
                          <EditorChoiceList
                            label="Audience"
                            labelAccessibilityVisibility="exclusive"
                            values={[f.audience]}
                            onChange={(e) =>
                              set(
                                "audience",
                                ((
                                  e.currentTarget as unknown as {
                                    values: string[];
                                  }
                                ).values[0] ?? "ALL") as "ALL" | "FILTER",
                              )
                            }
                          >
                            <EditorChoice value="ALL">
                              Show to all customers{" "}
                              <s-badge>Recommended</s-badge>
                              <s-text slot="details">
                                Every customer who reaches this surface will see
                                the offer.
                              </s-text>
                            </EditorChoice>
                            <EditorChoice value="FILTER">
                              Filter to specific customers
                              <s-text slot="details">
                                Only customers who match the filters below will
                                see this offer.
                              </s-text>
                            </EditorChoice>
                          </EditorChoiceList>
                          {f.audience === "FILTER" ? (
                            <s-stack gap="small">
                              <s-stack direction="inline">
                                <s-button
                                  variant="primary"
                                  icon="plus"
                                  commandFor="filter-menu"
                                >
                                  Add filter
                                </s-button>
                                <s-menu
                                  id="filter-menu"
                                  accessibilityLabel="Filters"
                                >
                                  <s-button
                                    onClick={() => addCondition("ORDER_TOTAL")}
                                  >
                                    Order Total
                                  </s-button>
                                  <s-button
                                    onClick={() => addCondition("PRODUCTS")}
                                  >
                                    Products in order
                                  </s-button>
                                </s-menu>
                              </s-stack>
                              {f.conditions.map((c, i) => {
                                const isOpen = !collapsed.includes(i);
                                return (
                                  <div className="pp-filter" key={i}>
                                    <div className="pp-filter-head">
                                      <s-button
                                        variant="tertiary"
                                        icon={
                                          isOpen ? "chevron-up" : "chevron-down"
                                        }
                                        accessibilityLabel={
                                          isOpen
                                            ? "Collapse filter"
                                            : "Expand filter"
                                        }
                                        onClick={() =>
                                          setCollapsed((x) =>
                                            isOpen
                                              ? [...x, i]
                                              : x.filter((y) => y !== i),
                                          )
                                        }
                                      />
                                      <span className="grow">
                                        {c.type === "ORDER_TOTAL"
                                          ? "Order Total"
                                          : "Products in order"}
                                      </span>
                                      <EditorSelect
                                        label="Group"
                                        labelAccessibilityVisibility="exclusive"
                                        value={String(c.group)}
                                        onChange={(e) =>
                                          setCondition(i, {
                                            ...c,
                                            group: Number(
                                              e.currentTarget.value,
                                            ),
                                          })
                                        }
                                      >
                                        {[1, 2, 3].map((g) => (
                                          <option key={g} value={String(g)}>
                                            Group {g}
                                          </option>
                                        ))}
                                      </EditorSelect>
                                      <s-button
                                        variant="tertiary"
                                        icon="delete"
                                        accessibilityLabel="Remove filter"
                                        onClick={() =>
                                          set(
                                            "conditions",
                                            f.conditions.filter(
                                              (_, j) => j !== i,
                                            ),
                                          )
                                        }
                                      />
                                    </div>
                                    {isOpen && c.type === "ORDER_TOTAL" ? (
                                      <>
                                        <s-text color="subdued">
                                          Rule is met when the order total
                                          matches the condition.
                                        </s-text>
                                        <EditorSelect
                                          label="Condition"
                                          labelAccessibilityVisibility="exclusive"
                                          value={c.op}
                                          onChange={(e) =>
                                            setCondition(i, {
                                              ...c,
                                              op:
                                                e.currentTarget.value === "LTE"
                                                  ? "LTE"
                                                  : "GTE",
                                            })
                                          }
                                        >
                                          <option value="GTE">
                                            at least (≥)
                                          </option>
                                          <option value="LTE">
                                            at most (≤)
                                          </option>
                                        </EditorSelect>
                                        <EditorField
                                          type="number"
                                          label="Amount (shop currency)"
                                          min={0}
                                          value={String(c.amount)}
                                          onInput={(e) =>
                                            setCondition(i, {
                                              ...c,
                                              amount: Math.max(
                                                0,
                                                Number(e.currentTarget.value) ||
                                                  0,
                                              ),
                                            })
                                          }
                                        />
                                      </>
                                    ) : null}
                                    {isOpen && c.type === "PRODUCTS" ? (
                                      <>
                                        <s-text color="subdued">
                                          Rule is met when the order contains at
                                          least one of these products.
                                        </s-text>
                                        {c.titles.length ? (
                                          <div className="pp-pills">
                                            {c.titles.map((t, j) => (
                                              <span
                                                className="pp-pill"
                                                key={c.ids[j] ?? t}
                                              >
                                                {t}
                                              </span>
                                            ))}
                                          </div>
                                        ) : null}
                                        <s-stack direction="inline">
                                          <s-button
                                            onClick={() =>
                                              pickConditionProducts(i)
                                            }
                                          >
                                            {c.ids.length
                                              ? "Edit products"
                                              : "Choose products"}
                                          </s-button>
                                        </s-stack>
                                      </>
                                    ) : null}
                                  </div>
                                );
                              })}
                              {f.conditions.length > 1 ? (
                                <s-text color="subdued">
                                  Filters in the same group must all match; any
                                  one group matching is enough.
                                </s-text>
                              ) : null}
                            </s-stack>
                          ) : null}
                        </>
                      ) : null}
                    </s-stack>
                  </section>

                  {/* What to offer */}
                  <section className="pp-editor-card pp-editor-standalone">
                    <s-stack gap="base">
                      <s-stack gap="small-300">
                        <s-stack
                          direction="inline"
                          gap="small-200"
                          alignItems="center"
                        >
                          <h2 className="pp-editor-section-title">
                            What to offer
                          </h2>
                          <s-tooltip id="offer-tip">
                            The first product that isn&apos;t already in the
                            order is offered.
                          </s-tooltip>
                          <s-icon type="info" interestFor="offer-tip" />
                        </s-stack>
                        <s-text color="subdued">
                          Select which products will be recommended to customers
                          when this strategy applies. The order here determines
                          which product is shown first in checkout-drag to
                          reorder.
                        </s-text>
                      </s-stack>
                      <s-stack direction="inline">
                        <s-button
                          variant="primary"
                          icon="plus"
                          commandFor="module-menu"
                        >
                          Add module
                        </s-button>
                        <s-menu id="module-menu" accessibilityLabel="Modules">
                          <s-button onClick={() => pickProducts()}>
                            Single Product Upsell
                          </s-button>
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
                              if (
                                e.key === "ArrowUp" ||
                                e.key === "ArrowDown"
                              ) {
                                e.preventDefault();
                                moveModule(
                                  i,
                                  e.key === "ArrowUp" ? i - 1 : i + 1,
                                );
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
                            <span title={m.title}>
                              Show a specific product as an upsell offer.
                            </span>
                          </div>
                          <s-button onClick={() => open(`configure-${i}`)}>
                            Configure
                          </s-button>
                          <s-button
                            variant="tertiary"
                            icon="delete"
                            accessibilityLabel={`Remove ${m.title}`}
                            onClick={() =>
                              set(
                                "modules",
                                f.modules.filter((_, j) => j !== i),
                              )
                            }
                          />
                          <s-modal
                            id={`configure-${i}`}
                            heading="Single Product Upsell"
                          >
                            <s-stack gap="base">
                              <s-stack
                                direction="inline"
                                gap="base"
                                alignItems="center"
                              >
                                {m.image ? (
                                  <s-thumbnail
                                    src={m.image}
                                    alt=""
                                    size="base"
                                  />
                                ) : null}
                                <s-stack gap="none">
                                  <s-text type="strong">{m.title}</s-text>
                                  {m.price ? (
                                    <s-text color="subdued">
                                      {money(m.price)}
                                    </s-text>
                                  ) : null}
                                </s-stack>
                              </s-stack>
                              <s-stack direction="inline">
                                <s-button onClick={() => pickProducts(i)}>
                                  Change product
                                </s-button>
                              </s-stack>
                              <s-divider />
                              <s-text color="subdued">
                                Texts for this strategy
                              </s-text>
                              <EditorField
                                label="Headline"
                                value={f.headline}
                                maxLength={80}
                                onInput={(e) =>
                                  set("headline", e.currentTarget.value)
                                }
                              />
                              <EditorField
                                multiline
                                label="Description"
                                rows={2}
                                value={f.description}
                                maxLength={300}
                                onInput={(e) =>
                                  set("description", e.currentTarget.value)
                                }
                              />
                              <EditorField
                                label="Button text"
                                value={f.buttonText}
                                maxLength={30}
                                onInput={(e) =>
                                  set("buttonText", e.currentTarget.value)
                                }
                              />
                            </s-stack>
                            <s-button
                              slot="primary-action"
                              commandFor={`configure-${i}`}
                              command="--hide"
                            >
                              Done
                            </s-button>
                          </s-modal>
                        </div>
                      ))}
                      {!f.modules.length ? (
                        <s-text color="subdued">
                          No products yet. Add a module to choose what to offer.
                        </s-text>
                      ) : null}
                    </s-stack>
                  </section>

                  {/* Discount */}
                  <Card
                    heading="Strategy Discount"
                    description="Offer a unique discount if customers add products from this strategy."
                  >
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
                            style={
                              {
                                "--fill": `${f.discountValue}%`,
                              } as React.CSSProperties
                            }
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
                    <EditorField
                      label="Discount code"
                      icon="discount"
                      readOnly
                      value={f.discountCode}
                      placeholder="No code"
                      details="The discount name customers will see in their cart"
                    />
                    <s-stack direction="inline" gap="small">
                      <s-button onClick={() => open("strategy-discount-modal")}>
                        Edit discount
                      </s-button>
                      <s-button
                        variant="tertiary"
                        onClick={() =>
                          setF((p) => ({
                            ...p,
                            discountValue: 0,
                            discountCode: "",
                          }))
                        }
                      >
                        Remove discount
                      </s-button>
                    </s-stack>
                  </Card>

                  <Card
                    heading="Quantity Limits"
                    description="Limit how many discounted products customers can add from this strategy."
                  >
                    <EditorField
                      type="number"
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
                        <s-button
                          variant="tertiary"
                          onClick={() => set("maxQuantity", null)}
                        >
                          Remove quantity limit
                        </s-button>
                      </s-stack>
                    ) : null}
                  </Card>

                  <Card
                    heading={
                      <>
                        Product Offer Behavior{" "}
                        <s-tooltip id="behavior-tip">
                          What a customer sees once every product here has been
                          offered.
                        </s-tooltip>
                        <s-icon
                          type="info"
                          interestFor="behavior-tip"
                          size="small"
                        />
                      </>
                    }
                    description="Define what happens after showing all products in this strategy."
                  >
                    <EditorChoiceList
                      label="Behavior"
                      labelAccessibilityVisibility="exclusive"
                      values={[f.offerBehavior]}
                      onChange={(e) =>
                        set(
                          "offerBehavior",
                          ((e.currentTarget as unknown as { values: string[] })
                            .values[0] ??
                            "RESHOW") as StrategyForm["offerBehavior"],
                        )
                      }
                    >
                      <EditorChoice value="RESHOW">
                        Re-show products <s-badge>Recommended</s-badge>
                        <s-text slot="details">
                          Continue showing products after all products have been
                          shown once.
                        </s-text>
                      </EditorChoice>
                      <EditorChoice value="FALLBACK">
                        Use fallback strategy
                        <s-text slot="details">
                          Use fallback strategy products after all products have
                          been shown once.
                        </s-text>
                      </EditorChoice>
                      <EditorChoice value="NONE">
                        Don&apos;t show any
                        <s-text slot="details">
                          After all products have been shown once, don&apos;t
                          show any offers.
                        </s-text>
                      </EditorChoice>
                    </EditorChoiceList>
                    {f.offerBehavior === "FALLBACK" ? (
                      <EditorSelect
                        label="Fallback strategy"
                        value={f.fallbackOfferId}
                        onChange={(e) =>
                          set("fallbackOfferId", e.currentTarget.value)
                        }
                      >
                        <option value="">Choose a strategy</option>
                        {d.others.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.title}
                          </option>
                        ))}
                      </EditorSelect>
                    ) : null}
                  </Card>
                </>
              )}

              {/* Before you publish */}
              <section className="pp-editor-card pp-editor-standalone">
                <s-stack gap="small">
                  <s-text type="strong">Before you publish</s-text>
                  {issues.length ? (
                    issues.map((i) => (
                      <s-stack
                        direction="inline"
                        gap="small"
                        alignItems="center"
                        key={i}
                      >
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
              </section>

              {/* Schedule */}
              <Card
                heading="Schedule"
                description="Leave these empty to go live as soon as you save."
              >
                {(
                  [
                    {
                      label: "Goes live",
                      date: "startDate",
                      time: "startTime",
                      required: f.status === "SCHEDULED",
                    },
                    {
                      label: "Turns off",
                      date: "endDate",
                      time: "endTime",
                      required: false,
                    },
                  ] as const
                ).map((row) => (
                  <s-stack gap="small-300" key={row.label}>
                    <s-text type="strong">
                      {row.label}
                      {row.required ? (
                        <span style={{ color: "#c5280c" }}> *</span>
                      ) : null}
                    </s-text>
                    <div className="pp-sched">
                      <span className="pp-field">
                        <s-icon type="calendar" size="small" />
                        <input
                          type="date"
                          aria-label={`${row.label} date`}
                          value={f[row.date]}
                          onChange={(e) => set(row.date, e.target.value)}
                        />
                      </span>
                      <span className="pp-field">
                        <s-icon type="clock" size="small" />
                        <select
                          aria-label={`${row.label} time`}
                          value={f[row.time]}
                          onChange={(e) => set(row.time, e.target.value)}
                        >
                          <option value="">--:--</option>
                          {(TIMES.includes(f[row.time]) || !f[row.time]
                            ? TIMES
                            : [...TIMES, f[row.time]].sort()
                          ).map((t) => (
                            <option key={t} value={t}>
                              {time12(t)}
                            </option>
                          ))}
                        </select>
                      </span>
                      <select
                        aria-label="Time zone"
                        value={f.tz}
                        onChange={(e) => set("tz", e.target.value)}
                      >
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
                        onClick={() =>
                          setF((p) => ({
                            ...p,
                            [row.date]: "",
                            [row.time]: "",
                          }))
                        }
                      />
                    </div>
                  </s-stack>
                ))}
                <s-text color="subdued">
                  Saving with a future go-live time sets the strategy to
                  Scheduled - it won&apos;t show offers until then. When the end
                  time passes, it&apos;s paused automatically (reactivate or
                  reschedule any time).
                </s-text>
              </Card>

              <button
                type="button"
                className="pp-toggle"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((v) => !v)}
              >
                <s-icon
                  type={showAdvanced ? "chevron-up" : "chevron-down"}
                  size="small"
                />
                {showAdvanced ? "Hide" : "Show"} Advanced Strategy Settings
              </button>
              <s-stack alignItems="center">
                <s-text color="subdued">
                  These advanced settings let you further customize the
                  strategy.
                </s-text>
              </s-stack>

              {showAdvanced ? (
                <Card
                  heading="One-Click Upsell Settings"
                  description="Customize the appearance and behavior of your one-click upsell offers"
                >
                  <s-divider />
                  <EditorField
                    type="number"
                    label="Countdown Timer: limited time offer duration (minutes)"
                    min={0}
                    max={120}
                    value={
                      f.countdownMinutes == null
                        ? ""
                        : String(f.countdownMinutes)
                    }
                    placeholder="No timer"
                    onInput={(e) => {
                      const n = Math.round(Number(e.currentTarget.value));
                      set("countdownMinutes", n > 0 ? n : null);
                    }}
                  />
                  <EditorChoiceList
                    label="Product Selection"
                    values={[f.productSelection]}
                    onChange={(e) =>
                      set(
                        "productSelection",
                        (e.currentTarget as unknown as { values: string[] })
                          .values[0] === "GRID"
                          ? "GRID"
                          : "FIRST",
                      )
                    }
                  >
                    <EditorChoice value="FIRST">
                      Highlight the first offer (Recommended)
                      <s-text slot="details">
                        Customers can only add one product at a time
                      </s-text>
                    </EditorChoice>
                    <EditorChoice value="GRID">
                      Show all products in a grid
                      <s-text slot="details">
                        Customers can add multiple products and adjust
                        quantities
                      </s-text>
                    </EditorChoice>
                  </EditorChoiceList>
                  <s-divider />
                  <EditorChoiceList
                    label="Free Shipping Product Selection"
                    values={[f.freeShippingPick]}
                    onChange={(e) =>
                      set(
                        "freeShippingPick",
                        (e.currentTarget as unknown as { values: string[] })
                          .values[0] === "SELECTED"
                          ? "SELECTED"
                          : "ANY",
                      )
                    }
                  >
                    <EditorChoice value="SELECTED">
                      Only selected products
                      <s-text slot="details">
                        Only show products you have explicitly configured in
                        modules
                      </s-text>
                    </EditorChoice>
                    <EditorChoice value="ANY">
                      Any product (Recommended)
                      <s-text slot="details">
                        Automatically find the best product to fill the
                        remaining amount for free shipping
                      </s-text>
                    </EditorChoice>
                  </EditorChoiceList>
                </Card>
              ) : null}

              <button
                type="button"
                className="pp-toggle"
                aria-expanded={showGlobal}
                onClick={() => setShowGlobal((v) => !v)}
              >
                <s-icon
                  type={showGlobal ? "chevron-up" : "chevron-down"}
                  size="small"
                />
                {showGlobal ? "Hide" : "Show"} Global Settings
              </button>
              <s-stack alignItems="center">
                <s-text color="subdued">
                  These settings apply across all strategies. You only need to
                  configure them once.
                </s-text>
              </s-stack>

              {showGlobal ? (
                <>
                  <Card
                    heading="Post-Purchase Discounts"
                    description="Set up discounts that will be applied to products when customers add them to their orders."
                  >
                    <s-stack direction="inline" gap="small">
                      <s-button
                        variant="primary"
                        icon="discount"
                        commandFor="global-discount-modal"
                      >
                        Set global discount
                      </s-button>
                      <s-button
                        variant="tertiary"
                        commandFor="product-discounts-modal"
                      >
                        Manage specific products
                      </s-button>
                    </s-stack>
                    <s-text color="subdued">
                      {d.globals.productDiscounts.length
                        ? `${d.globals.productDiscounts.length} product-specific ${d.globals.productDiscounts.length === 1 ? "discount" : "discounts"} configured`
                        : "No product-specific discounts configured"}
                    </s-text>
                    <s-text color="subdued">
                      Current global discount:{" "}
                      {d.globals.globalDiscount
                        ? `${d.globals.globalDiscount}%`
                        : "-"}
                    </s-text>
                  </Card>

                  <Card
                    heading="Hidden Products"
                    description="Identify any products that should never be available for upselling."
                  >
                    <s-stack direction="inline">
                      <s-button
                        variant="primary"
                        icon="hide"
                        onClick={hideProducts}
                      >
                        Hide products
                      </s-button>
                    </s-stack>
                    <s-text color="subdued">
                      {d.globals.hidden.length}{" "}
                      {d.globals.hidden.length === 1 ? "product" : "products"}{" "}
                      currently hidden from being upsold
                    </s-text>
                  </Card>
                </>
              ) : null}
            </div>

            <aside className="pp-ed-aside">
              <div className="pp-editor-preview-heading">
                <span className="pp-editor-icon-tile">
                  <EditorIcon name="eye" />
                </span>
                <h2>Live Preview</h2>
              </div>
              <Preview f={f} currency={d.currency} tab={tab} setTab={setTab} />
              <section
                className="pp-editor-summary"
                aria-labelledby="pp-editor-summary-title"
              >
                <div className="pp-editor-card-heading">
                  <span className="pp-editor-icon-tile">
                    <EditorIcon name="layers" />
                  </span>
                  <h2 id="pp-editor-summary-title">Summary</h2>
                </div>
                <dl>
                  <div>
                    <dt>Status</dt>
                    <dd>{STATUS_LABEL[f.status]}</dd>
                  </div>
                  <div>
                    <dt>Placement</dt>
                    <dd>
                      {PLACEMENT_GROUPS.filter((group) =>
                        groupOn(group, f.placements),
                      )
                        .map((group) => group.label)
                        .join(", ") || "None yet"}
                    </dd>
                  </div>
                  <div>
                    <dt>Audience</dt>
                    <dd>
                      {f.audience === "ALL"
                        ? "All customers"
                        : "Filtered customers"}
                    </dd>
                  </div>
                  <div>
                    <dt>Discount</dt>
                    <dd>{discountSummary(f, money)}</dd>
                  </div>
                  <div>
                    <dt>Maximum quantity</dt>
                    <dd>{f.maxQuantity ?? "No limit"}</dd>
                  </div>
                </dl>
              </section>
            </aside>
          </div>
        </div>
      </Form>

      {/* Guided sentence: audience */}
      <s-modal id="audience-modal" heading="Who should see this upsell?">
        <s-stack gap="base">
          {f.audience === "FILTER" && f.conditions.length && !simpleSpend ? (
            <s-banner tone="info">
              This strategy uses {f.conditions.length} filters. Edit them in the
              Advanced builder, or pick an option below to replace them.
            </s-banner>
          ) : null}
          <EditorChoiceList
            label="Audience"
            labelAccessibilityVisibility="exclusive"
            values={[audienceDraft]}
            onChange={(e) =>
              setAudienceDraft(
                (e.currentTarget as unknown as { values: string[] })
                  .values[0] === "SPEND"
                  ? "SPEND"
                  : "ALL",
              )
            }
          >
            <EditorChoice value="ALL">All customers</EditorChoice>
            <EditorChoice value="SPEND">
              Customers who spend over an amount
            </EditorChoice>
          </EditorChoiceList>
          {audienceDraft === "SPEND" ? (
            <EditorField
              type="number"
              label={`Order total at least (${d.currency})`}
              min={0}
              value={spendDraft}
              onInput={(e) => setSpendDraft(e.currentTarget.value)}
            />
          ) : null}
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => {
            if (audienceDraft === "ALL")
              setF((p) => ({ ...p, audience: "ALL", conditions: [] }));
            else
              setF((p) => ({
                ...p,
                audience: "FILTER",
                conditions: [
                  {
                    type: "ORDER_TOTAL",
                    op: "GTE",
                    amount: Math.max(0, Number(spendDraft) || 0),
                    group: 1,
                  },
                ],
              }));
            close("audience-modal");
          }}
        >
          Apply
        </s-button>
        <s-button
          slot="secondary-actions"
          commandFor="audience-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Strategy discount (Edit discount / guided "at") */}
      <s-modal id="strategy-discount-modal" heading="Strategy Discount">
        <s-stack gap="base">
          <EditorChoiceList
            label="Discount type"
            labelAccessibilityVisibility="exclusive"
            values={[f.discountType]}
            onChange={(e) => {
              const t =
                (e.currentTarget as unknown as { values: string[] })
                  .values[0] ?? "PERCENTAGE";
              setF((p) => ({
                ...p,
                discountType: t,
                discountValue: t === p.discountType ? p.discountValue : 0,
              }));
            }}
          >
            <EditorChoice value="PERCENTAGE">Percentage off</EditorChoice>
            {f.discountType === "FIXED_AMOUNT" ? (
              <EditorChoice value="FIXED_AMOUNT">Amount off</EditorChoice>
            ) : null}
            <EditorChoice value="SET_PRICE">Set price</EditorChoice>
            <EditorChoice value="BUY_X_GET_Y">Buy X, get Y</EditorChoice>
          </EditorChoiceList>

          {f.discountType === "PERCENTAGE" ? (
            <EditorField
              type="number"
              label="Discount percentage"
              prefix="%"
              min={0}
              max={100}
              value={String(f.discountValue)}
              onInput={(e) =>
                set(
                  "discountValue",
                  Math.max(
                    0,
                    Math.min(100, Number(e.currentTarget.value) || 0),
                  ),
                )
              }
            />
          ) : null}
          {f.discountType === "FIXED_AMOUNT" ? (
            <EditorField
              type="number"
              label="Amount off"
              min={0}
              value={String(f.discountValue)}
              onInput={(e) =>
                set(
                  "discountValue",
                  Math.max(0, Number(e.currentTarget.value) || 0),
                )
              }
            />
          ) : null}
          {f.discountType === "SET_PRICE" ? (
            <EditorField
              type="number"
              label={`Price customers pay (${d.currency})`}
              min={0}
              value={String(f.discountValue)}
              details="If the product already costs less, the lower price is used."
              onInput={(e) =>
                set(
                  "discountValue",
                  Math.max(0, Number(e.currentTarget.value) || 0),
                )
              }
            />
          ) : null}
          {f.discountType === "BUY_X_GET_Y" ? (
            <s-grid gridTemplateColumns="1fr 1fr 1fr" gap="small">
              <EditorField
                type="number"
                label="Buy"
                min={1}
                max={10}
                value={String(f.buyQty)}
                onInput={(e) =>
                  set(
                    "buyQty",
                    Math.max(1, Math.round(Number(e.currentTarget.value) || 1)),
                  )
                }
              />
              <EditorField
                type="number"
                label="Get"
                min={1}
                max={10}
                value={String(f.getQty)}
                onInput={(e) =>
                  set(
                    "getQty",
                    Math.max(1, Math.round(Number(e.currentTarget.value) || 1)),
                  )
                }
              />
              <EditorField
                type="number"
                label="At % off"
                min={0}
                max={100}
                suffix="%"
                value={String(f.getPercent)}
                onInput={(e) =>
                  set(
                    "getPercent",
                    Math.max(
                      0,
                      Math.min(100, Number(e.currentTarget.value) || 0),
                    ),
                  )
                }
              />
            </s-grid>
          ) : null}

          {f.discountType === "PERCENTAGE" ||
          f.discountType === "FIXED_AMOUNT" ? (
            <>
              <EditorChoiceList
                label="If the product is already on sale"
                values={[f.stackWithSale ? "STACK" : "ONCE"]}
                onChange={(e) =>
                  set(
                    "stackWithSale",
                    (e.currentTarget as unknown as { values: string[] })
                      .values[0] === "STACK",
                  )
                }
              >
                <EditorChoice value="STACK">
                  Give my discount on top of the sale
                </EditorChoice>
                <EditorChoice value="ONCE">
                  Don&apos;t discount it twice
                </EditorChoice>
              </EditorChoiceList>
              <s-box padding="base" background="subdued" borderRadius="base">
                <s-stack gap="small-200">
                  <s-text color="subdued">
                    Say a {money(100)} product is on sale for {money(60)}:
                  </s-text>
                  <s-stack direction="inline" justifyContent="space-between">
                    <s-text>On top of the sale</s-text>
                    <s-text type="strong">
                      {money(
                        discountedPrice(60, { ...f, stackWithSale: true }, 100),
                      )}
                    </s-text>
                  </s-stack>
                  <s-stack direction="inline" justifyContent="space-between">
                    <s-text>Not twice</s-text>
                    <s-text type="strong">
                      {money(
                        discountedPrice(
                          60,
                          { ...f, stackWithSale: false },
                          100,
                        ),
                      )}
                    </s-text>
                  </s-stack>
                </s-stack>
              </s-box>
            </>
          ) : null}
          {f.discountType === "BUY_X_GET_Y" ? (
            <s-text color="subdued">
              Customers pick the quantity on the one-click upsell. For every{" "}
              {f.buyQty + f.getQty} they add, {f.getQty}{" "}
              {f.getPercent >= 100 ? "are free" : `get ${f.getPercent}% off`}.
            </s-text>
          ) : null}

          <EditorField
            label="Discount code"
            icon="discount"
            value={f.discountCode}
            details="The discount name customers will see in their cart"
            onInput={(e) =>
              set(
                "discountCode",
                e.currentTarget.value.toUpperCase().replace(/\s+/g, ""),
              )
            }
          />
          <s-stack direction="inline">
            <s-button
              tone="critical"
              onClick={() => {
                setF((p) => ({
                  ...p,
                  discountType: "PERCENTAGE",
                  discountValue: 0,
                  discountCode: "",
                }));
                close("strategy-discount-modal");
              }}
            >
              Remove discount
            </s-button>
          </s-stack>
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          commandFor="strategy-discount-modal"
          command="--hide"
        >
          Done
        </s-button>
      </s-modal>

      {/* Markets */}
      <s-modal id="markets-modal" heading="Edit markets">
        <s-stack gap="base">
          <s-text color="subdued">
            Leave everything unticked to show the offer in all markets.
          </s-text>
          <s-search-field
            label="Search countries"
            labelAccessibilityVisibility="exclusive"
            placeholder="Search countries"
            value={marketSearch}
            onInput={(e) => setMarketSearch(e.currentTarget.value)}
          />
          <s-box maxBlockSize="320px" overflow="hidden">
            <div style={{ maxHeight: 320, overflowY: "auto" }}>
              <s-stack gap="small-200">
                {d.countries
                  .filter(
                    (c) =>
                      !marketSearch ||
                      `${region(c)} ${c}`
                        .toLowerCase()
                        .includes(marketSearch.toLowerCase()),
                  )
                  .map((c) => (
                    <s-checkbox
                      key={c}
                      label={`${flag(c)} ${region(c)} (${c})`}
                      checked={marketDraft.includes(c)}
                      onChange={() =>
                        setMarketDraft((m) =>
                          m.includes(c) ? m.filter((x) => x !== c) : [...m, c],
                        )
                      }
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
        <s-button
          slot="secondary-actions"
          commandFor="markets-modal"
          command="--hide"
        >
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
              details={
                g.live
                  ? "Shown right after payment, accepted with one click."
                  : "Saved now; this placement starts showing strategies in a later update."
              }
              checked={groupOn(g, placementDraft)}
              onChange={() =>
                setPlacementDraft((p) =>
                  groupOn(g, p)
                    ? p.filter((x) => !g.values.includes(x))
                    : PLACEMENTS.filter(
                        (x) => p.includes(x) || g.values.includes(x),
                      ),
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
        <s-button
          slot="secondary-actions"
          commandFor="placements-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Global discount */}
      <s-modal id="global-discount-modal" heading="Global discount">
        <s-stack gap="base">
          <s-text>
            Used for every strategy that has no discount of its own. Leave empty
            for none.
          </s-text>
          <EditorField
            type="number"
            label="Discount"
            suffix="%"
            min={0}
            max={100}
            value={globalDraft}
            onInput={(e) => setGlobalDraft(e.currentTarget.value)}
          />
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
        <s-button
          slot="secondary-actions"
          commandFor="global-discount-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {/* Product-specific discounts */}
      <s-modal
        id="product-discounts-modal"
        heading="Product-specific discounts"
      >
        <s-stack gap="base">
          <s-text>
            These win over the global discount for strategies without their own
            discount.
          </s-text>
          {pdDraft.map((p, i) => (
            <s-grid
              key={p.id}
              gridTemplateColumns="1fr 110px auto"
              gap="small"
              alignItems="center"
            >
              <s-text>{p.title}</s-text>
              <EditorField
                type="number"
                label={`Discount for ${p.title}`}
                labelAccessibilityVisibility="exclusive"
                suffix="%"
                min={0}
                max={100}
                value={String(p.percent)}
                onInput={(e) =>
                  setPdDraft(
                    pdDraft.map((x, j) =>
                      j === i
                        ? {
                            ...x,
                            percent: Math.max(
                              0,
                              Math.min(100, Number(e.currentTarget.value) || 0),
                            ),
                          }
                        : x,
                    ),
                  )
                }
              />
              <s-button
                variant="tertiary"
                icon="delete"
                accessibilityLabel={`Remove ${p.title}`}
                onClick={() => setPdDraft(pdDraft.filter((_, j) => j !== i))}
              />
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
        <s-button
          slot="secondary-actions"
          commandFor="product-discounts-modal"
          command="--hide"
        >
          Cancel
        </s-button>
      </s-modal>

      {navigation.state === "submitting" ? (
        <s-spinner accessibilityLabel="Saving" />
      ) : null}
    </main>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
