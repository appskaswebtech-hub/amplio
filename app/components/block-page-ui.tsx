/**
 * "Create saved block" page (app.blocks.$id) for the block types with their
 * own editor page (PAGE_TYPES): Block details, Content and Customize on the
 * left; Status, Summary and Preview on the right, like the reference.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  ALIGN_LABEL,
  ALIGNS,
  LOOK_STYLES,
  PAYMENT_METHODS,
  SPACINGS,
  TEMPLATE_BY_TYPE,
  TEXT_LOOKS,
  cleanColor,
  generateName,
  type Align,
  type ContentBlock,
  type IconPick,
  type IconRow,
  type Look,
  type LookStyle,
  type ReviewItem,
  type Spacing,
  type TextLook,
  BANNER_TONES,
  CORNERS,
  FAQ_ICONS,
  FAQ_LAYOUTS,
  type Corners,
  type FaqItem,
  type FaqLayout,
  type SubscriptionRow,
  PADDINGS,
  PICKABLE_ICONS,
  REWARD_TOKENS,
  TEXT_STYLES,
  WIDTHS,
  richParts,
  type ImageWidth,
  type Padding,
  type RewardTier,
  type TextRow,
  type TextStyle,
} from "../lib/content-blocks";
import { BlockView, PayIcon, adminIcon, iconSrc } from "./content-blocks-ui";

/** Every block type has this page. */
export type PageBlock = ContentBlock;
export interface BlockForm {
  name: string;
  status: "ACTIVE" | "DRAFT";
  devices: "ALL" | "DESKTOP" | "MOBILE";
  block: PageBlock;
}
/** The store's checkout colours for the preview (null: not available). */
export interface CheckoutColours {
  text: string;
  muted: string;
  bg: string;
  accent: string;
  border: string;
  fill: string;
}

export const BLOCK_PAGE_CSS = `
.bp{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:16px;align-items:start;font-size:13px;line-height:20px;color:#303030}
@media (max-width:900px){.bp{grid-template-columns:minmax(0,1fr)}}
.bp-main,.bp-side{display:flex;flex-direction:column;gap:12px;min-width:0}
.bp-side{position:sticky;top:12px}
.bp-h{display:flex;align-items:center;gap:6px;margin:8px 0 0;font-size:14px;line-height:20px;font-weight:600}
.bp-h:first-child{margin-top:0}
.bp-h s-icon{color:#616161}
.bp-intro{margin:-8px 0 0;color:#616161}
.bp-card{background:#fff;border-radius:16px;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 1px 0 rgba(0,0,0,.05);padding:14px 16px}
.bp-card+.bp-card{margin-top:0}
.bp-sep{height:1px;background:#ebebeb;margin:14px 0}
.bp-sep.wide{margin:14px -16px}
.bp-label{display:block;margin-bottom:4px;font-weight:550}
.bp-tip{display:inline-flex;vertical-align:-3px;color:#616161}
.bp-help{margin:4px 0 0;font-size:12px;line-height:16px;color:#616161}
.bp-field+.bp-field{margin-top:12px}
.bp-input,.bp-textarea{box-sizing:border-box;width:100%;border:1px solid #d4d4d4;border-radius:8px;background:#fff;font-family:inherit;font-size:13px;line-height:20px;color:#303030;padding:5px 11px}
.bp-input:focus,.bp-textarea:focus,.bp-namebox:focus-within{outline:2px solid #005bd3;outline-offset:-1px;border-color:transparent}
.bp-textarea{min-height:56px;resize:vertical}
.bp-input::placeholder,.bp-textarea::placeholder{color:#8a8a8a}
.bp-namebox{display:flex;align-items:center;gap:10px;border:1px solid #d4d4d4;border-radius:8px;padding:0 10px 0 0;background:#fff}
.bp-namebox input{all:unset;flex:1;min-width:0;padding:5px 0 5px 11px;font-size:13px;line-height:20px}
.bp-gen{all:unset;cursor:pointer;font-size:12px;font-weight:600;color:#303030}
.bp-gen:hover{text-decoration:underline}
.bp-count{font-size:12px;color:#616161;font-variant-numeric:tabular-nums}
.bp-used{border-radius:10px;background:#f3f3f3;padding:16px;text-align:center;color:#616161}
.bp-used a{color:#005bd3}
.bp-label-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}
.bp-label-row .bp-label{margin:0}
.bp-tools{display:flex;gap:2px}
.bp-tool{all:unset;box-sizing:border-box;width:24px;height:24px;border-radius:6px;display:grid;place-items:center;cursor:pointer;font-weight:700}
.bp-tool:hover{background:#f1f1f1}
.bp-tool:focus-visible,.bp-pill:focus-visible,.bp-tile:focus-visible,.bp-round:focus-visible,.bp-dots:focus-visible,.bp-row-t:focus-visible,.bp-add:focus-visible,.bp-change:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.bp-rows{display:flex;flex-direction:column;gap:8px}
.bp-row{border:1px solid #e3e3e3;border-radius:10px;background:#fff}
.bp-row.dragging{opacity:.5}
.bp-row-h{display:flex;align-items:center;gap:6px;padding:4px 6px 4px 8px;border-radius:10px;background:#f7f7f7}
.bp-row.open>.bp-row-h,.bp-row.fixed>.bp-row-h{border-bottom:1px solid #ebebeb;border-radius:10px 10px 0 0;background:#fff}
.bp-grip{display:grid;place-items:center;width:20px;height:28px;cursor:grab;color:#616161}
.bp-row-t{all:unset;flex:1;min-width:0;display:flex;align-items:center;gap:8px;min-height:28px;cursor:pointer}
.bp-row.fixed .bp-row-t{cursor:default}
.bp-row-ic{width:20px;height:20px;object-fit:contain}
.bp-row-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bp-row-x{margin-left:auto;color:#616161;font-size:12px}
.bp-row-b{padding:10px 12px 12px}
.bp-menu-wrap{position:relative}
.bp-dots{all:unset;box-sizing:border-box;width:28px;height:28px;border-radius:8px;display:grid;place-items:center;cursor:pointer}
.bp-dots:hover{background:#ebebeb}
.bp-menu{position:absolute;right:0;top:30px;z-index:5;min-width:150px;padding:6px;border-radius:12px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.16)}
.bp-menu button{all:unset;box-sizing:border-box;display:block;width:100%;padding:6px 8px;border-radius:8px;cursor:pointer}
.bp-menu button:hover{background:#f1f1f1}
.bp-menu button:disabled{color:#b5b5b5;cursor:default;background:none}
.bp-menu button.critical{color:#8e1f0b}
.bp-add{all:unset;box-sizing:border-box;align-self:flex-start;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 12px 0 8px;border-radius:10px;background:#ebebeb;font-size:12px;font-weight:600;cursor:pointer}
.bp-add:hover{background:#e3e3e3}
.bp-icon{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center}
.bp-icon-tile{width:34px;height:34px;box-sizing:border-box;border:1px solid #e3e3e3;border-radius:8px;display:grid;place-items:center;background:#fff}
.bp-icon-tile img{width:24px;height:24px;object-fit:contain}
.bp-icon-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bp-icon-hex{display:block;color:#616161;font-size:12px;line-height:16px}
.bp-change{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:2px;height:28px;padding:0 8px 0 12px;border-radius:10px;background:#ebebeb;font-size:12px;font-weight:600;cursor:pointer}
.bp-change:hover{background:#e3e3e3}
.bp-sub{font-weight:600}
.bp-pills{display:flex;flex-wrap:wrap;gap:6px}
.bp-pill{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border-radius:10px;background:#f1f1f1;font-size:12px;font-weight:550;cursor:pointer}
.bp-pill[aria-pressed="true"]{background:#d4d4d4;box-shadow:inset 0 0 0 1px #b5b5b5}
.bp-pill:hover{background:#e3e3e3}
.bp-rounds{display:flex;gap:4px}
.bp-round{all:unset;box-sizing:border-box;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:#f1f1f1;cursor:pointer}
.bp-round[aria-pressed="true"]{background:#d4d4d4}
.bp-layout-head{display:flex;align-items:center;justify-content:space-between}
.bp-reset{all:unset;cursor:pointer;font-size:12px;color:#616161}
.bp-reset:hover{color:#303030;text-decoration:underline}
.bp-reset:disabled{color:#b5b5b5;cursor:default;text-decoration:none}
.bp-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.bp-tile{all:unset;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 6px 8px;border:1px solid #e3e3e3;background:#fff;cursor:pointer;font-size:12px;color:#303030}
.bp-tile[aria-pressed="true"]{border:2px solid #303030;padding:9px 5px 7px;background:#f7f7f7}
.bp-mini{width:40px;height:26px;box-sizing:border-box;border-radius:6px}
.bp-mini.plain{background:linear-gradient(#c9c9c9,#c9c9c9) 50% 5px/30px 2px no-repeat,linear-gradient(#c9c9c9,#c9c9c9) 50% 12px/30px 2px no-repeat,linear-gradient(#c9c9c9,#c9c9c9) 50% 19px/30px 2px no-repeat}
.bp-mini.outlined{border:1.5px solid #616161;background:#fff}
.bp-mini.dashed{border:1.5px dashed #8a8a8a}
.bp-mini.filled{background:#e3e3e3}
.bp-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 12px}
.bp-status-wrap{position:relative;display:inline-block}
.bp-status{all:unset;cursor:pointer;display:inline-flex;align-items:center;height:20px;padding:0 6px;border-radius:6px;font-size:12px;font-weight:550}
.bp-status[data-status="ACTIVE"]{background:#affebf;color:#014b40}
.bp-status[data-status="DRAFT"]{background:#ebebeb;color:#616161}
.bp-status:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.bp-sum{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0}
.bp-sum+.bp-sum{border-top:1px solid #ebebeb}
.bp-sum>span:first-child{display:flex;align-items:center;gap:8px;font-weight:600}
.bp-sum>span:last-child{color:#303030}
.bp-chip{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 6px;border-radius:6px;background:#f1f1f1;font-size:12px}
.bp-prev{padding:0;overflow:hidden}
.bp-prev-h{display:flex;align-items:flex-start;justify-content:space-between;padding:12px 14px 10px}
.bp-prev-h b{display:flex;align-items:center;gap:4px;font-weight:600}
.bp-prev-h small{display:block;color:#616161;font-size:12px;line-height:16px}
.bp-prev-stage{background:#f3f3f3;padding:12px}
.bp-prev-card{background:var(--cbv-bg,#fff);border-radius:10px;padding:20px 20px;box-shadow:0 0 0 1px #ebebeb}
.bp-prev-card .cbv-pays{gap:8px}
.bp-prev-f{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;font-size:12px;color:#616161}
.bp-prev-f button{all:unset;cursor:pointer;height:28px;padding:0 10px;border-radius:10px;background:#fff;box-shadow:inset 0 0 0 1px #e3e3e3;font-size:12px;font-weight:600;color:#303030}
.bp-prev-f button:disabled{color:#b5b5b5;cursor:default}
.bp-x{all:unset;cursor:pointer;width:28px;height:28px;border-radius:8px;display:grid;place-items:center}
.bp-x:hover{background:#f1f1f1}
.bp-pay{all:unset;box-sizing:border-box;width:100%;display:flex;align-items:center;gap:10px;height:36px;padding:0 10px;border:1px solid #d4d4d4;border-radius:8px;cursor:pointer;background:#fff}
.bp-pay>span:nth-child(2){flex:1}
.bp-pay-list{position:absolute;left:0;right:0;top:40px;z-index:6;max-height:260px;overflow:auto;padding:6px;border-radius:12px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.16)}
.bp-pay-list button{all:unset;box-sizing:border-box;width:100%;display:flex;align-items:center;gap:10px;padding:5px 8px;border-radius:8px;cursor:pointer}
.bp-pay-list button:hover,.bp-pay-list button[aria-selected="true"]{background:#f1f1f1}
.bp-pay-list button:disabled{opacity:.4;cursor:default}
.bp-rounds.bp-wrapped{flex-wrap:wrap;gap:6px}
.bp-round.lg{width:32px;height:32px;background:#fff;box-shadow:inset 0 0 0 1px #d4d4d4}
.bp-round.lg[aria-pressed="true"]{background:#e3e3e3;box-shadow:inset 0 0 0 1px #303030}
.bp-colorrow{display:flex;align-items:center;gap:10px}
.bp-colorbox{flex:1;display:flex;align-items:center;gap:8px;border:1px solid #d4d4d4;border-radius:8px;padding:3px 10px 3px 6px;background:#fff}
.bp-colorbox:focus-within{outline:2px solid #005bd3;outline-offset:-1px;border-color:transparent}
.bp-colorbox input:not([type=color]){all:unset;flex:1;min-width:0;font-size:13px;line-height:20px;font-variant-numeric:tabular-nums}
.bp-swatch{width:20px;height:20px;padding:0;border:0;border-radius:50%;overflow:hidden;cursor:pointer;background:none}
.bp-swatch::-webkit-color-swatch-wrapper{padding:0}
.bp-swatch::-webkit-color-swatch{border:none;border-radius:50%}
.bp-colorcheck{width:20px;height:20px}
.bp-imgrow{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:10px;align-items:center}
.bp-thumb{width:60px;height:34px;border-radius:6px;overflow:hidden;background:#f1f1f1;display:grid;place-items:center}
.bp-thumb img{width:100%;height:100%;object-fit:contain}
.bp-change:disabled{opacity:.6;cursor:default}
.bp-change s-icon{margin-right:2px}
.bp-error{margin:6px 0 0;color:#8e1f0b;font-size:12px;line-height:16px}
.bp-countarea{position:relative}
.bp-countarea .bp-count{position:absolute;right:10px;bottom:6px}
.bp-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.bp-chip{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:2px;height:26px;padding:0 8px 0 4px;border-radius:8px;font-size:12px;font-weight:550;color:#303030;cursor:pointer}
.bp-chip:hover{background:#f1f1f1}
.bp-chip:focus-visible{outline:2px solid #005bd3}
.bp-spread{display:flex;align-items:center;justify-content:space-between;gap:10px}
.bp-files{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px;padding:0 20px 12px;align-content:start}
.bp-file{all:unset;box-sizing:border-box;display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:10px;border:1px solid #e3e3e3;cursor:pointer;font-size:11px;line-height:14px;color:#616161}
.bp-file img{width:100%;height:80px;object-fit:contain;background:#f7f7f7;border-radius:6px}
.bp-file span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bp-file[aria-pressed="true"]{border:2px solid #303030;padding:5px}
.bp-file:focus-visible{outline:2px solid #005bd3}
/* Icon picker */
.bp-pick{width:min(720px,calc(100vw - 32px));height:min(600px,calc(100vh - 32px))}
.bp-pick-bar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:4px 20px 12px}
.bp-colour{display:flex;align-items:center;gap:6px}
.bp-colour input[type=color]{width:30px;height:30px;padding:0;border:1px solid #d4d4d4;border-radius:8px;background:#fff;cursor:pointer}
.bp-colour input[type=text]{width:84px}
.bp-pick-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(56px,1fr));gap:6px;padding:0 20px 12px;align-content:start}
.bp-pick-i{all:unset;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 2px 4px;border-radius:10px;cursor:pointer;font-size:10px;line-height:12px;color:#616161;text-align:center;word-break:break-word}
.bp-pick-i img{width:24px;height:24px}
.bp-pick-i:hover{background:#f1f1f1}
.bp-pick-i[aria-pressed="true"]{background:#e3e3e3;box-shadow:inset 0 0 0 1px #303030}
.bp-wide{width:min(760px,calc(100vw - 32px))}
.bp-wide .bp-prev-stage{padding:24px}
.bp-wide .bp-prev-card{max-width:560px;margin:0 auto}
`;

