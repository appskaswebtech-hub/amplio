/**
 * Strategy editor → "Products and content" → Content block: the "Add content
 * block" popup (templates and saved blocks, like the reference), the block
 * editor, and BlockView, which draws a block the way the checkout extensions
 * show it (used by the popup, the editor and the strategy's Preview).
 */
import { useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import {
  CONTENT_GROUPS,
  CONTENT_TEMPLATES,
  PAYMENT_METHODS,
  TEMPLATE_BY_TYPE,
  fillReward,
  paddingPx,
  widthPct,
  richParts,
  spacingPx,
  type Align,
  type BlockOf,
  type ContentBlock,
  type ContentTemplate,
  type ContentType,
  type IconRow,
  type Look,
  type TextLook,
  type TextRow,
  type Tone,
} from "../lib/content-blocks";

/** A block of the shop's library (Saved tab, strategy rows). */
export interface SavedBlockItem {
  id: string;
  name: string;
  block: ContentBlock;
  status: "ACTIVE" | "DRAFT";
  /** How many strategies use it. */
  usedBy: number;
}

/* ------------------------------------------------------------------ CSS */

/** Popup (cb-*) and block drawing (cbv-*). The popup's frame is DIALOG_CSS (ap-*). */
export const CONTENT_CSS = `
.cb-dialog{width:min(980px,calc(100vw - 32px));height:min(615px,calc(100vh - 32px))}
.cb-head-l{display:flex;align-items:center;gap:6px;min-width:0}
.cb-back{all:unset;box-sizing:border-box;width:28px;height:28px;border-radius:8px;display:grid;place-items:center;cursor:pointer}
.cb-back:hover{background:#f1f1f1}
.cb-back:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.cb-body{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:366px minmax(0,1fr);column-gap:19px;padding:5px 0 0 18px}
.cb-left{min-height:0;display:flex;flex-direction:column}
.cb-search{flex:none;box-sizing:border-box;display:flex;align-items:center;gap:6px;height:30px;padding:0 10px 0 8px;border:1px solid #d9d9d9;border-radius:10px;background:#fff;color:#616161;cursor:text}
.cb-search:focus-within{border-color:#303030;outline:1px solid #303030}
.cb-search input{all:unset;flex:1;min-width:0;font-family:inherit;font-size:13px;line-height:20px;color:#303030}
.cb-search input::placeholder{color:#8a8a8a}
.cb-tabs{flex:none;display:flex;gap:4px;margin-top:8px}
.cb-tab{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;height:27px;padding:0 10px;border-radius:9px;font-family:inherit;font-size:12px;line-height:16px;font-weight:550;color:#303030;cursor:pointer}
.cb-tab[aria-selected="true"]{background:#ebebeb}
.cb-tab:hover:not([aria-selected="true"]){background:#f7f7f7}
.cb-tab:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.cb-list{flex:1 1 auto;min-height:0;margin-top:11px;padding:0 6px 12px 0;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable}
.cb-group{padding:8px 12px;font-size:13px;line-height:20px;color:#616161}
.cb-row{all:unset;box-sizing:border-box;width:100%;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:12px;padding:10px 13px 10px 14px;border-radius:8px;cursor:pointer;font-family:inherit;font-size:13px;line-height:20px;color:#303030}
.cb-row:hover,.cb-row[data-active]{background:#f7f7f7}
.cb-row[aria-checked="true"]{background:#f1f1f1}
.cb-row:focus-visible{outline:2px solid #005bd3;outline-offset:-2px}
.cb-row-t{display:flex;align-items:center;gap:6px;min-width:0;font-weight:650}
.cb-row-t>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cb-row-s{display:block;color:#616161}
.cb-badge{flex:none;display:inline-flex;align-items:center;height:20px;padding:0 6px;border-radius:6px;background:#8be0f7;color:#0f5f73;font-size:12px;line-height:16px;font-weight:550}
.cb-radio{width:16px;height:16px;box-sizing:border-box;border-radius:50%;border:1px solid #8a8a8a;background:#fff}
[aria-checked="true"]>.cb-radio{border:5px solid #303030}
.cb-saved{display:flex;align-items:center;gap:4px}
.cb-del{all:unset;box-sizing:border-box;width:26px;height:26px;border-radius:7px;display:grid;place-items:center;color:#616161;cursor:pointer}
.cb-del:hover{background:#e3e3e3}
.cb-del:focus-visible{outline:2px solid #005bd3}
.cb-empty{padding:24px 14px;text-align:center;color:#616161;font-size:13px;line-height:20px}
.cb-right{min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:1px 22px 16px 0}
.cb-stage{position:relative;height:290px;border-radius:12px;background:#f7f7f7;display:flex;flex-direction:column;align-items:center;justify-content:safe center;overflow:hidden;padding:12px 16px;box-sizing:border-box}
.cb-stage::after{content:"";position:absolute;left:0;right:0;bottom:0;height:36px;background:linear-gradient(rgba(247,247,247,0),#f7f7f7);pointer-events:none}
.cb-card{flex:none;width:390px;max-width:100%;box-sizing:border-box;padding:24px 36px;border-radius:12px;background:#fff}
.cb-card[data-type="CHECKBOX"],.cb-card[data-type="TEXT_BOX"],.cb-card[data-type="CAMPAIGN_IMAGE"]{padding-left:21px;padding-right:21px}
.cb-info{padding-top:18px;font-size:13px;line-height:20px;color:#303030}
.cb-info-t{display:flex;align-items:center;gap:8px;font-weight:650}
.cb-info-sub{margin:2px 0 0;color:#616161}
.cb-desc{margin:8px 0 0;color:#616161}
.cb-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:20px;margin-top:16px}
.cb-cols h3{margin:0 0 8px;font-size:13px;line-height:20px;font-weight:650}
.cb-cols ul{margin:0;padding-left:16px}
.cb-cols li{margin:0 0 4px}
.cb-foot-l{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px}
.cb-problem{color:#8e1f0b;font-size:12px;line-height:16px}
.cb-note{color:#616161;font-size:12px;line-height:16px}
.cb-draft{flex:none;display:inline-flex;align-items:center;height:20px;padding:0 6px;border-radius:6px;background:#ebebeb;color:#616161;font-size:12px;font-weight:550}
.ap-btn.critical{background:#c70a24;box-shadow:none;color:#fff}
.cb-name{box-sizing:border-box;height:28px;width:200px;padding:0 10px;border:1px solid #8a8a8a;border-radius:8px;font-family:inherit;font-size:13px;color:#303030}
.cb-name:focus{outline:2px solid #005bd3;outline-offset:1px}
/* Editor */
.cb-edit{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:420px minmax(0,1fr);column-gap:19px;padding:5px 0 0 18px}
.cb-form{min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:4px 8px 16px 2px;scrollbar-gutter:stable}
.cb-form-note{margin:0;font-size:13px;line-height:20px;color:#616161}
.cb-items{display:flex;flex-direction:column;gap:8px}
.cb-item{border:1px solid #e3e3e3;border-radius:10px;padding:8px 10px 10px}
.cb-item-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;font-size:12px;line-height:16px;font-weight:650;color:#616161}
.cb-item-tools{display:flex;gap:2px}
.cb-pay-pick{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px}
.cb-tile{flex:none;display:grid;place-items:center;width:36px;height:36px;box-sizing:border-box;border:1px solid #e3e3e3;border-radius:10px;background:#fff}
/* A block as the shopper sees it */
.cbv{font-size:13px;line-height:20px;color:var(--cbv-text,#303030);text-align:start;min-width:0}
.cbv-look{display:flex;flex-direction:column;box-sizing:border-box;border-radius:10px}
.cbv-look[data-style="OUTLINED"]{border:1px solid var(--cbv-border,#d4d4d4);padding:14px}
.cbv-look[data-style="DASHED"]{border:1px dashed var(--cbv-border,#b5b5b5);padding:14px}
.cbv-look[data-style="FILLED"]{background:var(--cbv-fill,#f1f1f1);padding:14px}
.cbv-side{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}
.cbv-side.cbv-al-center{justify-items:center;text-align:center}
.cbv-side.cbv-al-end{justify-items:end;text-align:end}
.cbv-h.thin,.cbv-title.thin{font-weight:400}
.cbv-t-bold{font-weight:650}
.cbv-bars{align-self:stretch}
.cbv-b{font-weight:650}
.cbv-i{font-style:italic}
.cbv-review{display:flex;flex-direction:column;gap:4px;align-items:inherit}
.cbv-review.ruled{border-top:1px solid var(--cbv-border,#e3e3e3);padding-top:12px}
.cbv-star{width:18px;height:18px}
.cbv-star.off{opacity:.25}
.cbv p{margin:0}
.cbv a{color:var(--cbv-accent,#005bd3);text-decoration:underline}
.cbv-col{display:flex;flex-direction:column;gap:16px;min-width:0}
.cbv-al-start{align-items:flex-start;text-align:start}
.cbv-al-center{align-items:center;text-align:center}
.cbv-al-end{align-items:flex-end;text-align:end}
.cbv-irow{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:10px;align-items:center;text-align:start;max-width:100%}
.cbv-irow.no-ic{grid-template-columns:minmax(0,1fr)}
.cbv-h{display:block;font-weight:650}
.cbv-s{display:block;margin-top:1px;font-size:11px;line-height:14px;color:var(--cbv-muted,#616161)}
.cbv-ic{display:inline-grid;place-items:center;flex:none;color:#303030}
.cbv-ic.lg{zoom:2.2}
.cbv-ic.sm{zoom:1.05}
.cbv-pic{width:36px;height:36px;margin:0 4px;object-fit:contain}
.cbv-pic.sm{width:18px;height:18px}
.cbv-title{font-size:15px;line-height:20px;font-weight:600}
.cbv-title.sm{font-size:13.5px;font-weight:600}
.cbv-rule{align-self:stretch;height:1px;background:#d4d4d4;margin:-4px 0 -2px}
.cbv-stars{display:flex;gap:1px}
.cbv-quote{font-size:13px;line-height:19px}
.cbv-by{font-size:11px;line-height:14px;color:var(--cbv-muted,#616161)}
.cbv-pays{display:flex;flex-wrap:wrap;gap:16px}
.cbv-pay{position:relative;display:inline-grid;place-items:center;width:36px;height:24px;box-sizing:border-box;border-radius:4px;border:1px solid #e3e3e3;overflow:hidden;font-size:8px;line-height:9px;font-weight:800;letter-spacing:.2px;white-space:nowrap}
.cbv-pay.fill{border-color:transparent}
.cbv-mc{display:flex}
.cbv-mc i{width:11px;height:11px;border-radius:50%;opacity:.95}
.cbv-mc i+i{margin-left:-4px}
.cbv-small{font-size:11px;line-height:14px;color:#616161}
.cbv-list{display:flex;flex-direction:column;gap:12px}
.cbv-li{display:grid;grid-template-columns:20px minmax(0,1fr);column-gap:10px;align-items:center}
.cbv-faq{display:flex;flex-direction:column;gap:10px}
.cbv-faq .cbv-look{gap:0}
.cbv-q{display:inline-flex;align-items:center;gap:8px}
.cbv-faq-open p{margin-top:4px}
.cbv-faq-sep{border-top:1px solid var(--cbv-border,#e3e3e3);margin-top:10px;padding-top:10px}
.cbv-faq summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:600;cursor:pointer}
.cbv-faq summary::-webkit-details-marker{display:none}
.cbv-faq summary::after{content:"";flex:none;width:6px;height:6px;border:solid #616161;border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg)}
.cbv-faq details[open] summary::after{transform:translateY(2px) rotate(-135deg)}
.cbv-faq details p{margin-top:6px}
.cbv-banner{display:grid;grid-template-columns:20px minmax(0,1fr) auto;column-gap:10px;padding:10px 12px;border-radius:10px;background:#ebebeb;text-align:start}
.cbv-banner[data-tone="success"]{background:#cdfee1}
.cbv-banner[data-tone="warning"]{background:#fff1e3}
.cbv-banner[data-tone="critical"]{background:#fee9e8}
.cbv-banner b{display:block;font-weight:600}
.cbv-banner .x{color:#616161}
.cbv-rows{display:flex;flex-direction:column;gap:8px}
.cbv-trow{display:flex;align-items:center;gap:8px}
.cbv-trow.al-center{justify-content:center;text-align:center}
.cbv-trow.al-end{justify-content:flex-end;text-align:end}
.cbv-trow>p{min-width:0}
.cbv-t-heading{font-size:14px;line-height:20px;font-weight:600}
.cbv-t-small{font-size:11px;line-height:14px}
.cbv-tone-neutral{color:#616161}
.cbv-tone-info{color:#005bd3}
.cbv-tone-success{color:#0c5132}
.cbv-tone-warning{color:#8a6116}
.cbv-tone-critical{color:#8e1f0b}
.cbv-check{display:grid;grid-template-columns:16px minmax(0,1fr);column-gap:10px;align-items:start}
.cbv-box{width:16px;height:16px;box-sizing:border-box;margin-top:1px;border:1px solid #8a8a8a;border-radius:4px;background:#fff}
.cbv-dot{border-radius:50%}
.cbv-field{box-sizing:border-box;min-height:40px;padding:10px 12px;border:1px solid #8a8a8a;border-radius:8px;color:#8a8a8a}
.cbv-field.tall{min-height:82px}
.cbv-intro{display:flex;flex-direction:column;gap:2px}
.cbv-intro.big{gap:6px}
.cbv-opts{display:flex;flex-direction:column;gap:8px}
.cbv-bars{display:grid;gap:6px}
.cbv-bar{height:4px;border-radius:2px;background:#f1f1f1;overflow:hidden}
.cbv-bar>i{display:block;height:100%;background:#005bd3;border-radius:2px}
.cbv-tier{display:flex;flex-direction:column;align-items:center;gap:2px;margin-top:8px;font-size:11px;line-height:14px;color:#616161;text-align:center}
.cbv-tier>span{display:flex;align-items:center;gap:5px}
.cbv-tier.done>b{color:#303030}
.cbv-tier>b{font-weight:400}
.cbv-img{display:block;max-width:100%;border-radius:8px}
.cbv-img.fill{width:100%}
.cbv-art{position:relative;width:100%;aspect-ratio:3.5/1;border-radius:8px;overflow:hidden;background:linear-gradient(100deg,#efe7ef 0%,#f3c6ec 38%,#eec2ea 70%,#e4d8f0 100%);display:flex;align-items:center;justify-content:center;gap:10px;font-family:Arial,Helvetica,sans-serif}
.cbv-art b{font-size:31px;line-height:28px;font-weight:900;letter-spacing:-.5px;color:#111;text-align:left}
.cbv-art span{display:grid;place-items:center;padding:8px 12px;border-radius:999px;background:#fff;border:2.5px solid #111;font-size:14px;line-height:14px;font-weight:900;color:#111;text-align:center}
.cbv-art::before,.cbv-art::after{content:"";position:absolute;bottom:-8px;width:44px;height:58px;border-radius:6px;background:#faf7f2;box-shadow:0 2px 6px rgba(0,0,0,.12)}
.cbv-art::before{left:12px}
.cbv-art::after{right:16px;width:32px;height:66px;border-radius:10px 10px 4px 4px}
.cbv-ph{display:grid;place-items:center;gap:4px;width:170px;max-width:100%;height:110px;border-radius:8px;background:#f1f1f1;color:#8a8a8a;font-size:11px}
/* The strategy's Preview: blocks above the products */
.pv-blocks{display:flex;flex-direction:column;gap:14px;min-width:0}
`;

/* -------------------------------------------------------------- drawing */

/** Checkout icons the admin icon set draws blank, and the admin icon drawn instead. */
const ADMIN_ICON: Record<string, string> = {
  truck: "delivery",
  delivered: "delivery",
  reorder: "reset",
  savings: "cash-dollar",
  "star-half": "star",
  "info-filled": "info",
  "alert-triangle-filled": "alert-triangle",
  "x-circle-filled": "x-circle",
  geolocation: "location",
  empty: "",
};

/** The admin icon that draws a checkout icon name ("" when there is none). */
export const adminIcon = (icon: string) => ADMIN_ICON[icon] ?? icon;

/** Admin icon for a checkout icon name. */
function Ic({ icon, tone = "auto", size = "base", image }: { icon: string; tone?: Tone; size?: "sm" | "base" | "lg"; image?: string }) {
  if (image) return <img className={`cbv-pic${size === "lg" ? "" : " sm"}`} src={image} alt="" />;
  const type = ADMIN_ICON[icon] ?? icon;
  if (!type) return null;
  return (
    <span className={`cbv-ic${size === "base" ? "" : ` ${size}`}`}>
      <s-icon
        type={type as never}
        tone={tone === "auto" ? undefined : tone === "warning" ? "caution" : tone}
      />
    </span>
  );
}

/** Small brand-coloured stand-ins for the payment icons checkout shows. */
const PAY_LOOK: Record<string, { bg: string; fg: string; text: ReactNode; italic?: boolean }> = {
  visa: { bg: "#1434cb", fg: "#fff", text: "VISA", italic: true },
  mastercard: { bg: "#252525", fg: "#fff", text: "mc" },
  "american-express": { bg: "#1f72cd", fg: "#fff", text: "AMEX" },
  paypal: { bg: "#fff", fg: "#003087", text: "PayPal", italic: true },
  "apple-pay": {
    bg: "#fff",
    fg: "#000",
    text: (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 1, fontSize: 9, fontWeight: 600 }}>
        <svg width="7" height="8" viewBox="0 0 7 8" aria-hidden="true">
          <circle cx="3.5" cy="5" r="3" fill="#000" />
          <ellipse cx="4.4" cy="1.2" rx=".8" ry="1.2" transform="rotate(35 4.4 1.2)" fill="#000" />
        </svg>
        Pay
      </span>
    ),
  },
  "google-pay": { bg: "#fff", fg: "#3c4043", text: "G Pay" },
  "shop-pay": { bg: "#5a31f4", fg: "#fff", text: "shop" },
  klarna: { bg: "#ffb3c7", fg: "#0b051d", text: "Klarna." },
  maestro: { bg: "#fff", fg: "#fff", text: "maestro" },
  discover: { bg: "#fff", fg: "#231f20", text: "DISCOVER" },
  "diners-club": { bg: "#fff", fg: "#0079be", text: "Diners" },
  jcb: { bg: "#fff", fg: "#0e4c96", text: "JCB" },
  unionpay: { bg: "#e21836", fg: "#fff", text: "UnionPay" },
  afterpay: { bg: "#b2fce4", fg: "#000", text: "afterpay" },
  amazon: { bg: "#232f3e", fg: "#fff", text: "amazon" },
  venmo: { bg: "#3d95ce", fg: "#fff", text: "venmo" },
  ideal: { bg: "#fff", fg: "#cc0066", text: "iDEAL" },
  bancontact: { bg: "#fff", fg: "#005498", text: "Bancontact" },
  mobilepay: { bg: "#5a78ff", fg: "#fff", text: "MobilePay" },
  dankort: { bg: "#fff", fg: "#ed1c24", text: "Dankort" },
};

