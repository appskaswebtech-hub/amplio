import { useEffect, useRef, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  getSettings,
  parseJsonArray,
  updateSettings,
} from "../models/settings.server";
import { syncUpsellDiscount } from "../lib/thank-you-upsell.server";
import {
  BLOCKS,
  blockByKey,
  orderedBlocks,
  type BlockKey,
} from "../lib/app-blocks";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  const order = orderedBlocks(parseJsonArray(s.blockOrder)).map((b) => b.key);
  const enabled = Object.fromEntries(
    BLOCKS.map((b) => [b.key, Boolean(s[b.field])]),
  ) as Record<BlockKey, boolean>;
  return { order, enabled };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();

  if (fd.get("intent") === "reorder") {
    const keys = parseJsonArray(String(fd.get("order") || "[]")).filter((k) =>
      blockByKey(k),
    );
    await updateSettings(shop, {
      blockOrder: JSON.stringify(orderedBlocks(keys).map((b) => b.key)),
    });
    return { ok: true, message: "Block order saved" };
  }

  const block = blockByKey(String(fd.get("key")));
  if (!block) return { ok: false, message: "Unknown block" };
  const on = fd.get("enabled") === "true";
  const settings = await updateSettings(shop, { [block.field]: on });

  // The grid upsell owns a discount code: create/remove it with the block.
  if (block.key === "upsell-grid") {
    const r = await syncUpsellDiscount(admin, settings);
    if (!r.ok)
      return {
        ok: false,
        message: `${block.title} ${on ? "on" : "off"}, but the discount failed: ${r.error}`,
      };
  }
  return { ok: true, message: `${block.title} turned ${on ? "on" : "off"}` };
};

interface HandleProps {
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void;
}

function BlockIcon({ name }: { name: string }) {
  const shapes: Record<string, React.ReactNode> = {
    layers: <path d="m16 3 13 7-13 7L3 10ZM3 16l13 7 13-7M3 22l13 7 13-7" />,
    "upsell-grid": (
      <>
        <rect x="5" y="5" width="9" height="9" rx="2" />
        <rect x="19" y="5" width="9" height="9" rx="2" />
        <rect x="5" y="19" width="9" height="9" rx="2" />
        <rect x="19" y="19" width="9" height="9" rx="2" />
      </>
    ),
    contact: (
      <>
        <rect x="4" y="7" width="25" height="20" rx="3" />
        <path d="m5 9 11.5 9L28 9" />
      </>
    ),
    address: (
      <>
        <path d="M26 13c0 7-10 17-10 17S6 20 6 13a10 10 0 1 1 20 0Z" />
        <circle cx="16" cy="13" r="3.5" />
      </>
    ),
    quantities: <path d="M16 5v23M5 16h23" />,
    "upsell-list": (
      <>
        <path d="M12 7h16M12 16h16M12 25h16" />
        <circle cx="5" cy="7" r=".8" />
        <circle cx="5" cy="16" r=".8" />
        <circle cx="5" cy="25" r=".8" />
      </>
    ),
    options: (
      <>
        <path d="M3 10h6m8 0h12M3 23h15m8 0h3" />
        <circle cx="13" cy="10" r="4" />
        <circle cx="22" cy="23" r="4" />
      </>
    ),
    discount: (
      <>
        <path d="m16 2 5 4 6 1 1 6 3 4-4 5-1 6-6 1-4 3-5-4-6-1-1-6-3-4 4-5 1-6 6-1Z" />
        <path d="m11 22 11-12" />
        <circle cx="11" cy="11" r="2" />
        <circle cx="22" cy="22" r="2" />
      </>
    ),
    cancel: (
      <>
        <circle cx="16" cy="16" r="12" />
        <path d="m11 11 10 10M21 11 11 21" />
      </>
    ),
    pickup: (
      <>
        <path d="M25 12c0 6-9 15-9 15S7 18 7 12a9 9 0 1 1 18 0Z" />
        <circle cx="16" cy="12" r="3" />
        <path d="M9 24c-4 1-5 3-5 4 0 4 24 4 24 0 0-1-1-3-5-4" />
      </>
    ),
    edit: (
      <>
        <path d="m5 22-2 8 8-2L29 10l-6-6ZM19 8l6 6M5 22l6 6" />
      </>
    ),
    reorder: (
      <path d="M4 9h22m-5-5 5 5-5 5M28 24H6m5-5-5 5 5 5M9 4v10M23 19v10" />
    ),
    drag: (
      <path d="M11 7h.01M21 7h.01M11 16h.01M21 16h.01M11 25h.01M21 25h.01" />
    ),
  };
  return (
    <svg
      className="pp-block-svg"
      viewBox="0 0 34 34"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes[name]}
    </svg>
  );
}