/* -------------------------------------------------------------- pieces */

const iconLabel = (p: { image?: string; iconoir?: string }) =>
  p.image ? (p.image.split("/").pop()?.split("?")[0] ?? "Image") : p.iconoir ? p.iconoir.replace(/--solid$/, "") : "No icon";

function Input({
  label,
  value,
  onChange,
  max,
  placeholder,
  help,
  counter = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  max: number;
  placeholder?: string;
  help?: string;
  /** Show "n/max" inside the field. */
  counter?: boolean;
}) {
  const id = useId();
  return (
    <div className="bp-field">
      <label className="bp-label" htmlFor={id}>
        {label}
      </label>
      {counter ? (
        <span className="bp-namebox">
          <input id={id} value={value} maxLength={max} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
          <span className="bp-count">
            {value.length}/{max}
          </span>
        </span>
      ) : (
        <input id={id} className="bp-input" value={value} maxLength={max} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
      {help ? <p className="bp-help">{help}</p> : null}
    </div>
  );
}

/** A text area with B (bold) and link buttons that wrap the selected words. */
function Rich({
  label,
  value,
  onChange,
  max,
  rows = 3,
  help,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  max: number;
  rows?: number;
  help?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const wrap = (before: string, after: string, fallback: string) => {
    const el = ref.current;
    if (!el) return;
    const a = el.selectionStart;
    const b = el.selectionEnd;
    const words = value.slice(a, b) || fallback;
    onChange((value.slice(0, a) + before + words + after + value.slice(b)).slice(0, max));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + before.length, a + before.length + words.length);
    });
  };
  return (
    <div className="bp-field">
      <div className="bp-label-row">
        <label className="bp-label" htmlFor={id}>
          {label}
        </label>
        <span className="bp-tools">
          <button type="button" className="bp-tool" aria-label="Bold" title="Bold" onClick={() => wrap("**", "**", "bold text")}>
            B
          </button>
          <button type="button" className="bp-tool" aria-label="Link" title="Link" onClick={() => wrap("[", "](https://)", "link text")}>
            <s-icon type="link" size="small" />
          </button>
        </span>
      </div>
      <textarea id={id} ref={ref} className="bp-textarea" rows={rows} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} />
      {help ? <p className="bp-help">{help}</p> : null}
    </div>
  );
}