export function PayIcon({ id }: { id: string }) {
  const look = PAY_LOOK[id] ?? { bg: "#fff", fg: "#303030", text: id };
  const label = PAYMENT_METHODS.find((p) => p.id === id)?.label ?? id;
  const filled = look.bg !== "#fff";
  return (
    <span
      className={`cbv-pay${filled ? " fill" : ""}`}
      style={{ background: look.bg, color: look.fg, fontStyle: look.italic ? "italic" : undefined }}
      title={label}
      aria-label={label}
      role="img"
    >
      {id === "mastercard" || id === "maestro" ? (
        <span className="cbv-mc">
          <i style={{ background: "#eb001b" }} />
          <i style={{ background: id === "maestro" ? "#00a2e5" : "#f79e1b" }} />
        </span>
      ) : (
        look.text
      )}
    </span>
  );
}

const money = (n: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currency || "USD",
      minimumFractionDigits: n % 1 ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${n} ${currency}`;
  }
};

/** Where the preview's Rewards bar stands: part way to the second reward. */
function demoValue(b: BlockOf<"REWARDS">) {
  const t = b.tiers;
  if (!t.length) return 0;
  if (t.length === 1) return Math.round(t[0].amount * 0.6 * 100) / 100;
  const v = t[0].amount + (t[1].amount - t[0].amount) * 0.46;
  return b.basis === "SUBTOTAL" ? Math.round(v) : Math.max(t[0].amount, Math.round(v));
}

/** Where an icon pick draws from: own image / app icon, else Iconoir in its colour. */
export const iconSrc = (p: { image?: string; iconoir?: string; color?: string }) =>
  p.image
    ? p.image
    : p.iconoir
      ? `/icons/iconoir/${p.iconoir}.svg?c=${(p.color || "#323232").replace("#", "")}`
      : "";

/** Words with **bold** and [links] (links aren't followed in the admin). */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {richParts(text).map((p, i) =>
        p.href ? (
          <a key={i} href={p.href} onClick={(e) => e.preventDefault()}>
            {p.text}
          </a>
        ) : p.bold ? (
          <b key={i}>{p.text}</b>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function IconRowView({ r, bold = true }: { r: IconRow; bold?: boolean }) {
  const src = iconSrc(r);
  const has = !!(src || r.icon);
  return (
    <div className={`cbv-irow${has ? "" : " no-ic"}`}>
      {src ? <img className="cbv-pic" src={src} alt="" /> : r.icon ? <Ic icon={r.icon} tone={r.tone} size="lg" /> : null}
      <span>
        {r.headline ? <span className={`cbv-h${bold ? "" : " thin"}`}>{r.headline}</span> : null}
        {r.text ? (
          <span className="cbv-s">
            <Rich text={r.text} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** Customize → Look: the block's frame (plain, outlined, dashed, filled) and the gap between its rows. */
function LookBox({ look, children, className = "", style }: { look: Look; children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={`cbv cbv-look ${className}`} data-style={look.style} style={{ gap: spacingPx(look), ...style }}>
      {children}
    </div>
  );
}

const TEXT_LOOK_CLASS: Record<TextLook, string> = { REGULAR: "", BOLD: "cbv-b", ITALIC: "cbv-i", SMALL: "cbv-small" };

const alignClass = (a: Align) => `cbv-al-${a}`;

/**
 * One block as shoppers see it. `demo`: no real cart or order, so the Rewards
 * bar stands part way and image blocks without a picture show a sample.
 */
export function BlockView({ b, currency, demo = false }: { b: ContentBlock; currency: string; demo?: boolean }) {
  switch (b.type) {
    case "TRUST_BADGES":
      return (
        <LookBox look={b} className={b.layout === "SIDE" ? `cbv-side ${alignClass(b.align)}` : `cbv-col ${alignClass(b.align)}`}>
          {b.items.map((r, i) => (
            <IconRowView key={i} r={r} bold={b.boldHeadings} />
          ))}
        </LookBox>
      );
    case "REVIEW": {
      const star = iconSrc(b.star);
      return (
        <LookBox look={b} className={`cbv-col ${alignClass(b.align)}`}>
          {b.items.map((r, i) => (
            <div key={i} className={`cbv-review${i && b.dividers === "BETWEEN" ? " ruled" : ""}`}>
              <span className="cbv-stars" role="img" aria-label={`${r.rating} out of 5 stars`}>
                {[1, 2, 3, 4, 5].map((n) =>
                  star ? (
                    <img key={n} className={`cbv-star${n <= r.rating ? "" : " off"}`} src={star} alt="" />
                  ) : (
                    <Ic key={n} icon={n <= r.rating ? "star-filled" : "star"} size="sm" />
                  ),
                )}
              </span>
              {r.title ? <p className={TEXT_LOOK_CLASS[b.titleStyle]}>{r.title}</p> : null}
              {r.quote ? (
                <p className={TEXT_LOOK_CLASS[b.reviewStyle]}>
                  <Rich text={r.quote} />
                </p>
              ) : null}
              {r.author ? <p className={`cbv-by ${TEXT_LOOK_CLASS[b.nameStyle]}`}>{r.author}</p> : null}
            </div>
          ))}
        </LookBox>
      );
    }
    case "REASSURANCE":
      return (
        <LookBox look={b} className={`cbv-col ${alignClass(b.align)}`}>
          {b.heading ? <p className={`cbv-title${b.boldHeadings ? "" : " thin"}`}>{b.heading}</p> : null}
          <span className="cbv-rule" />
          {b.items.map((r, i) => (
            <IconRowView key={i} r={r} bold={b.boldHeadings} />
          ))}
        </LookBox>
      );
    case "PAYMENT_ICONS":
      return (
        <LookBox look={b} className={`cbv-col ${alignClass(b.align)}`} style={{ gap: 8 }}>
          <div className="cbv-pays" style={{ justifyContent: b.align === "center" ? "center" : b.align === "end" ? "flex-end" : "flex-start" }}>
            {b.text && b.align !== "center" ? <span className="cbv-small">{b.text}</span> : null}
            {b.icons.map((id) => (
              <PayIcon key={id} id={id} />
            ))}
          </div>
          {b.text && b.align === "center" ? <p className="cbv-small">{b.text}</p> : null}
        </LookBox>
      );
    case "SUBSCRIPTION":
      return (
        <LookBox look={b} className={`cbv-col ${alignClass(b.align)}`} style={{ gap: 10 }}>
          {b.heading ? <p className="cbv-h">{b.heading}</p> : null}
          <div className="cbv-list" style={{ gap: spacingPx(b) * 0.6 }}>
            {b.items.map((r, i) => {
              const src = iconSrc(r);
              return (
                <div key={i} className="cbv-li">
                  {src ? <img className="cbv-pic sm" src={src} alt="" /> : <Ic icon={r.icon} tone={r.tone} size="sm" />}
                  <span className={b.boldText ? "cbv-b" : ""}>{r.label}</span>
                </div>
              );
            })}
          </div>
        </LookBox>
      );
    case "INCLUDED": {
      const check = iconSrc({ iconoir: "check", color: b.color });
      return (
        <LookBox look={b} className={`cbv-col ${alignClass(b.align)}`} style={{ gap: spacingPx(b) * 0.6 }}>
          {b.items.map((t, i) => (
            <div key={i} className="cbv-li">
              <img className="cbv-pic sm" src={check} alt="" />
              <span className={b.boldText ? "cbv-b" : ""}>{t}</span>
            </div>
          ))}
        </LookBox>
      );
    }
    case "FAQ": {
      const radius = { NONE: 0, SMALL: 4, MEDIUM: 8, LARGE: 14 }[b.corners];
      const q = (r: (typeof b.items)[number]) => (
        <span className="cbv-q">
          {r.icon ? <Ic icon={r.icon} size="sm" /> : null}
          {r.q}
        </span>
      );
      const a = (r: (typeof b.items)[number]) => (
        <p>
          <Rich text={r.a} />
        </p>
      );
      const frame = (key: string | number, children: ReactNode) => (
        <div key={key} className="cbv-look" data-style={b.style} style={{ borderRadius: radius, padding: b.style === "PLAIN" ? 0 : "10px 12px" }}>
          {children}
        </div>
      );
      const item = (r: (typeof b.items)[number], i: number) =>
        b.layout === "OPEN" ? (
          <div key={i} className="cbv-faq-open">
            {q(r)}
            {a(r)}
          </div>
        ) : (
          <details key={`${i}-${r.q}-${r.open}`} open={r.open}>
            <summary>{q(r)}</summary>
            {a(r)}
          </details>
        );
      return (
        <div className="cbv cbv-col" style={{ gap: 12 }}>
          {b.heading ? <p className="cbv-title">{b.heading}</p> : null}
          <div className="cbv-faq" style={{ gap: spacingPx(b) * 0.6 }}>
            {b.layout === "ONE"
              ? frame(
                  "one",
                  b.items.map((r, i) => (
                    <div key={i} className={i ? "cbv-faq-sep" : ""}>
                      {item(r, i)}
                    </div>
                  )),
                )
              : b.items.map((r, i) => frame(i, item(r, i)))}
          </div>
        </div>
      );
    }
    case "BANNER":
      return (
        <div className="cbv cbv-banner" data-tone={b.tone} style={{ margin: `${Math.max(0, spacingPx(b) - 16) / 2}px 0` }}>
          <Ic
            icon={b.tone === "success" ? "check-circle" : b.tone === "info" ? "info" : "alert-circle"}
            tone={b.tone === "info" ? "neutral" : b.tone}
          />
          <span>
            {b.heading ? <b>{b.heading}</b> : null}
            {b.text && !(b.collapsible && b.heading) ? (
              <span>
                <Rich text={b.text} />
              </span>
            ) : null}
          </span>
          {b.dismissible ? (
            <span className="x">
              <Ic icon="x" size="sm" />
            </span>
          ) : b.collapsible && b.heading ? (
            <span className="x">
              <Ic icon="chevron-down" size="sm" />
            </span>
          ) : (
            <span />
          )}
        </div>
      );
    case "TEXT": {
      const custom = b.spacing === "CUSTOM";
      const pad = !custom
        ? undefined
        : b.sides
          ? `${paddingPx(b.sides.top)}px ${paddingPx(b.sides.right)}px ${paddingPx(b.sides.bottom)}px ${paddingPx(b.sides.left)}px`
          : `${paddingPx(b.padding)}px`;
      return (
        <LookBox
          look={b}
          className={`cbv-rows ${alignClass(b.align)}`}
          style={{ gap: custom ? b.rowGap : spacingPx(b) / 2, ...(pad !== undefined ? { padding: pad } : {}) }}
        >
          {b.rows.map((r: TextRow, i) => {
            const src = iconSrc(r);
            return (
              <div key={i} className={`cbv-trow al-${b.align}`}>
                {src ? <img className="cbv-pic sm" src={src} alt="" /> : r.icon ? <Ic icon={r.icon} size="sm" /> : null}
                <p className={`cbv-t-${r.style}${r.tone !== "auto" ? ` cbv-tone-${r.tone}` : ""}`}>
                  <Rich text={r.text} />
                </p>
              </div>
            );
          })}
        </LookBox>
      );
    }
    case "CHECKBOX":
      return (
        <LookBox look={b} className={`cbv-col ${alignClass(b.align)}`} style={{ gap: 10 }}>
          <Intro heading={b.heading} text={b.text} />
          <div className="cbv-check">
            <span className="cbv-box" />
            <span>
              <Rich text={b.label} />
            </span>
          </div>
        </LookBox>
      );
    case "TEXT_BOX":
      return (
        <LookBox look={b} className="cbv-col" style={{ gap: 10 }}>
          <Intro heading={b.heading} text={b.text} big />
          <div className={`cbv-field${b.multiline ? " tall" : ""}`}>{b.label}</div>
        </LookBox>
      );
    case "SURVEY":
      return (
        <LookBox look={b} className="cbv-col" style={{ gap: 10 }}>
          <p className="cbv-h">{b.question}</p>
          <div className="cbv-opts">
            {b.options.map((o) => (
              <div key={o} className="cbv-check">
                <span className={`cbv-box${b.multiple ? "" : " cbv-dot"}`} />
                <span>{o}</span>
              </div>
            ))}
          </div>
        </LookBox>
      );
    case "REWARDS": {
      const cur = b.currency || currency;
      const value = demo ? demoValue(b) : 0;
      const amount = (n: number) => (b.basis === "SUBTOTAL" ? money(n, cur) : `${n} ${n === 1 ? "item" : "items"}`);
      const next = b.tiers.find((t) => t.amount > value);
      if (!next && b.doneMode === "HIDE") return null;
      const heading = next
        ? fillReward(b.heading || "Spend $remaining more to unlock $reward", {
            remaining: amount(Math.round((next.amount - value) * 100) / 100),
            reward: next.name,
            target: amount(next.amount),
            cart: amount(value),
          })
        : b.doneText || "You've unlocked every reward.";
      const label = (t: (typeof b.tiers)[number], i: number) => (
        <div key={i} className={`cbv-tier${value >= t.amount ? " done" : ""}`}>
          <span>
            {value >= t.amount ? (
              <Ic icon="check-circle" tone="success" size="sm" />
            ) : t.icon ? (
              <Ic icon={t.icon} tone="neutral" size="sm" />
            ) : null}
            {amount(t.amount)}
          </span>
          <b>{t.name}</b>
        </div>
      );
      const cols = { gridTemplateColumns: `repeat(${b.tiers.length || 1}, minmax(0, 1fr))` };
      const last = b.tiers[b.tiers.length - 1]?.amount || 1;
      return (
        <LookBox look={b} className={`cbv-col ${alignClass(b.align)}`} style={{ gap: 0 }}>
          <p className="cbv-title sm">{heading}</p>
          {b.subtext ? <p className="cbv-small" style={{ marginTop: 2 }}>{b.subtext}</p> : null}
          {b.barStyle === "ONE" ? (
            <div className="cbv-bars" style={{ marginTop: 8 }}>
              <div className="cbv-bar">
                <i style={{ width: `${Math.max(0, Math.min(1, value / last)) * 100}%` }} />
              </div>
              <div className="cbv-bars" style={cols}>
                {b.tiers.map(label)}
              </div>
            </div>
          ) : (
            <div className="cbv-bars" style={{ ...cols, marginTop: 8 }}>
              {b.tiers.map((t, i) => {
                const from = i ? b.tiers[i - 1].amount : 0;
                const pct = Math.max(0, Math.min(1, (value - from) / (t.amount - from || 1)));
                return (
                  <div key={i}>
                    <div className="cbv-bar">
                      <i style={{ width: `${pct * 100}%` }} />
                    </div>
                    {label(t, i)}
                  </div>
                );
              })}
            </div>
          )}
        </LookBox>
      );
    }
    case "CAMPAIGN_IMAGE":
    case "IMAGE": {
      const radius = { NONE: 0, SMALL: 4, MEDIUM: 8, LARGE: 14 }[b.corners];
      const pic = b.image ? (
        <img className="cbv-img fill" src={b.image} alt={b.decorative ? "" : b.alt} style={{ borderRadius: radius }} />
      ) : demo ? (
        <div className="cbv-art" role="img" aria-label="Sample campaign image" style={{ borderRadius: radius }}>
          <b>
            FLASH
            <br />
            SALE
          </b>
          <span>
            30% OFF
            <br />
            ALL ITEMS
          </span>
        </div>
      ) : null;
      // The frame hugs the image: it takes the chosen width, then lines up.
      return (
        <div className={`cbv cbv-col ${alignClass(b.type === "IMAGE" ? b.align : "center")}`}>
          <LookBox look={b} style={{ width: `${widthPct(b.width)}%`, borderRadius: radius }}>
            {pic}
          </LookBox>
        </div>
      );
    }
  }
}

function Intro({ heading, text, big = false }: { heading: string; text: string; big?: boolean }) {
  return heading || text ? (
    <div className={`cbv-intro${big ? " big" : ""}`}>
      {heading ? <p className={big ? "cbv-title" : "cbv-h"}>{heading}</p> : null}
      {text ? <p style={{ color: "#616161" }}>{text}</p> : null}
    </div>
  ) : null;
}

/** The block type's icon in a tile (the strategy page's block rows). */
export function BlockTile({ type }: { type: ContentType }) {
  const icon = TEMPLATE_BY_TYPE[type].icon;
  return (
    <span className="cb-tile" aria-hidden="true">
      <s-icon type={(ADMIN_ICON[icon] ?? icon) as never} />
    </span>
  );
}

/* ---------------------------------------------------------------- popup */

type Choice = { kind: "T"; type: ContentType } | { kind: "S"; id: string };
const sameChoice = (a: Choice | null, b: Choice | null) =>
  !!a && !!b && (a.kind === "T" && b.kind === "T" ? a.type === b.type : a.kind === "S" && b.kind === "S" && a.id === b.id);

/** The stage with the block drawn on its card, then the template's texts. */
function Showcase({ t, block, name, currency }: { t: ContentTemplate; block: ContentBlock; name?: string; currency: string }) {
  return (
    <>
      <div className="cb-stage">
        <div className="cb-card" data-type={block.type}>
          <BlockView b={block} currency={currency} demo />
        </div>
      </div>
      <div className="cb-info">
        <div className="cb-info-t">
          <span>{name ?? t.title}</span>
          {t.recommended && !name ? <span className="cb-badge">Recommended</span> : null}
        </div>
        {name ? <p className="cb-info-sub">Saved {t.title} block</p> : null}
        <p className="cb-desc">{t.description}</p>
        <div className="cb-cols">
          <div>
            <h3>How it works</h3>
            <ul>
              {t.how.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3>Best for</h3>
            <ul>
              {t.best.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * "Add content block": pick a template (opens the block's page) or a saved
 * block (the strategy links it). Opened by the page with showModal(); a new
 * `nonce` starts it over.
 */
interface DialogProps {
  id: string;
  nonce: number;
  saved: SavedBlockItem[];
  currency: string;
  /** The strategy has unsaved changes: opening a block page saves them first. */
  dirty: boolean;
  /** A template was picked: its block page opens. */
  onOpenPage: (type: ContentType) => void;
  /** A saved block was picked: the strategy links it. */
  onPickSaved: (id: string) => void;
  onDeleteSaved: (id: string) => void;
}

export function ContentBlockDialog(props: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      id={props.id}
      className="ap-dialog cb-dialog"
      aria-labelledby="cb-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      {/* Each opening starts over: the template list, nothing picked. */}
      <DialogContent key={props.nonce} {...props} dialog={ref} />
    </dialog>
  );
}

function DialogContent({
  id,
  saved,
  currency,
  dirty,
  onOpenPage,
  onPickSaved,
  onDeleteSaved,
  dialog,
}: DialogProps & { dialog: RefObject<HTMLDialogElement | null> }) {
  const [tab, setTab] = useState<"TEMPLATES" | "SAVED">("TEMPLATES");
  const [query, setQuery] = useState("");
  const [picked, setChoice] = useState<Choice | null>(null);
  const [hovered, setHover] = useState<Choice | null>(null);
  // Saved block whose delete waits for a second click (it's used by strategies).
  const [confirmDel, setConfirmDel] = useState<string | null>(null);

  // A saved block that was deleted can't stay picked.
  const gone = (c: Choice | null) => c?.kind === "S" && !saved.some((s) => s.id === c.id);
  const choice = gone(picked) ? null : picked;
  const hover = gone(hovered) ? null : hovered;

  const q = query.trim().toLowerCase();
  const templates = CONTENT_TEMPLATES.filter(
    (t) => !q || [t.title, t.subtitle, t.group].some((s) => s.toLowerCase().includes(q)),
  );
  const savedRows = saved.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || TEMPLATE_BY_TYPE[s.block.type].title.toLowerCase().includes(q),
  );
  const first: Choice | null =
    tab === "TEMPLATES"
      ? templates[0]
        ? { kind: "T", type: templates[0].type }
        : null
      : savedRows[0]
        ? { kind: "S", id: savedRows[0].id }
        : null;
  const shown = hover ?? choice ?? first;
  const shownSaved = shown?.kind === "S" ? saved.find((s) => s.id === shown.id) : undefined;
  const shownTemplate = shown ? TEMPLATE_BY_TYPE[shown.kind === "T" ? shown.type : (shownSaved?.block.type ?? "TEXT")] : null;

  const close = () => dialog.current?.close();

  // Continue goes on with the picked block, else the first one (previewed until something is picked).
  const going = choice ?? first;
  const continueWith = () => {
    if (!going) return;
    if (going.kind === "S") {
      if (saved.some((x) => x.id === going.id)) onPickSaved(going.id);
    } else onOpenPage(going.type);
  };

  return (
    <>
      <div className="ap-head">
        <h2 id="cb-heading" className="ap-heading">
          Add content block
        </h2>
        <button type="button" className="ap-close" aria-label="Close" onClick={close}>
          <s-icon type="x" />
        </button>
      </div>

        <div className="cb-body">
          <div className="cb-left">
            <label className="cb-search">
              <s-icon type="search" />
              <input
                type="text"
                data-autofocus
                aria-label="Search blocks"
                placeholder="Search blocks"
                autoComplete="off"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="cb-tabs" role="tablist" aria-label="Blocks">
              <button
                type="button"
                role="tab"
                className="cb-tab"
                aria-selected={tab === "TEMPLATES"}
                onClick={() => {
                  setTab("TEMPLATES");
                  setHover(null);
                }}
              >
                Templates
              </button>
              <button
                type="button"
                role="tab"
                className="cb-tab"
                aria-selected={tab === "SAVED"}
                onClick={() => {
                  setTab("SAVED");
                  setHover(null);
                }}
              >
                Saved ({saved.length})
              </button>
            </div>
            <div className="cb-list" onMouseLeave={() => setHover(null)}>
              <div role="radiogroup" aria-label={tab === "TEMPLATES" ? "Templates" : "Saved blocks"}>
                {tab === "TEMPLATES" ? (
                  templates.length ? (
                    CONTENT_GROUPS.map((g) => {
                      const rows = templates.filter((x) => x.group === g);
                      return rows.length ? (
                        <div key={g} role="group" aria-label={g}>
                          <div className="cb-group">{g}</div>
                          {rows.map((x) => {
                            const c: Choice = { kind: "T", type: x.type };
                            return (
                              <button
                                key={x.type}
                                type="button"
                                role="radio"
                                aria-checked={sameChoice(choice, c)}
                                data-active={sameChoice(hover, c) || undefined}
                                className="cb-row"
                                onMouseEnter={() => setHover(c)}
                                onFocus={() => setHover(c)}
                                onClick={() => setChoice(c)}
                                onDoubleClick={() => {
                                  setChoice(c);
                                  requestAnimationFrame(() => document.getElementById(`${id}-continue`)?.click());
                                }}
                              >
                                <span>
                                  <span className="cb-row-t">
                                    <span>{x.title}</span>
                                    {x.recommended ? <span className="cb-badge">Recommended</span> : null}
                                  </span>
                                  <span className="cb-row-s">{x.subtitle}</span>
                                </span>
                                <span className="cb-radio" aria-hidden="true" />
                              </button>
                            );
                          })}
                        </div>
                      ) : null;
                    })
                  ) : (
                    <p className="cb-empty">No blocks match “{query.trim()}”.</p>
                  )
                ) : savedRows.length ? (
                  savedRows.map((s) => {
                    const c: Choice = { kind: "S", id: s.id };
                    const asking = confirmDel === s.id;
                    return (
                      <div key={s.id} className="cb-saved">
                        <button
                          type="button"
                          role="radio"
                          aria-checked={sameChoice(choice, c)}
                          data-active={sameChoice(hover, c) || undefined}
                          className="cb-row"
                          onMouseEnter={() => setHover(c)}
                          onFocus={() => setHover(c)}
                          onClick={() => setChoice(c)}
                        >
                          <span>
                            <span className="cb-row-t">
                              <span>{s.name}</span>
                              {s.status === "DRAFT" ? <span className="cb-draft">Draft</span> : null}
                            </span>
                            <span className="cb-row-s">
                              {asking
                                ? `Used by ${s.usedBy} ${s.usedBy === 1 ? "strategy" : "strategies"}; it will be removed from ${s.usedBy === 1 ? "it" : "them"}. Delete?`
                                : `${TEMPLATE_BY_TYPE[s.block.type].title}${s.usedBy ? ` · Used by ${s.usedBy}` : " · Not used yet"}`}
                            </span>
                          </span>
                          <span className="cb-radio" aria-hidden="true" />
                        </button>
                        {asking ? (
                          <>
                            <button type="button" className="ap-btn" onClick={() => setConfirmDel(null)}>
                              Keep
                            </button>
                            <button
                              type="button"
                              className="ap-btn critical"
                              onClick={() => {
                                setConfirmDel(null);
                                onDeleteSaved(s.id);
                              }}
                            >
                              Delete
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="cb-del"
                            aria-label={`Delete saved block ${s.name}`}
                            title="Delete"
                            onClick={() => (s.usedBy ? setConfirmDel(s.id) : onDeleteSaved(s.id))}
                          >
                            <s-icon type="delete" />
                          </button>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className="cb-empty">
                    {q ? `No saved blocks match “${query.trim()}”.` : "No saved blocks yet. Every block you add is saved here, ready for any strategy."}
                  </p>
                )}
              </div>
            </div>
          </div>
          <div className="cb-right ap-body">
            {shownTemplate ? (
              <Showcase
                t={shownTemplate}
                block={shownSaved ? shownSaved.block : shownTemplate.sample}
                name={shownSaved?.name}
                currency={currency}
              />
            ) : null}
          </div>
        </div>

      <div className="ap-foot">
        <div className="cb-foot-l">
          {going?.kind === "T" && dirty ? <span className="cb-note">Your strategy&apos;s changes are saved first.</span> : null}
        </div>
        <button type="button" className="ap-btn" onClick={close}>
          Cancel
        </button>
        <button id={`${id}-continue`} type="button" className="ap-btn primary" disabled={!going} onClick={continueWith}>
          {going?.kind === "S" ? "Add block" : dirty ? "Save and continue" : "Continue"}
        </button>
      </div>
    </>
  );
}