function BlockRow({
  blockKey,
  enabled,
  arranging,
  dragging,
  handle,
}: {
  blockKey: BlockKey;
  enabled: boolean;
  arranging: boolean;
  dragging: boolean;
  handle: HandleProps;
}) {
  const block = blockByKey(blockKey)!;
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  // Optimistic: show the new state while saving.
  const on = fetcher.formData
    ? fetcher.formData.get("enabled") === "true"
    : enabled;

  useEffect(() => {
    if (fetcher.data?.message)
      shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  return (
    <div
      className={`pp-block-row${arranging ? " pp-block-row-arranging" : ""}`}
    >
      {arranging ? (
        <button
          type="button"
          className="pp-handle"
          aria-label={`Move ${block.title}. Use the up and down arrow keys.`}
          onPointerDown={handle.onPointerDown}
          onKeyDown={handle.onKeyDown}
          data-dragging={dragging}
        >
          <BlockIcon name="drag" />
        </button>
      ) : null}
      <div
        className={`pp-block-icon${block.key === "contact" ? " pp-block-icon-solid" : ""}`}
      >
        <BlockIcon name={block.key} />
      </div>
      <div className="pp-block-copy">
        <div className="pp-block-title-row">
          <h3>{block.title}</h3>
          <span className={`pp-block-badge${on ? " pp-block-badge-on" : ""}`}>
            {on ? "On" : "Off"}
          </span>
        </div>
        <p>{block.text}</p>
      </div>
      <div className="pp-block-actions">
        <Link
          className="pp-block-button pp-block-edit"
          to={`/app/app-blocks/${block.key}`}
        >
          <BlockIcon name="edit" />
          Edit
        </Link>
        {arranging ? null : (
          <button
            type="button"
            className="pp-block-switch"
            role="switch"
            aria-label={block.title}
            aria-checked={on}
            onClick={() =>
              fetcher.submit(
                { key: block.key, enabled: String(!on) },
                { method: "post" },
              )
            }
          >
            <span />
          </button>
        )}
      </div>
    </div>
  );
}

const HANDLE_STYLE = `
body:has(.pp-blocks-page) { margin:0; min-height:100vh; background:radial-gradient(ellipse at 77% -15%,#b6ceff77,transparent 53%),linear-gradient(135deg,#f5f8ff,#f7f9ff 50%,#f0f5ff); }
.pp-blocks-page { box-sizing:border-box; position:relative; isolation:isolate; width:100%; max-width:1200px; margin:0 auto; padding:15px 26px 64px; color:#090b39; font:16px/1.4 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.pp-blocks-page *,.pp-blocks-page *::before,.pp-blocks-page *::after { box-sizing:border-box; }
.pp-blocks-wave { position:absolute; z-index:-1; top:0; right:0; width:66%; height:112px; overflow:hidden; pointer-events:none; mask-image:linear-gradient(to right,transparent 0%,#000 28%); -webkit-mask-image:linear-gradient(to right,transparent 0%,#000 28%); }
.pp-blocks-header { position:relative; display:flex; align-items:center; gap:20px; margin-bottom:30px; padding-right:48px; min-height:75px; }
.pp-blocks-logo { display:grid; place-items:center; flex:none; width:72px; height:70px; border:1px solid #318aff; border-radius:18px; background:linear-gradient(135deg,#60b4ff,#0960ff 65%,#003acb); box-shadow:0 5px 8px #2d6ae62a,inset 0 1px 1px #8ec9ff; color:white; }
.pp-blocks-logo .pp-block-svg { width:43px; height:43px; stroke-width:2.3; }
.pp-blocks-header h1 { margin:0; font-size:40px; font-weight:800; line-height:1.1; letter-spacing:-1.6px; }
.pp-blocks-header h1 span { color:#0751ff; }
.pp-blocks-header p { margin:3px 0 0; font-size:20px; letter-spacing:-.4px; }
.pp-blocks-home { position:absolute; top:0; right:0; color:#3359b3; font-size:13px; text-decoration:none; }
.pp-blocks-home:hover { text-decoration:underline; }
.pp-blocks-panel { padding:18px 16px 24px; border:1px solid #c3d0ff; border-top:2px solid white; border-radius:24px; background:linear-gradient(125deg,#ffffffaa,#f8faffb8); box-shadow:0 9px 14px #3661bc21,inset 0 0 0 1px #ffffffb0; }
.pp-blocks-toolbar { display:flex; align-items:center; justify-content:space-between; gap:18px; padding:0 14px; margin-bottom:16px; min-height:44px; }
.pp-blocks-toolbar h2 { margin:0; font-size:22px; font-weight:800; letter-spacing:-.8px; }
.pp-block-button { display:inline-flex; align-items:center; justify-content:center; gap:12px; min-height:43px; padding:8px 18px; border:1px solid #a2bbff; border-radius:18px; color:#07134a; background:linear-gradient(#fff,#eff5ff); box-shadow:0 3px 5px #2457d62c,inset 0 1px 1px white; font:750 17px/1.2 Inter,sans-serif; text-decoration:none; cursor:pointer; white-space:nowrap; }
.pp-block-button .pp-block-svg { width:24px; height:24px; color:#0751ff; }
.pp-block-button:hover { background:linear-gradient(#fff,#e1ebff); }
.pp-block-svg { display:block; width:32px; height:34px; flex:none; }
.pp-block-item { position:relative; padding-bottom:10px; }
.pp-block-row { display:grid; grid-template-columns:60px minmax(0,1fr) auto; gap:28px; align-items:center; min-height:84px; padding:12px 14px; border:1px solid #ecf2ff; border-top-color:white; border-bottom-color:#c9d8ff; border-radius:22px; background:linear-gradient(110deg,#f6f9ff,#f9fbff 55%,#f3f6ff); box-shadow:0 3px 4px #436be90a; }
.pp-block-item:nth-child(even) .pp-block-row { background:linear-gradient(110deg,#eaf2ff,#dce8ff); border-bottom-color:#e6edff; }
.pp-block-row-arranging { grid-template-columns:24px 60px minmax(0,1fr) auto; }
.pp-block-icon { display:grid; place-items:center; width:60px; height:58px; border:1px solid #dce8ff; border-radius:15px; color:#0045db; background:linear-gradient(145deg,#e2edff,#c6daff); box-shadow:0 3px 4px #3d6ddd18,inset 0 1px 1px #e6f0ff; }
.pp-block-icon-solid { color:white; border-color:#40a2ff; background:linear-gradient(145deg,#20acff,#0769ff 55%,#0044d1); box-shadow:0 4px 6px #2475e730,inset 0 1px 1px #77caff; }
.pp-block-icon-solid .pp-block-svg { width:31px; }
.pp-block-copy { min-width:0; }
.pp-block-title-row { display:flex; align-items:center; flex-wrap:wrap; gap:14px; }
.pp-block-title-row h3 { margin:0; font-size:17px; line-height:1.25; font-weight:800; letter-spacing:-.65px; }
.pp-block-badge { display:inline-flex; align-items:center; justify-content:center; min-width:45px; padding:2px 11px; border-radius:18px; background:linear-gradient(#e9ecf3,#dce1ed); color:#18223d; font-size:16px; font-weight:550; line-height:1.3; }
.pp-block-badge-on { color:#075126; background:linear-gradient(#c1f5d1,#a3e9bb); }
.pp-block-copy p { margin:6px 0 0; font-size:16px; line-height:1.35; letter-spacing:-.35px; }
.pp-block-actions { display:flex; align-items:center; gap:34px; padding:0 5px 0 0; }
.pp-block-edit { min-width:100px; gap:8px; color:#003cc4; }
.pp-block-edit .pp-block-svg { width:23px; height:23px; }
.pp-block-switch { position:relative; flex:none; width:55px; height:28px; padding:0; border:0; border-radius:20px; background:linear-gradient(110deg,#a4b2ce,#bcc5d7); box-shadow:inset 0 1px 2px #6d7b9e1c; cursor:pointer; }
.pp-block-switch>span { position:absolute; left:4px; top:3px; width:22px; height:22px; border-radius:50%; background:white; box-shadow:0 2px 4px #3c518752; transition:transform .15s; }
.pp-block-switch[aria-checked="true"] { background:linear-gradient(110deg,#0086ff,#0048f5 70%,#0031bd); box-shadow:0 3px 5px #347be529,inset 0 1px 1px #006cff; }
.pp-block-switch[aria-checked="true"]>span { transform:translateX(25px); }
.pp-handle { all:unset; display:flex; justify-content:center; padding:5px 0; cursor:grab; touch-action:none; border-radius:6px; color:#4a69a6; }
.pp-handle .pp-block-svg { width:22px; height:25px; }
.pp-handle:hover { background:#dce8ff; }.pp-handle:active { cursor:grabbing; }
.pp-blocks-page :is(a,button):focus-visible,.pp-handle[data-dragging="true"] { outline:3px solid #0751ff; outline-offset:3px; }
@media(max-width:1000px) { .pp-blocks-page { padding:18px 20px 40px; }.pp-block-row { gap:18px; }.pp-block-actions { gap:18px; }.pp-block-title-row h3 { font-size:15px; }.pp-block-copy p { font-size:14px; }.pp-block-edit { min-width:82px; padding:8px 12px; } }
@media(max-width:650px) { .pp-blocks-page { padding:16px 12px 30px; }.pp-blocks-header { gap:14px; margin-bottom:24px; padding-right:0; }.pp-blocks-home { top:-12px; font-size:12px; }.pp-blocks-logo { width:56px; height:56px; border-radius:15px; }.pp-blocks-logo .pp-block-svg { width:34px; }.pp-blocks-header h1 { font-size:28px; letter-spacing:-1px; }.pp-blocks-header p { font-size:15px; }.pp-blocks-panel { padding:12px 10px 16px; border-radius:20px; }.pp-blocks-toolbar { padding:0 3px; gap:10px; flex-wrap:wrap; }.pp-blocks-toolbar h2 { font-size:19px; }.pp-block-button { font-size:14px; min-height:38px; gap:7px; padding:7px 11px; }.pp-block-row { grid-template-columns:44px minmax(0,1fr); gap:10px 14px; padding:12px; border-radius:18px; }.pp-block-icon { width:44px; height:44px; border-radius:12px; }.pp-block-icon .pp-block-svg { width:27px; height:29px; }.pp-block-title-row { gap:8px; }.pp-block-title-row h3 { font-size:15px; }.pp-block-badge { font-size:13px; min-width:35px; padding:2px 8px; }.pp-block-copy p { font-size:13px; }.pp-block-actions { grid-column:2; justify-content:space-between; padding:0; }.pp-block-row-arranging { grid-template-columns:20px 44px minmax(0,1fr); gap:10px; }.pp-block-row-arranging .pp-block-actions { grid-column:3; }.pp-blocks-wave { width:60%; height:90px; opacity:.55; } }
@media(prefers-reduced-motion:reduce) { .pp-block-switch>span { transition:none; } }
`;

export default function AppBlocks() {
  const { order, enabled } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [arranging, setArranging] = useState(false);
  const [draft, setDraft] = useState<string[]>(order);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [drag, setDrag] = useState<{
    key: string;
    from: number;
    over: number;
    startY: number;
    dy: number;
    height: number;
    mids: number[];
  } | null>(null);
  const rows = useRef(new Map<string, HTMLDivElement>());

  useEffect(() => {
    if (fetcher.data?.message)
      shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  // While the new order is saving, keep showing it (no flash back to the old one).
  const saving =
    fetcher.formData?.get("intent") === "reorder"
      ? (JSON.parse(String(fetcher.formData.get("order"))) as string[])
      : null;
  const list = arranging ? draft : (saving ?? order);

  function moveTo(key: string, index: number) {
    setDraft((prev) => {
      const from = prev.indexOf(key);
      if (from === -1 || index < 0 || index >= prev.length || from === index)
        return prev;
      const next = prev.filter((k) => k !== key);
      next.splice(index, 0, key);
      return next;
    });
  }

  function startArranging() {
    setDraft(order);
    setArranging(true);
  }

  function done() {
    setArranging(false);
    setDragKey(null);
    if (draft.join() !== order.join())
      fetcher.submit(
        { intent: "reorder", order: JSON.stringify(draft) },
        { method: "post" },
      );
  }

  /**
   * Pointer drag (mouse and touch). The picked row is lifted and follows the
   * pointer; the rows it passes slide out of the way. The order is committed
   * on release.
   */
  function onPointerMove(e: React.PointerEvent) {
    if (!drag) return;
    const dy = e.clientY - drag.startY;
    const center = drag.mids[drag.from] + dy;
    // Slot = how many other rows have their middle above the dragged row's middle.
    let over = 0;
    drag.mids.forEach((m, i) => {
      if (i !== drag.from && m < center) over++;
    });
    setDrag({ ...drag, dy, over });
  }

  function endDrag() {
    if (drag && drag.over !== drag.from) moveTo(drag.key, drag.over);
    setDrag(null);
    setDragKey(null);
  }

  /** How far a resting row slides to make room for the dragged one. */
  function shiftFor(i: number) {
    if (!drag || i === drag.from) return 0;
    if (drag.from < drag.over && i > drag.from && i <= drag.over)
      return -drag.height;
    if (drag.over < drag.from && i >= drag.over && i < drag.from)
      return drag.height;
    return 0;
  }

  const handleFor = (key: string): HandleProps => ({
    onPointerDown: (e) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const rects = draft.map((k) =>
        rows.current.get(k)?.getBoundingClientRect(),
      );
      const from = draft.indexOf(key);
      setDrag({
        key,
        from,
        over: from,
        startY: e.clientY,
        dy: 0,
        height: rects[from]?.height ?? 0,
        mids: rects.map((r) => (r ? r.top + r.height / 2 : 0)),
      });
      setDragKey(key);
    },
    onKeyDown: (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const i = draft.indexOf(key);
      moveTo(key, e.key === "ArrowUp" ? i - 1 : i + 1);
    },
  });

  return (
    <main className="pp-blocks-page">
      <style>{HANDLE_STYLE}</style>
      <svg
        className="pp-blocks-wave"
        viewBox="0 0 1000 140"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M-40-40H1040V-8C900-24 850 31 754 74C651 121 592 58 492 30C367-7 286 148 136 122C58 108 5 74-40 82Z"
          fill="#dbe7ff"
          opacity=".65"
        />
        <path
          d="M-40-40H1040V-15C909-25 853 10 764 63C649 132 592 74 493 34C369-16 305 56 212 89C112 124 41 113-40 70Z"
          fill="url(#pp-blocks-wave-fill)"
        />
        <defs>
          <linearGradient
            id="pp-blocks-wave-fill"
            x1="450"
            y1="-35"
            x2="490"
            y2="130"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#8da8ff" stopOpacity=".68" />
            <stop offset="1" stopColor="#dceaff" stopOpacity=".12" />
          </linearGradient>
        </defs>
      </svg>
      <header className="pp-blocks-header">
        <div className="pp-blocks-logo">
          <BlockIcon name="layers" />
        </div>
        <div>
          <h1>
            App{" "}<span>Blocks</span>
          </h1>
          <p>Show different editing features to your customers.</p>
        </div>
        <Link className="pp-blocks-home" to="/app">
          Home
        </Link>
      </header>
      <section className="pp-blocks-panel" aria-labelledby="pp-blocks-heading">
        <div className="pp-blocks-toolbar">
          <h2 id="pp-blocks-heading">Editing Blocks</h2>
          {arranging ? (
            <button type="button" className="pp-block-button" onClick={done}>
              Done
            </button>
          ) : (
            <button
              type="button"
              className="pp-block-button"
              onClick={startArranging}
            >
              <BlockIcon name="reorder" />
              Re-arrange Blocks
            </button>
          )}
        </div>
        <div
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {list.map((k, i) => (
            <div
              key={k}
              className="pp-block-item"
              ref={(el) => {
                if (el) rows.current.set(k, el);
                else rows.current.delete(k);
              }}
              style={
                drag?.key === k
                  ? {
                      transform: `translateY(${drag.dy}px)`,
                      position: "relative",
                      zIndex: 2,
                      boxShadow: "0 8px 24px rgba(0,0,0,.16)",
                      borderRadius: 22,
                      cursor: "grabbing",
                    }
                  : {
                      transform: `translateY(${shiftFor(i)}px)`,
                      transition: drag ? "transform 150ms ease" : undefined,
                    }
              }
            >
              <BlockRow
                blockKey={k as BlockKey}
                enabled={enabled[k as BlockKey]}
                arranging={arranging}
                dragging={dragKey === k}
                handle={handleFor(k)}
              />
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