/** Add / remove / reorder rows (drag the handle, or the ⋯ menu). */
function Rows<T>({
  items,
  onChange,
  make,
  max,
  min = 1,
  addLabel,
  title,
  icon,
  lead,
  extra,
  render,
  fixed = false,
}: {
  items: T[];
  onChange: (items: T[]) => void;
  make: (items: T[]) => T;
  max: number;
  min?: number;
  addLabel: string;
  title: (item: T, i: number) => string;
  icon?: (item: T) => string;
  /** Something drawn before the title instead of an image (Rewards: the reward's icon). */
  lead?: (item: T) => ReactNode;
  extra?: (item: T) => string;
  render: (item: T, set: (item: T) => void) => ReactNode;
  /** Every row stays open (Payment icons). */
  fixed?: boolean;
}) {
  const [open, setOpen] = useState<number | null>(0);
  const [menu, setMenu] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    onChange(next);
    if (open === from) setOpen(to);
  };
  return (
    <div className="bp-rows">
      {items.map((it, i) => {
        const isOpen = fixed || open === i;
        const src = icon?.(it);
        return (
          <div
            key={i}
            className={`bp-row${isOpen ? " open" : ""}${fixed ? " fixed" : ""}${drag === i ? " dragging" : ""}`}
            onDragOver={(e) => {
              if (drag !== null) e.preventDefault();
            }}
            onDrop={() => {
              if (drag !== null) move(drag, i);
              setDrag(null);
            }}
          >
            <div className="bp-row-h">
              <span
                className="bp-grip"
                draggable
                title="Drag to reorder"
                onDragStart={(e) => {
                  setDrag(i);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => setDrag(null)}
              >
                <s-icon type="drag-handle" />
              </span>
              <button
                type="button"
                className="bp-row-t"
                aria-expanded={isOpen}
                onClick={() => (fixed ? null : setOpen(open === i ? null : i))}
              >
                {src ? <img className="bp-row-ic" src={src} alt="" /> : (lead?.(it) ?? null)}
                <span className="bp-row-name">{title(it, i)}</span>
                {extra ? <span className="bp-row-x">{extra(it)}</span> : null}
              </button>
              <span className="bp-menu-wrap" onMouseLeave={() => setMenu(null)}>
                <button
                  type="button"
                  className="bp-dots"
                  aria-label="More actions"
                  aria-haspopup="menu"
                  aria-expanded={menu === i}
                  onClick={() => setMenu(menu === i ? null : i)}
                >
                  <s-icon type="menu-horizontal" />
                </button>
                {menu === i ? (
                  <div className="bp-menu" role="menu">
                    <button type="button" role="menuitem" disabled={i === 0} onClick={() => (move(i, i - 1), setMenu(null))}>
                      Move up
                    </button>
                    <button type="button" role="menuitem" disabled={i === items.length - 1} onClick={() => (move(i, i + 1), setMenu(null))}>
                      Move down
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={items.length >= max}
                      onClick={() => {
                        onChange([...items.slice(0, i + 1), JSON.parse(JSON.stringify(it)) as T, ...items.slice(i + 1)]);
                        setMenu(null);
                      }}
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="critical"
                      disabled={items.length <= min}
                      onClick={() => {
                        onChange(items.filter((_, j) => j !== i));
                        setMenu(null);
                        setOpen(null);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                ) : null}
              </span>
            </div>
            {isOpen ? <div className="bp-row-b">{render(it, (next) => onChange(items.map((x, j) => (j === i ? next : x))))}</div> : null}
          </div>
        );
      })}
      {items.length < max ? (
        <button
          type="button"
          className="bp-add"
          onClick={() => {
            onChange([...items, make(items)]);
            setOpen(items.length);
          }}
        >
          <s-icon type="plus" size="small" />
          {addLabel}
        </button>
      ) : null}
    </div>
  );
}

type IconTarget = { pick: IconPick; apply: (p: IconPick) => void };

/** Icon: tile, name, colour and Change ▾ (Iconoir icon / Shopify Files image / remove). */
function IconField({
  label = "Icon",
  pick,
  onChange,
  onChoose,
  onFiles,
}: {
  label?: string;
  pick: IconPick;
  onChange: (p: IconPick) => void;
  onChoose: (t: IconTarget) => void;
  onFiles: (t: IconTarget) => void;
}) {
  const [menu, setMenu] = useState(false);
  const src = iconSrc(pick);
  return (
    <div className="bp-field">
      <span className="bp-label">{label}</span>
      <div className="bp-icon">
        <span className="bp-icon-tile">{src ? <img src={src} alt="" /> : null}</span>
        <span>
          <span className="bp-icon-name">{iconLabel(pick)}</span>
          {!pick.image && pick.iconoir ? <span className="bp-icon-hex">{pick.color}</span> : null}
        </span>
        <span className="bp-menu-wrap" onMouseLeave={() => setMenu(false)}>
          <button type="button" className="bp-change" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
            Change <s-icon type="chevron-down" size="small" />
          </button>
          {menu ? (
            <div className="bp-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  onChoose({ pick, apply: onChange });
                }}
              >
                Choose an Iconoir icon
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  onFiles({ pick, apply: onChange });
                }}
              >
                Use an image from Shopify Files
              </button>
              <button
                type="button"
                role="menuitem"
                className="critical"
                disabled={!src}
                onClick={() => {
                  setMenu(false);
                  onChange({ ...pick, image: "", iconoir: "" });
                }}
              >
                Remove icon
              </button>
            </div>
          ) : null}
        </span>
      </div>
    </div>
  );
}

const rowPick = (r: IconRow): IconPick => ({ iconoir: r.iconoir, image: r.image, color: r.color });

function IconRowBody({ r, set, icons }: { r: IconRow; set: (r: IconRow) => void; icons: IconDialogs }) {
  return (
    <>
      <IconField pick={rowPick(r)} onChange={(p) => set({ ...r, ...p })} onChoose={icons.choose} onFiles={icons.files} />
      <Input label="Heading" max={120} value={r.headline} onChange={(headline) => set({ ...r, headline })} />
      <Rich label="Description" max={300} value={r.text} onChange={(text) => set({ ...r, text })} />
    </>
  );
}

const newRow = (iconoir: string): IconRow => ({ icon: "", image: "", iconoir, color: "#323232", tone: "auto", headline: "", text: "" });

/** Payment method dropdown with the brand badge. */
function PaymentSelect({ value, taken, onChange }: { value: string; taken: string[]; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const label = PAYMENT_METHODS.find((p) => p.id === value)?.label ?? value;
  return (
    <div className="bp-menu-wrap" onMouseLeave={() => setOpen(false)}>
      <button type="button" className="bp-pay" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <PayIcon id={value} />
        <span>{label}</span>
        <s-icon type="chevron-down" size="small" />
      </button>
      {open ? (
        <div className="bp-pay-list" role="listbox" aria-label="Payment method">
          {PAYMENT_METHODS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="option"
              aria-selected={p.id === value}
              disabled={p.id !== value && taken.includes(p.id)}
              onClick={() => {
                onChange(p.id);
                setOpen(false);
              }}
            >
              <PayIcon id={p.id} />
              {p.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function AlignField({ value, onChange }: { value: Align; onChange: (a: Align) => void }) {
  const icon = { start: "text-align-left", center: "text-align-center", end: "text-align-right" } as const;
  return (
    <div className="bp-field">
      <span className="bp-label">Align</span>
      <div className="bp-rounds" role="group" aria-label="Align">
        {ALIGNS.map((a) => (
          <button key={a} type="button" className="bp-round" aria-pressed={value === a} aria-label={ALIGN_LABEL[a]} title={ALIGN_LABEL[a]} onClick={() => onChange(a)}>
            <s-icon type={icon[a]} size="small" />
          </button>
        ))}
      </div>
    </div>
  );
}

const STYLE_LABEL: Record<LookStyle, string> = { PLAIN: "Plain", OUTLINED: "Outlined", DASHED: "Dashed", FILLED: "Filled" };
const SPACING_LABEL: Record<Spacing, string> = { COMPACT: "Compact", DEFAULT: "Default", ROOMY: "Roomy", CUSTOM: "Custom" };
const TEXT_LOOK_LABEL: Record<TextLook, string> = { REGULAR: "Regular", BOLD: "Bold", ITALIC: "Italic", SMALL: "Small" };

function LookFields({
  look,
  onChange,
  hideStyle = false,
  help,
  extra,
  styles = LOOK_STYLES,
  custom,
}: {
  look: Look;
  onChange: (l: Partial<Look>) => void;
  /** The Style tiles offered (image blocks: no Filled). */
  styles?: readonly LookStyle[];
  /** Custom spacing fields instead of the px field (Text: padding and rows). */
  custom?: ReactNode;
  /** Banner: only Spacing. */
  hideStyle?: boolean;
  help?: string;
  /** Fields between Style and Spacing (FAQ: Corners). */
  extra?: ReactNode;
}) {
  return (
    <>
      <span className="bp-sub">Look</span>
      {help ? <p className="bp-help" style={{ marginTop: 6 }}>{help}</p> : null}
      {hideStyle ? null : (
        <div className="bp-field" style={{ marginTop: 10 }}>
          <span className="bp-label">Style</span>
          <div className="bp-tiles" role="group" aria-label="Style" style={{ gridTemplateColumns: `repeat(${styles.length}, minmax(0, 1fr))` }}>
            {styles.map((s) => (
              <button key={s} type="button" className="bp-tile" aria-pressed={look.style === s} onClick={() => onChange({ style: s })}>
                <span className={`bp-mini ${s.toLowerCase()}`} aria-hidden="true" />
                {STYLE_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
      )}
      {extra}
      <div className="bp-field" style={hideStyle ? { marginTop: 10 } : undefined}>
        <span className="bp-label">Spacing</span>
        <div className="bp-pills" role="group" aria-label="Spacing">
          {SPACINGS.map((s) => (
            <button key={s} type="button" className="bp-pill" aria-pressed={look.spacing === s} onClick={() => onChange({ spacing: s })}>
              {SPACING_LABEL[s]}
            </button>
          ))}
        </div>
        {look.spacing === "CUSTOM" && custom ? (
          custom
        ) : look.spacing === "CUSTOM" ? (
          <div style={{ marginTop: 8, maxWidth: 200 }}>
            <s-number-field
              label="Space between rows (px)"
              min={0}
              max={48}
              step={1}
              value={String(look.gap)}
              onInput={(e) => onChange({ gap: Math.max(0, Math.min(48, Math.round(Number(e.currentTarget.value) || 0))) })}
            />
          </div>
        ) : null}
      </div>
    </>
  );
}

/** Included in your order: checkmark colour (swatch + hex) with a ✓ in that colour. */
function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="bp-field">
      <label className="bp-label" htmlFor={id}>
        {label}
      </label>
      <div className="bp-colorrow">
        <span className="bp-colorbox">
          <input
            type="color"
            className="bp-swatch"
            aria-label={`${label} picker`}
            value={value}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
          />
          <input
            id={id}
            value={draft ?? value}
            maxLength={7}
            onChange={(e) => {
              setDraft(e.target.value);
              const c = cleanColor(e.target.value, "");
              if (c) onChange(c);
            }}
            onBlur={() => setDraft(null)}
          />
        </span>
        <img className="bp-colorcheck" src={iconSrc({ iconoir: "check", color: value })} alt="" />
      </div>
    </div>
  );
}

/** FAQ: an icon for the question (checkout icons), or none. */
function IconChoices({ value, onChange }: { value: string; onChange: (i: FaqItem["icon"]) => void }) {
  return (
    <div className="bp-field">
      <span className="bp-label">Icon</span>
      <div className="bp-rounds bp-wrapped" role="group" aria-label="Icon">
        {FAQ_ICONS.map((i) => (
          <button key={i} type="button" className="bp-round lg" aria-pressed={value === i} aria-label={i} title={i} onClick={() => onChange(i)}>
            <s-icon type={i as never} size="small" />
          </button>
        ))}
        <button type="button" className="bp-pill" aria-pressed={!value} onClick={() => onChange("")}>
          None
        </button>
      </div>
    </div>
  );
}

const LAYOUT_LABEL: Record<FaqLayout, string> = { SEPARATE: "Separate cards", ONE: "One card", OPEN: "Always open" };
const CORNER_LABEL: Record<Corners, string> = { NONE: "None", SMALL: "Small", MEDIUM: "Medium", LARGE: "Large" };
const TONE_NAME = (t: string) => t[0].toUpperCase() + t.slice(1);

type StoreFile = { id: string; url: string; name: string; alt: string };

function KeyInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Input
      label="Saved on the order as"
      max={40}
      value={value}
      help="The answer shows on the order under Additional details with this name (also usable in Flow)."
      onChange={onChange}
    />
  );
}

const fileName = (url: string) => decodeURIComponent(url.split("/").pop()?.split("?")[0] ?? "image");

/** Uploads an image to the store's Shopify Files (staged upload, then fileCreate) and returns it. */
async function uploadToFiles(file: File, alt: string): Promise<StoreFile> {
  const post = async (body: object) => {
    const res = await fetch("/app/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; target?: StagedTarget; file?: StoreFile };
    if (!data.ok) throw new Error(data.error || "The upload didn't work. Please try again.");
    return data;
  };
  const staged = await post({ intent: "stage", filename: file.name, mimeType: file.type, fileSize: file.size });
  const target = staged.target!;
  const form = new FormData();
  for (const p of target.parameters) form.append(p.name, p.value);
  form.append("file", file);
  const up = await fetch(target.url, { method: "POST", body: form });
  if (!up.ok) throw new Error("The upload didn't finish. Please try again.");
  return (await post({ intent: "create", resourceUrl: target.resourceUrl, alt })).file!;
}
type StagedTarget = { url: string; resourceUrl: string; parameters: { name: string; value: string }[] };

/** Image: thumbnail, file name, Replace (pick from Shopify Files) and Upload (to Shopify Files). */
function ImageField({ value, alt, onChange, onReplace }: { value: string; alt: string; onChange: (url: string) => void; onReplace: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const upload = async (file: File) => {
    setBusy(true);
    setError("");
    try {
      onChange((await uploadToFiles(file, alt)).url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bp-field">
      <span className="bp-label">
        Image{" "}
        <span className="bp-tip" title="An image from Content → Files in your Shopify admin.">
          <s-icon type="info" size="small" />
        </span>
      </span>
      <div className="bp-imgrow">
        <span className="bp-thumb">{value ? <img src={value} alt="" /> : <s-icon type="image" />}</span>
        <span className="bp-icon-name">{value ? fileName(value) : "No image yet"}</span>
        <button type="button" className="bp-change" onClick={onReplace}>
          <s-icon type="image" size="small" />
          Replace
        </button>
        <button type="button" className="bp-change" disabled={busy} onClick={() => fileRef.current?.click()}>
          <s-icon type="upload" size="small" />
          {busy ? "Uploading…" : "Upload"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </div>
      {error ? <p className="bp-error">{error}</p> : null}
    </div>
  );
}

/** Rewards bar message: text area with a counter and chips that insert $remaining etc. at the cursor. */
function MessageField({ label, value, onChange, max, info }: { label: string; value: string; onChange: (v: string) => void; max: number; info: string }) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const insert = (token: string) => {
    const el = ref.current;
    const a = el ? el.selectionStart : value.length;
    const b = el ? el.selectionEnd : value.length;
    onChange((value.slice(0, a) + token + value.slice(b)).slice(0, max));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(a + token.length, a + token.length);
    });
  };
  return (
    <div className="bp-field">
      <label className="bp-label" htmlFor={id}>
        {label}{" "}
        <span className="bp-tip" title={info}>
          <s-icon type="info" size="small" />
        </span>
      </label>
      <div className="bp-countarea">
        <textarea id={id} ref={ref} className="bp-textarea" rows={3} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} />
        <span className="bp-count">
          {value.length}/{max}
        </span>
      </div>
      <p className="bp-help">Insert into message:</p>
      <div className="bp-chips">
        {REWARD_TOKENS.map((t) => (
          <button key={t.token} type="button" className="bp-chip" onClick={() => insert(t.token)}>
            <s-icon type="plus" size="small" />
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const TEXT_STYLE_NAME: Record<TextStyle, string> = { heading: "Heading", bold: "Bold", body: "Regular", small: "Small" };
const TONE_OPTION: Record<string, string> = { auto: "Default", neutral: "Subdued", info: "Info", success: "Success", warning: "Warning", critical: "Critical" };
const PADDING_LABEL: Record<Padding, string> = { NONE: "None", SMALL: "Small", DEFAULT: "Default", LARGE: "Large" };
const WIDTH_LABEL: Record<ImageWidth, string> = { FULL: "Full", TWO_THIRDS: "2/3", HALF: "1/2", THIRD: "1/3" };
const plainText = (t: string) =>
  richParts(t)
    .map((p) => p.text)
    .join("");


/* -------------------------------------------------------- icon dialogs */

interface IconDialogs {
  choose: (t: IconTarget) => void;
  files: (t: IconTarget) => void;
}

function IconPicker({ icons, target, onDone }: { icons: string[]; target: IconTarget | null; onDone: () => void }) {
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(target?.pick.iconoir ?? "");
  const [color, setColor] = useState(target?.pick.color ?? "#323232");
  const [hex, setHex] = useState(color);
  const q = query.trim().toLowerCase().replace(/\s+/g, "-");
  const found = icons.filter((n) => !q || n.includes(q));
  return (
    <>
      <div className="ap-head">
        <h2 className="ap-heading">Choose an Iconoir icon</h2>
        <button type="button" className="ap-close" aria-label="Close" onClick={onDone}>
          <s-icon type="x" />
        </button>
      </div>
      <div className="bp-pick-bar">
        <label className="cb-search">
          <s-icon type="search" />
          <input type="text" data-autofocus aria-label="Search icons" placeholder="Search icons" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <span className="bp-colour">
          <input
            type="color"
            aria-label="Icon colour"
            value={color}
            onChange={(e) => {
              setColor(e.target.value.toUpperCase());
              setHex(e.target.value.toUpperCase());
            }}
          />
          <input
            type="text"
            className="bp-input"
            aria-label="Icon colour (hex)"
            value={hex}
            maxLength={7}
            onChange={(e) => {
              setHex(e.target.value);
              const c = cleanColor(e.target.value, "");
              if (c) setColor(c);
            }}
          />
        </span>
      </div>
      <div className="ap-body bp-pick-grid">
        {found.slice(0, 300).map((n) => (
          <button key={n} type="button" className="bp-pick-i" aria-pressed={n === sel} title={n} onClick={() => setSel(n)} onDoubleClick={() => target && (target.apply({ iconoir: n, image: "", color }), onDone())}>
            <img src={iconSrc({ iconoir: n, color })} alt="" loading="lazy" />
            {n.replace(/--solid$/, " (solid)")}
          </button>
        ))}
        {!found.length ? <p className="cb-empty">No icons match “{query.trim()}”.</p> : null}
      </div>
      <div className="ap-foot">
        <span className="cb-foot-l cb-note">{found.length > 300 ? `Showing 300 of ${found.length}: search to narrow` : `${found.length} icons`}</span>
        <button type="button" className="ap-btn" onClick={onDone}>
          Cancel
        </button>
        <button
          type="button"
          className="ap-btn primary"
          disabled={!sel}
          onClick={() => {
            target?.apply({ iconoir: sel, image: "", color });
            onDone();
          }}
        >
          Use icon
        </button>
      </div>
    </>
  );
}

/** Replace / Shopify Files: the store's Files images to pick from. */
function FilesPicker({ target, onDone }: { target: IconTarget | null; onDone: () => void }) {
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<StoreFile[] | null>(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState(target?.pick.image ?? "");
  useEffect(() => {
    let off = false;
    const t = setTimeout(
      () => {
        fetch(`/app/files?q=${encodeURIComponent(query)}`)
          .then((r) => r.json())
          .then((d: { files?: StoreFile[]; error?: string }) => {
            if (off) return;
            setFiles(d.files ?? []);
            setError(d.error ?? "");
          })
          .catch(() => {
            if (!off) setError("Your Files couldn't be loaded. Please try again.");
          });
      },
      query ? 300 : 0,
    );
    return () => {
      off = true;
      clearTimeout(t);
    };
  }, [query]);
  return (
    <>
      <div className="ap-head">
        <h2 className="ap-heading">Choose from Shopify Files</h2>
        <button type="button" className="ap-close" aria-label="Close" onClick={onDone}>
          <s-icon type="x" />
        </button>
      </div>
      <div className="bp-pick-bar" style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
        <label className="cb-search">
          <s-icon type="search" />
          <input type="text" data-autofocus aria-label="Search files" placeholder="Search files" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      <div className="ap-body bp-files">
        {error ? <p className="cb-empty">{error}</p> : null}
        {!files && !error ? <p className="cb-empty">Loading your Files…</p> : null}
        {files && !files.length && !error ? <p className="cb-empty">No images{query.trim() ? ` match “${query.trim()}”` : " in Content → Files yet. Use Upload to add one"}.</p> : null}
        {(files ?? []).map((f) => (
          <button key={f.id} type="button" className="bp-file" aria-pressed={sel === f.url} title={f.name} onClick={() => setSel(f.url)} onDoubleClick={() => target && (target.apply({ ...target.pick, image: f.url, iconoir: "" }), onDone())}>
            <img src={f.url} alt={f.alt} loading="lazy" />
            <span>{f.name}</span>
          </button>
        ))}
      </div>
      <div className="ap-foot">
        <button type="button" className="ap-btn" onClick={onDone}>
          Cancel
        </button>
        <button
          type="button"
          className="ap-btn primary"
          disabled={!sel}
          onClick={() => {
            if (target) target.apply({ ...target.pick, image: sel, iconoir: "" });
            onDone();
          }}
        >
          Use image
        </button>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- page */

const INTRO: Record<PageBlock["type"], string> = {
  TEXT: "Stack headings, copy and links. Open a row to edit it, or drag the handle to reorder.",
  CHECKBOX: "Ask shoppers to tick a box: consent, terms or a confirmation. Their answer is saved on the order.",
  TEXT_BOX: "Collect a gift message or instructions in a text box. The answer is saved on the order.",
  SURVEY: "Ask one question with set answers. The answer is saved on the order.",
  REWARDS: "Choose what the bar counts, give each reward an amount, a name and an icon, then write the message shoppers see on the way.",
  CAMPAIGN_IMAGE:
    "Pick a wide image from Shopify Files and, if you like, link it to a collection or page on your store. Around 2:1 makes a hero, 3.5:1 a slim strip. Product offers come from the strategy, not this block.",
  IMAGE: "One image on its own: a logo, seal, badge, or announcement. Set the width and where it sits, then link it if you like.",
  SUBSCRIPTION: "Add a section title and stack icon + label rows. Add or remove rows as needed.",
  INCLUDED: "Pick a checkmark color and stack feature lines. Add or remove rows as needed.",
  FAQ: "Stack questions with expandable answers. Add or remove rows as needed.",
  BANNER: "Set the heading, body, and tone. Optional collapsible and dismissible controls match Shopify checkout banners.",
  TRUST_BADGES: "Choose icons from Iconoir (recolorable) or Shopify Files. Add or remove badges as needed.",
  REVIEW: "Add up to five reviews and set how titles, reviews and names look. Pick a star icon from Iconoir or Shopify Files.",
  REASSURANCE: "Add a section heading, then stack icon rows with a headline and description for each policy point.",
  PAYMENT_ICONS: "Add up to 10 payment methods as a row of branded icons.",
};

/**
 * The page under the title. `isNew`: not saved yet ("This strategy, once you
 * save."). `usedBy`: strategies that link the block.
 */
export function BlockPageBody({
  form,
  setForm,
  isNew,
  strategyTitle,
  usedBy,
  icons,
  currency,
  colours,
  coloursNote,
}: {
  form: BlockForm;
  setForm: (f: BlockForm) => void;
  isNew: boolean;
  strategyTitle: string | null;
  usedBy: { id: string; title: string }[];
  icons: string[];
  currency: string;
  colours: CheckoutColours | null;
  coloursNote: string;
}) {
  const b = form.block;
  const setBlock = (next: PageBlock) => setForm({ ...form, block: next });
  const patch = (p: Partial<PageBlock>) => setBlock({ ...b, ...p } as PageBlock);
  const tpl = TEMPLATE_BY_TYPE[b.type];
  const sample = tpl.sample as PageBlock;

  // Icon dialogs (one at a time).
  const pickRef = useRef<HTMLDialogElement>(null);
  const filesRef = useRef<HTMLDialogElement>(null);
  const wideRef = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<IconTarget | null>(null);
  const [nonce, setNonce] = useState(0);
  const dialogs: IconDialogs = {
    choose: (t) => {
      setTarget(t);
      setNonce((n) => n + 1);
      requestAnimationFrame(() => {
        pickRef.current?.showModal();
        pickRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
      });
    },
    files: (t) => {
      setTarget(t);
      setNonce((n) => n + 1);
      requestAnimationFrame(() => filesRef.current?.showModal());
    },
  };

  // Rewards bar → Choose products: only these count.
  const chooseProducts = async () => {
    if (b.type !== "REWARDS" || typeof shopify === "undefined") return;
    const picked = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: false },
      selectionIds: b.products.map((p) => ({ id: p.id })),
    })) as unknown as { id: string; title: string }[] | undefined;
    if (picked) patch({ products: picked.slice(0, 50).map((p) => ({ id: p.id, title: p.title })) });
  };

  const [statusMenu, setStatusMenu] = useState(false);
  const [useColours, setUseColours] = useState(false);
  const colourVars = useColours && colours
    ? ({
        "--cbv-text": colours.text,
        "--cbv-muted": colours.muted,
        "--cbv-bg": colours.bg,
        "--cbv-accent": colours.accent,
        "--cbv-border": colours.border,
        "--cbv-fill": colours.fill,
      } as CSSProperties)
    : undefined;

  const look: Look = { style: b.style, spacing: b.spacing, gap: b.gap };
  const defaultsOf = (x: PageBlock) => {
    const lookOf = { style: x.style, spacing: x.spacing, gap: x.gap };
    if (x.type === "FAQ") return { ...lookOf, layout: x.layout, corners: x.corners };
    if (x.type === "CAMPAIGN_IMAGE") return { ...lookOf, width: x.width, corners: x.corners };
    if (x.type === "TEXT_BOX" || x.type === "SURVEY") return lookOf;
    if (x.type === "BANNER") return { ...lookOf, tone: x.tone };
    const base = { ...lookOf, align: x.align };
    if (x.type === "TRUST_BADGES") return { ...base, layout: x.layout, boldHeadings: x.boldHeadings };
    if (x.type === "REASSURANCE") return { ...base, boldHeadings: x.boldHeadings };
    if (x.type === "REVIEW") return { ...base, titleStyle: x.titleStyle, reviewStyle: x.reviewStyle, nameStyle: x.nameStyle, dividers: x.dividers };
    if (x.type === "SUBSCRIPTION" || x.type === "INCLUDED") return { ...base, boldText: x.boldText };
    if (x.type === "TEXT") return { ...base, padding: x.padding, sides: x.sides, rowGap: x.rowGap };
    if (x.type === "REWARDS") return { ...base, barStyle: x.barStyle };
    if (x.type === "IMAGE") return { ...base, width: x.width, corners: x.corners };
    return base;
  };
  const isDefault = JSON.stringify(defaultsOf(b)) === JSON.stringify(defaultsOf(sample));

  const preview = (
    <div className="bp-prev-stage">
      <div className="bp-prev-card" style={colourVars}>
        <BlockView b={b as ContentBlock} currency={currency} demo />
      </div>
    </div>
  );
  const devicesLabel = form.devices === "ALL" ? "All devices" : form.devices === "DESKTOP" ? "Desktop only" : "Mobile only";

  return (
    <div className="bp">
      <div className="bp-main">
        <h2 className="bp-h">
          Block details{" "}
          <span title="Saved blocks can be used by several strategies. Editing one updates all of them.">
            <s-icon type="info" size="small" />
          </span>
        </h2>
        <div className="bp-card">
          <label className="bp-label" htmlFor="bp-name">
            Block name
          </label>
          <div className="bp-namebox">
            <input id="bp-name" value={form.name} maxLength={200} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <button type="button" className="bp-gen" onClick={() => setForm({ ...form, name: generateName(b as ContentBlock) })}>
              Generate
            </button>
            <span className="bp-count">{form.name.length}/200</span>
          </div>
          <p className="bp-help">Only you see this name.</p>
          <div className="bp-sep" />
          <span className="bp-label">Used by</span>
          <div className="bp-used">
            {usedBy.length ? (
              usedBy.map((s, i) => (
                <span key={s.id}>
                  {i ? ", " : ""}
                  <a href={`/app/strategies/${s.id}`}>{s.title || "Untitled strategy"}</a>
                </span>
              ))
            ) : isNew && strategyTitle ? (
              "This strategy, once you save."
            ) : (
              "Not used by any strategy yet."
            )}
          </div>
        </div>

        <h2 className="bp-h">Content</h2>
        <p className="bp-intro">{INTRO[b.type]}</p>
        <div className="bp-card">
          {b.type === "TRUST_BADGES" ? (
            <Rows
              items={b.items}
              onChange={(items) => patch({ items })}
              max={6}
              addLabel="Add badge"
              make={() => newRow("check-circle")}
              title={(r) => r.headline || "New badge"}
              icon={(r) => iconSrc(r)}
              render={(r, set) => <IconRowBody r={r} set={set} icons={dialogs} />}
            />
          ) : b.type === "REASSURANCE" ? (
            <>
              <Input
                label="Section title"
                max={120}
                value={b.heading}
                help="Shown above the divider and policy rows"
                onChange={(heading) => patch({ heading })}
              />
              <div className="bp-field">
                <span className="bp-label">Policy points</span>
                <Rows
                  items={b.items}
                  onChange={(items) => patch({ items })}
                  max={6}
                  addLabel="Add policy point"
                  make={() => newRow("shield-check")}
                  title={(r) => r.headline || "New policy point"}
                  icon={(r) => iconSrc(r)}
                  render={(r, set) => <IconRowBody r={r} set={set} icons={dialogs} />}
                />
              </div>
            </>
          ) : b.type === "SUBSCRIPTION" ? (
            <>
              <Input label="Section title" max={120} value={b.heading} help="Shown above the benefit rows" onChange={(heading) => patch({ heading })} />
              <div className="bp-field">
                <span className="bp-label">Benefits</span>
                <Rows<SubscriptionRow>
                  items={b.items}
                  onChange={(items) => patch({ items })}
                  max={8}
                  addLabel="Add benefit"
                  make={() => ({ icon: "", tone: "auto", iconoir: "check-circle", image: "", color: "#1A1A1A", label: "" })}
                  title={(r) => r.label || "New benefit"}
                  icon={(r) => iconSrc(r)}
                  render={(r, set) => (
                    <>
                      <IconField
                        pick={{ iconoir: r.iconoir, image: r.image, color: r.color }}
                        onChange={(p) => set({ ...r, ...p })}
                        onChoose={dialogs.choose}
                        onFiles={dialogs.files}
                      />
                      <Input label="Label" max={120} value={r.label} onChange={(label) => set({ ...r, label })} />
                    </>
                  )}
                />
              </div>
            </>
          ) : b.type === "INCLUDED" ? (
            <>
              <ColorField label="Checkmark color" value={b.color} onChange={(color) => patch({ color })} />
              <div className="bp-field">
                <span className="bp-label">Features</span>
                <Rows<string>
                  items={b.items}
                  onChange={(items) => patch({ items })}
                  max={10}
                  addLabel="Add feature"
                  make={() => ""}
                  title={(_, i) => `Feature ${i + 1}`}
                  fixed
                  render={(t, set) => (
                    <input className="bp-input" aria-label="Feature" maxLength={150} value={t} onChange={(e) => set(e.target.value)} />
                  )}
                />
              </div>
            </>
          ) : b.type === "FAQ" ? (
            <>
              <Input
                label="Section title"
                max={120}
                value={b.heading}
                help="Optional. Shown above the questions."
                onChange={(heading) => patch({ heading })}
              />
              <div className="bp-field">
                <span className="bp-label">Questions</span>
                <Rows<FaqItem>
                  items={b.items}
                  onChange={(items) => patch({ items })}
                  max={12}
                  addLabel="Add question"
                  make={() => ({ q: "", a: "", icon: "", open: false })}
                  title={(r) => r.q || "New question"}
                  render={(r, set) => (
                    <>
                      <Input label="Question" max={150} value={r.q} onChange={(q) => set({ ...r, q })} />
                      <Rich label="Answer" max={600} value={r.a} onChange={(a) => set({ ...r, a })} />
                      <IconChoices value={r.icon} onChange={(icon) => set({ ...r, icon })} />
                      <div className="bp-field">
                        <s-checkbox
                          label="Start expanded"
                          details="Opens this question when checkout first loads."
                          checked={r.open}
                          onChange={(e) => set({ ...r, open: e.currentTarget.checked })}
                        />
                      </div>
                    </>
                  )}
                />
              </div>
            </>
          ) : b.type === "BANNER" ? (
            <>
              <Input
                label="Heading"
                max={120}
                value={b.heading}
                help="Summarizes the message at the top of the banner."
                onChange={(heading) => patch({ heading })}
              />
              <Rich label="Body" max={500} value={b.text} onChange={(text) => patch({ text })} />
              <div className="bp-field">
                <s-checkbox
                  label="Collapsible"
                  details="Hide the body until the shopper expands the banner."
                  checked={b.collapsible}
                  onChange={(e) => patch({ collapsible: e.currentTarget.checked })}
                />
              </div>
              <div className="bp-field">
                <s-checkbox
                  label="Dismissible"
                  details="Show a close button. Keep critical banners persistent until the issue is resolved."
                  checked={b.dismissible}
                  onChange={(e) => patch({ dismissible: e.currentTarget.checked })}
                />
              </div>
            </>
          ) : b.type === "TEXT" ? (
            <Rows<TextRow>
              items={b.rows}
              onChange={(rows) => patch({ rows })}
              max={10}
              addLabel="Add row"
              make={() => ({ style: "body", tone: "auto", align: "start", icon: "", iconoir: "", image: "", color: "#303030", text: "" })}
              title={(r) => plainText(r.text) || "New row"}
              icon={(r) => iconSrc(r)}
              extra={(r) => TEXT_STYLE_NAME[r.style]}
              render={(r, set) => (
                <>
                  <div className="bp-field bp-grid2">
                    <s-select label="Style" value={r.style} onChange={(e) => set({ ...r, style: e.currentTarget.value as TextStyle })}>
                      {TEXT_STYLES.map((t) => (
                        <s-option key={t} value={t}>
                          {TEXT_STYLE_NAME[t]}
                        </s-option>
                      ))}
                    </s-select>
                    <s-select label="Color" value={r.tone} onChange={(e) => set({ ...r, tone: e.currentTarget.value as TextRow["tone"] })}>
                      {Object.entries(TONE_OPTION).map(([t, l]) => (
                        <s-option key={t} value={t}>
                          {l}
                        </s-option>
                      ))}
                    </s-select>
                  </div>
                  <Rich label="Text" max={600} rows={2} value={r.text} help="Link to a phone number with tel: or an email address with mailto:." onChange={(text) => set({ ...r, text })} />
                  {iconSrc(r) ? (
                    <IconField pick={{ iconoir: r.iconoir, image: r.image, color: r.color }} onChange={(p) => set({ ...r, ...p })} onChoose={dialogs.choose} onFiles={dialogs.files} />
                  ) : (
                    <div className="bp-field">
                      <span className="bp-label">Icon</span>
                      <div className="bp-pills">
                        <button type="button" className="bp-pill" onClick={() => dialogs.choose({ pick: { iconoir: "", image: "", color: r.color }, apply: (p) => set({ ...r, ...p }) })}>
                          Choose icon
                        </button>
                        <button type="button" className="bp-pill" onClick={() => dialogs.files({ pick: { iconoir: "", image: "", color: r.color }, apply: (p) => set({ ...r, ...p }) })}>
                          Shopify Files
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            />
          ) : b.type === "CHECKBOX" ? (
            <>
              <Rich label="Checkbox text" max={300} rows={2} value={b.label} onChange={(label) => patch({ label })} />
              <Input label="Heading (optional)" max={120} value={b.heading} help="Shown above the checkbox." onChange={(heading) => patch({ heading })} />
              <Input label="Subtext (optional)" max={300} value={b.text} onChange={(text) => patch({ text })} />
              <div className="bp-field">
                <s-checkbox
                  label="Shoppers must tick it to pay"
                  details="Checkout only. Allow “Block checkout” for the Amplio block in the checkout editor."
                  checked={b.required}
                  onChange={(e) => patch({ required: e.currentTarget.checked })}
                />
              </div>
              <KeyInput value={b.key} onChange={(key) => patch({ key })} />
            </>
          ) : b.type === "TEXT_BOX" ? (
            <>
              <Input label="Heading (optional)" max={120} value={b.heading} onChange={(heading) => patch({ heading })} />
              <Input label="Subtext (optional)" max={300} value={b.text} onChange={(text) => patch({ text })} />
              <Input label="Box label" max={120} value={b.label} help="Shown inside the box until the shopper types." onChange={(label) => patch({ label })} />
              <div className="bp-field bp-grid2" style={{ alignItems: "end" }}>
                <s-number-field
                  label="Character limit"
                  min={1}
                  max={500}
                  step={1}
                  value={String(b.maxLength)}
                  onInput={(e) => patch({ maxLength: Math.max(1, Math.min(500, Math.round(Number(e.currentTarget.value) || 1))) })}
                />
                <s-checkbox label="Taller box for longer text" checked={b.multiline} onChange={(e) => patch({ multiline: e.currentTarget.checked })} />
              </div>
              <KeyInput value={b.key} onChange={(key) => patch({ key })} />
            </>
          ) : b.type === "SURVEY" ? (
            <>
              <Input label="Question" max={200} value={b.question} onChange={(question) => patch({ question })} />
              <div className="bp-field">
                <s-checkbox label="Shoppers can pick more than one answer" checked={b.multiple} onChange={(e) => patch({ multiple: e.currentTarget.checked })} />
              </div>
              <div className="bp-field">
                <span className="bp-label">Answers</span>
                <Rows<string>
                  items={b.options}
                  onChange={(options) => patch({ options })}
                  min={2}
                  max={8}
                  addLabel="Add answer"
                  make={() => ""}
                  title={(_, i) => `Answer ${i + 1}`}
                  fixed
                  render={(o, set) => <input className="bp-input" aria-label="Answer" maxLength={80} value={o} onChange={(e) => set(e.target.value.replace(/,/g, " "))} />}
                />
              </div>
              <KeyInput value={b.key} onChange={(key) => patch({ key })} />
            </>
          ) : b.type === "REWARDS" ? (
            <>
              <div className="bp-field">
                <s-select
                  label="Count"
                  value={b.basis}
                  onChange={(e) => {
                    const basis = e.currentTarget.value as typeof b.basis;
                    patch({ basis, tiers: b.tiers.map((t) => ({ ...t, amount: basis === "SUBTOTAL" ? t.amount : Math.max(1, Math.round(t.amount)) })) });
                  }}
                >
                  <s-option value="SUBTOTAL">Cart subtotal</s-option>
                  <s-option value="ITEMS">Number of items</s-option>
                  {b.basis === "TAGGED" ? <s-option value="TAGGED">Items with a product tag</s-option> : null}
                </s-select>
                <p className="bp-help">Updates as the cart changes. Shows in checkout only.</p>
              </div>
              {b.basis === "TAGGED" ? <Input label="Product tag" max={100} value={b.tag} onChange={(tag) => patch({ tag })} /> : null}
              <div className="bp-field bp-spread">
                <span>{b.products.length ? `${b.products.length} chosen product${b.products.length === 1 ? "" : "s"} count` : "Every product counts"}</span>
                <span className="bp-pills">
                  {b.products.length ? (
                    <button type="button" className="bp-pill" onClick={() => patch({ products: [] })}>
                      Every product
                    </button>
                  ) : null}
                  <button type="button" className="bp-pill" onClick={() => void chooseProducts()}>
                    Choose products
                  </button>
                </span>
              </div>
              <div className="bp-sep" />
              <span className="bp-label">Rewards</span>
              <p className="bp-help" style={{ margin: "0 0 8px" }}>
                Up to three. The bar only shows progress: create each reward in Shopify discounts or shipping rates.
              </p>
              <Rows<RewardTier>
                items={b.tiers}
                onChange={(tiers) => patch({ tiers })}
                max={3}
                addLabel="Add reward"
                make={(cur) => ({ amount: (cur[cur.length - 1]?.amount ?? 0) + (b.basis === "SUBTOTAL" ? 50 : 1), name: "", icon: "gift-card" })}
                title={(t) => t.name || "New reward"}
                lead={(t) => (adminIcon(t.icon) ? <s-icon type={adminIcon(t.icon) as never} size="small" /> : null)}
                extra={(t) => (b.basis === "SUBTOTAL" ? `${t.amount} ${currency}` : `${t.amount} item${t.amount === 1 ? "" : "s"}`)}
                render={(t, set) => (
                  <>
                    <div className="bp-field bp-grid2">
                      <s-number-field
                        label="Amount"
                        required
                        min={b.basis === "SUBTOTAL" ? 0.01 : 1}
                        step={b.basis === "SUBTOTAL" ? 1 : 1}
                        suffix={b.basis === "SUBTOTAL" ? currency : "items"}
                        value={String(t.amount)}
                        onInput={(e) => set({ ...t, amount: Math.max(0, Number(e.currentTarget.value) || 0) })}
                      />
                      <Input label="Reward" max={20} counter value={t.name} placeholder="Free shipping" onChange={(name) => set({ ...t, name })} />
                    </div>
                    <div className="bp-field">
                      <s-select label="Icon" value={t.icon} onChange={(e) => set({ ...t, icon: e.currentTarget.value as RewardTier["icon"] })}>
                        <s-option value="">No icon</s-option>
                        {PICKABLE_ICONS.map((p) => (
                          <s-option key={p.icon} value={p.icon}>
                            {p.label}
                          </s-option>
                        ))}
                      </s-select>
                      <p className="bp-help">Shoppers see a tick instead once the reward is unlocked.</p>
                    </div>
                  </>
                )}
              />
              <div className="bp-sep" />
              <MessageField
                label="Message"
                max={120}
                value={b.heading}
                info="Shown above the bar until every reward is unlocked."
                onChange={(heading) => patch({ heading })}
              />
              <Input label="Subtext (optional)" max={120} counter value={b.subtext} onChange={(subtext) => patch({ subtext })} />
              <div className="bp-field">
                <s-choice-list
                  label="When every reward is unlocked"
                  values={[b.doneMode]}
                  onChange={(e) => patch({ doneMode: e.currentTarget.values?.[0] === "HIDE" ? "HIDE" : "MESSAGE" })}
                >
                  <s-choice value="MESSAGE">Show a message</s-choice>
                  <s-choice value="HIDE">Hide the bar</s-choice>
                </s-choice-list>
              </div>
              {b.doneMode === "MESSAGE" ? (
                <Input label="Unlocked message" max={120} counter value={b.doneText} onChange={(doneText) => patch({ doneText })} />
              ) : null}
            </>
          ) : b.type === "CAMPAIGN_IMAGE" || b.type === "IMAGE" ? (
            <>
              <ImageField
                value={b.image}
                alt={b.alt}
                onChange={(image) => patch({ image })}
                onReplace={() => dialogs.files({ pick: { iconoir: "", image: b.image, color: "" }, apply: (p) => patch({ image: p.image }) })}
              />
              <div className="bp-field">
                <s-checkbox
                  label="This image is decorative"
                  details="Decorative images are skipped by screen readers."
                  checked={b.decorative}
                  onChange={(e) => patch({ decorative: e.currentTarget.checked })}
                />
              </div>
              {b.decorative ? null : (
                <Input label="Alt text" max={200} value={b.alt} help="Brief description for screen readers." onChange={(alt) => patch({ alt })} />
              )}
              <Input
                label="Link"
                max={500}
                value={b.link}
                placeholder="https://"
                help="A page on your store — your custom domain or myshopify.com. Opens in a new tab."
                onChange={(link) => patch({ link })}
              />
            </>
          ) : b.type === "REVIEW" ? (
            <>
              <IconField label="Star icon" pick={b.star} onChange={(star) => patch({ star })} onChoose={dialogs.choose} onFiles={dialogs.files} />
              <div className="bp-field">
                <Rows<ReviewItem>
                  items={b.items}
                  onChange={(items) => patch({ items })}
                  max={5}
                  addLabel="Add review"
                  make={() => ({ rating: 5, title: "", quote: "", author: "" })}
                  title={(r) => r.title || r.quote || "New review"}
                  extra={(r) => `${r.rating} star${r.rating === 1 ? "" : "s"}`}
                  render={(r, set) => (
                    <>
                      <div className="bp-field">
                        <s-select label="Rating" value={String(r.rating)} onChange={(e) => set({ ...r, rating: Number(e.currentTarget.value) })}>
                          {[5, 4, 3, 2, 1].map((n) => (
                            <s-option key={n} value={String(n)}>
                              {String(n)}
                            </s-option>
                          ))}
                        </s-select>
                        <p className="bp-help">How many stars the customer gave.</p>
                      </div>
                      <Input
                        label="Title"
                        max={120}
                        value={r.title}
                        help="Optional. Leave it empty to start with the review."
                        onChange={(title) => set({ ...r, title })}
                      />
                      <Rich label="Review" max={500} value={r.quote} onChange={(quote) => set({ ...r, quote })} />
                      <Input label="Customer name" max={80} value={r.author} onChange={(author) => set({ ...r, author })} />
                    </>
                  )}
                />
              </div>
            </>
          ) : (
            <>
              <Input
                label="Label"
                max={120}
                value={b.text}
                placeholder="e.g. We accept"
                help="Optional. Sits beside the icons, or under them when they're centered."
                onChange={(text) => patch({ text })}
              />
              <div className="bp-field">
                <span className="bp-label">Payment methods</span>
                <Rows<string>
                  items={b.icons}
                  onChange={(icons) => patch({ icons })}
                  max={10}
                  addLabel="Add payment method"
                  make={(cur) => PAYMENT_METHODS.find((p) => !cur.includes(p.id))?.id ?? "visa"}
                  title={(_, i) => `Method ${i + 1}`}
                  fixed
                  render={(id, set) => <PaymentSelect value={id} taken={b.icons} onChange={set} />}
                />
              </div>
            </>
          )}
        </div>

        <h2 className="bp-h">Customize</h2>
        <div className="bp-card">
          {b.type === "TEXT_BOX" || b.type === "SURVEY" ? null : (
            <>
          <div className="bp-layout-head">
            <span className="bp-sub">{b.type === "BANNER" ? "Color" : "Layout"}</span>
            <button type="button" className="bp-reset" disabled={isDefault} onClick={() => patch(defaultsOf(sample) as Partial<PageBlock>)}>
              Reset to default
            </button>
          </div>
          <div style={{ marginTop: 10 }}>
            {b.type === "REWARDS" ? (
              <div className="bp-field">
                <span className="bp-label">Bar style</span>
                <div className="bp-pills" role="group" aria-label="Bar style">
                  <button type="button" className="bp-pill" aria-pressed={b.barStyle === "STEPS"} onClick={() => patch({ barStyle: "STEPS" })}>
                    Steps
                  </button>
                  <button type="button" className="bp-pill" aria-pressed={b.barStyle === "ONE"} onClick={() => patch({ barStyle: "ONE" })}>
                    One bar
                  </button>
                </div>
              </div>
            ) : null}
            {b.type === "CAMPAIGN_IMAGE" || b.type === "IMAGE" ? (
              <div className="bp-field">
                <span className="bp-label">Width</span>
                <div className="bp-pills" role="group" aria-label="Width">
                  {WIDTHS.map((w) => (
                    <button key={w} type="button" className="bp-pill" aria-pressed={b.width === w} onClick={() => patch({ width: w })}>
                      {WIDTH_LABEL[w]}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {b.type === "TRUST_BADGES" ? (
              <div className="bp-field">
                <span className="bp-label">Badges</span>
                <div className="bp-pills" role="group" aria-label="Badges">
                  <button type="button" className="bp-pill" aria-pressed={b.layout === "STACKED"} onClick={() => patch({ layout: "STACKED" })}>
                    <s-icon type="layout-rows-2" size="small" />
                    Stacked
                  </button>
                  <button type="button" className="bp-pill" aria-pressed={b.layout === "SIDE"} onClick={() => patch({ layout: "SIDE" })}>
                    <s-icon type="layout-columns-2" size="small" />
                    Side by side
                  </button>
                </div>
              </div>
            ) : null}
            {b.type === "FAQ" ? (
              <div className="bp-field">
                <span className="bp-label">Questions</span>
                <div className="bp-pills" role="group" aria-label="Questions">
                  {FAQ_LAYOUTS.map((l) => (
                    <button key={l} type="button" className="bp-pill" aria-pressed={b.layout === l} onClick={() => patch({ layout: l })}>
                      {LAYOUT_LABEL[l]}
                    </button>
                  ))}
                </div>
              </div>
            ) : b.type === "BANNER" ? (
              <div className="bp-field">
                <s-select label="Tone" value={b.tone} onChange={(e) => patch({ tone: (BANNER_TONES as readonly string[]).includes(e.currentTarget.value) ? (e.currentTarget.value as (typeof BANNER_TONES)[number]) : "info" })}>
                  {BANNER_TONES.map((t) => (
                    <s-option key={t} value={t}>
                      {TONE_NAME(t)}
                    </s-option>
                  ))}
                </s-select>
                <p className="bp-help" style={{ marginTop: 8 }}>
                  <s-link href="shopify:admin/settings/checkout" target="_blank">
                    Set {TONE_NAME(b.tone)} color
                  </s-link>
                </p>
              </div>
            ) : "align" in b ? (
              <AlignField value={b.align} onChange={(align) => patch({ align })} />
            ) : null}
            {b.type === "SUBSCRIPTION" || b.type === "INCLUDED" ? (
              <div className="bp-field">
                <s-checkbox label="Bold text" checked={b.boldText} onChange={(e) => patch({ boldText: e.currentTarget.checked })} />
              </div>
            ) : null}
            {b.type === "REVIEW" ? (
              <div className="bp-field bp-grid2">
                {(
                  [
                    ["titleStyle", "Title"],
                    ["reviewStyle", "Review"],
                    ["nameStyle", "Name"],
                  ] as const
                ).map(([k, label]) => (
                  <s-select key={k} label={label} value={b[k]} onChange={(e) => patch({ [k]: e.currentTarget.value as TextLook })}>
                    {TEXT_LOOKS.map((t) => (
                      <s-option key={t} value={t}>
                        {TEXT_LOOK_LABEL[t]}
                      </s-option>
                    ))}
                  </s-select>
                ))}
                <s-select label="Dividers" value={b.dividers} onChange={(e) => patch({ dividers: e.currentTarget.value === "BETWEEN" ? "BETWEEN" : "NONE" })}>
                  <s-option value="NONE">None</s-option>
                  <s-option value="BETWEEN">Between reviews</s-option>
                </s-select>
              </div>
            ) : null}
            {b.type === "TRUST_BADGES" || b.type === "REASSURANCE" ? (
              <div className="bp-field">
                <s-checkbox label="Bold headings" checked={b.boldHeadings} onChange={(e) => patch({ boldHeadings: e.currentTarget.checked })} />
              </div>
            ) : null}
          </div>
          <div className="bp-sep wide" />
            </>
          )}
          <LookFields
            look={look}
            onChange={(l) => patch(l)}
            hideStyle={b.type === "BANNER"}
            styles={b.type === "CAMPAIGN_IMAGE" || b.type === "IMAGE" ? ["PLAIN", "OUTLINED", "DASHED"] : LOOK_STYLES}
            help={b.type === "FAQ" ? "Style sits around each question." : undefined}
            custom={
              b.type === "TEXT" ? (
                <div style={{ marginTop: 8 }}>
                  <div className="bp-grid2">
                    <s-select label="Padding" value={b.padding} disabled={!!b.sides} onChange={(e) => patch({ padding: e.currentTarget.value as Padding })}>
                      {PADDINGS.map((p) => (
                        <s-option key={p} value={p}>
                          {PADDING_LABEL[p]}
                        </s-option>
                      ))}
                    </s-select>
                    <s-select label="Between rows" value={String(b.rowGap)} onChange={(e) => patch({ rowGap: Number(e.currentTarget.value) || 0 })}>
                      {[0, 4, 8, 12, 16, 20, 24].map((n) => (
                        <s-option key={n} value={String(n)}>
                          {n}px
                        </s-option>
                      ))}
                    </s-select>
                  </div>
                  <button
                    type="button"
                    className="bp-gen"
                    style={{ marginTop: 10 }}
                    onClick={() => patch({ sides: b.sides ? null : { top: b.padding, right: b.padding, bottom: b.padding, left: b.padding } })}
                  >
                    {b.sides ? "Same on every side" : "Set each side"}
                  </button>
                  {b.sides ? (
                    <div className="bp-grid2" style={{ marginTop: 8 }}>
                      {(["top", "right", "bottom", "left"] as const).map((k) => (
                        <s-select
                          key={k}
                          label={k[0].toUpperCase() + k.slice(1)}
                          value={b.sides![k]}
                          onChange={(e) => patch({ sides: { ...b.sides!, [k]: e.currentTarget.value as Padding } })}
                        >
                          {PADDINGS.map((p) => (
                            <s-option key={p} value={p}>
                              {PADDING_LABEL[p]}
                            </s-option>
                          ))}
                        </s-select>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : undefined
            }
            extra={
              b.type === "CAMPAIGN_IMAGE" || b.type === "IMAGE" ? (
                <div className="bp-field">
                  <s-select label="Corners" value={b.corners} onChange={(e) => patch({ corners: (CORNERS as readonly string[]).includes(e.currentTarget.value) ? (e.currentTarget.value as Corners) : "SMALL" })}>
                    {CORNERS.map((c) => (
                      <s-option key={c} value={c}>
                        {CORNER_LABEL[c]}
                      </s-option>
                    ))}
                  </s-select>
                </div>
              ) : b.type === "FAQ" ? (
                <div className="bp-field">
                  <s-select label="Corners" value={b.corners} onChange={(e) => patch({ corners: (CORNERS as readonly string[]).includes(e.currentTarget.value) ? (e.currentTarget.value as Corners) : "MEDIUM" })}>
                    {CORNERS.map((c) => (
                      <s-option key={c} value={c}>
                        {CORNER_LABEL[c]}
                      </s-option>
                    ))}
                  </s-select>
                </div>
              ) : null
            }
          />
        </div>
      </div>

      <div className="bp-side">
        <h2 className="bp-h">Status</h2>
        <div className="bp-card">
          <span className="bp-status-wrap" onMouseLeave={() => setStatusMenu(false)}>
            <button
              type="button"
              className="bp-status"
              data-status={form.status}
              aria-haspopup="menu"
              aria-expanded={statusMenu}
              title="Change status"
              onClick={() => setStatusMenu((v) => !v)}
            >
              {form.status === "ACTIVE" ? "Active" : "Draft"}
            </button>
            {statusMenu ? (
              <div className="bp-menu" role="menu" style={{ left: 0, right: "auto", top: 24, minWidth: 230 }}>
                <button type="button" role="menuitem" onClick={() => (setForm({ ...form, status: "ACTIVE" }), setStatusMenu(false))}>
                  Active: shoppers see it
                </button>
                <button type="button" role="menuitem" onClick={() => (setForm({ ...form, status: "DRAFT" }), setStatusMenu(false))}>
                  Draft: hidden from shoppers
                </button>
              </div>
            ) : null}
          </span>
          <div className="bp-field" style={{ marginTop: 10 }}>
            <s-select
              label="Show on"
              value={form.devices}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setForm({ ...form, devices: v === "DESKTOP" || v === "MOBILE" ? v : "ALL" });
              }}
            >
              <s-option value="ALL">All devices</s-option>
              <s-option value="DESKTOP">Desktop only</s-option>
              <s-option value="MOBILE">Mobile only</s-option>
            </s-select>
          </div>
        </div>

        <h2 className="bp-h">Summary</h2>
        <div className="bp-card" style={{ paddingTop: 6, paddingBottom: 6 }}>
          <div className="bp-sum">
            <span>
              <s-icon type="layout-block" size="small" />
              Type
            </span>
            <span>{tpl.title}</span>
          </div>
          <div className="bp-sum">
            <span>
              <s-icon type="desktop" size="small" />
              Devices
            </span>
            <span className="bp-chip">
              <s-icon type={form.devices === "MOBILE" ? "mobile" : "desktop"} size="small" />
              {devicesLabel}
            </span>
          </div>
          <div className="bp-sum">
            <span>
              <s-icon type="view" size="small" />
              Used by
            </span>
            <span>{usedBy.length ? `${usedBy.length} ${usedBy.length === 1 ? "strategy" : "strategies"}` : "Not used yet"}</span>
          </div>
        </div>

        <div className="bp-card bp-prev">
          <div className="bp-prev-h">
            <span>
              <b>
                Preview{" "}
                <span title="How shoppers see the block above the strategy's products.">
                  <s-icon type="info" size="small" />
                </span>
              </b>
              <small>Content Block · Checkout</small>
            </span>
            <button type="button" className="bp-x" aria-label="Bigger preview" title="Bigger preview" onClick={() => wideRef.current?.showModal()}>
              <s-icon type="maximize" size="small" />
            </button>
          </div>
          {preview}
          <div className="bp-prev-f">
            <span>{useColours && colours ? "Showing your checkout colours" : "Showing default colours"}</span>
            <button type="button" disabled={!colours} title={colours ? undefined : coloursNote} onClick={() => setUseColours((v) => !v)}>
              {useColours && colours ? "Use default colours" : "Use my checkout colours"}
            </button>
          </div>
        </div>
      </div>

      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog ref={pickRef} className="ap-dialog bp-pick" aria-label="Choose an Iconoir icon" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <IconPicker key={`p${nonce}`} icons={icons} target={target} onDone={() => pickRef.current?.close()} />
      </dialog>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog ref={filesRef} className="ap-dialog" aria-label="Use an image from Shopify Files" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <FilesPicker key={`f${nonce}`} target={target} onDone={() => filesRef.current?.close()} />
      </dialog>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog ref={wideRef} className="ap-dialog bp-wide" aria-label="Preview" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div className="ap-head">
          <h2 className="ap-heading">Preview · {form.name || tpl.title}</h2>
          <button type="button" className="ap-close" aria-label="Close" onClick={() => wideRef.current?.close()}>
            <s-icon type="x" />
          </button>
        </div>
        <div className="ap-body">{preview}</div>
      </dialog>
    </div>
  );
}
