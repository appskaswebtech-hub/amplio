import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, parseJsonArray, updateSettings } from "../models/settings.server";
import { syncUpsellDiscount } from "../lib/thank-you-upsell.server";
import { BLOCKS, blockByKey, orderedBlocks, type BlockKey } from "../lib/app-blocks";
import { PageTitle } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  const order = orderedBlocks(parseJsonArray(s.blockOrder)).map((b) => b.key);
  const enabled = Object.fromEntries(BLOCKS.map((b) => [b.key, Boolean(s[b.field])])) as Record<BlockKey, boolean>;
  return { order, enabled };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();

  if (fd.get("intent") === "reorder") {
    const keys = parseJsonArray(String(fd.get("order") || "[]")).filter((k) => blockByKey(k));
    await updateSettings(shop, { blockOrder: JSON.stringify(orderedBlocks(keys).map((b) => b.key)) });
    return { ok: true, message: "Block order saved" };
  }

  const block = blockByKey(String(fd.get("key")));
  if (!block) return { ok: false, message: "Unknown block" };
  const on = fd.get("enabled") === "true";
  const settings = await updateSettings(shop, { [block.field]: on });

  // The grid upsell owns a discount code: create/remove it with the block.
  if (block.key === "upsell-grid") {
    const r = await syncUpsellDiscount(admin, settings);
    if (!r.ok) return { ok: false, message: `${block.title} ${on ? "on" : "off"}, but the discount failed: ${r.error}` };
  }
  return { ok: true, message: `${block.title} turned ${on ? "on" : "off"}` };
};

interface HandleProps {
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void;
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
  const on = fetcher.formData ? fetcher.formData.get("enabled") === "true" : enabled;

  useEffect(() => {
    if (fetcher.data?.message) shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  return (
    <s-box
      padding="base"
      borderStyle="solid none none none"
      borderWidth="base"
      borderColor="base"
      background="base"
    >
      <s-grid gridTemplateColumns={arranging ? "auto auto 1fr auto" : "auto 1fr auto"} gap="base" alignItems="center">
        {arranging ? (
          <button
            type="button"
            className="pp-handle"
            aria-label={`Move ${block.title}. Use the up and down arrow keys.`}
            onPointerDown={handle.onPointerDown}
            onKeyDown={handle.onKeyDown}
            data-dragging={dragging}
          >
            <s-icon type="drag-handle" />
          </button>
        ) : null}
        <s-box padding="small" background="subdued" borderRadius="base" border="base">
          <s-icon type={block.icon} />
        </s-box>
        <s-stack gap="small-500">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-text type="strong">{block.title}</s-text>
            {on ? <s-badge tone="success">On</s-badge> : <s-text color="subdued">Off</s-text>}
          </s-stack>
          <s-text color="subdued">{block.text}</s-text>
        </s-stack>
        <s-stack direction="inline" gap="base" alignItems="center">
          <s-link href={`/app/app-blocks/${block.key}`}>Edit</s-link>
          {arranging ? null : (
            <s-switch
              label={block.title}
              labelAccessibilityVisibility="exclusive"
              checked={on}
              onChange={() => fetcher.submit({ key: block.key, enabled: String(!on) }, { method: "post" })}
            />
          )}
        </s-stack>
      </s-grid>
    </s-box>
  );
}

const HANDLE_STYLE = `
.pp-handle { all:unset; cursor:grab; touch-action:none; padding:4px 2px; border-radius:6px; display:flex; color:#616161; }
.pp-handle:hover { background:#f1f1f1; }
.pp-handle:active { cursor:grabbing; }
.pp-handle:focus-visible, .pp-handle[data-dragging="true"] { outline:1.5px solid #303030; outline-offset:1px; }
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
    if (fetcher.data?.message) shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  // While the new order is saving, keep showing it (no flash back to the old one).
  const saving = fetcher.formData?.get("intent") === "reorder" ? (JSON.parse(String(fetcher.formData.get("order"))) as string[]) : null;
  const list = arranging ? draft : saving ?? order;

  function moveTo(key: string, index: number) {
    setDraft((prev) => {
      const from = prev.indexOf(key);
      if (from === -1 || index < 0 || index >= prev.length || from === index) return prev;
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
    if (draft.join() !== order.join()) fetcher.submit({ intent: "reorder", order: JSON.stringify(draft) }, { method: "post" });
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
    if (drag.from < drag.over && i > drag.from && i <= drag.over) return -drag.height;
    if (drag.over < drag.from && i >= drag.over && i < drag.from) return drag.height;
    return 0;
  }

  const handleFor = (key: string): HandleProps => ({
    onPointerDown: (e) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const rects = draft.map((k) => rows.current.get(k)?.getBoundingClientRect());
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
    <s-page heading="App Blocks">
      <style>{HANDLE_STYLE}</style>
      <s-link slot="breadcrumb-actions" href="/app">
        Home
      </s-link>
      <s-stack gap="base">
        <PageTitle title="App Blocks" subtitle="Show different editing features to your customers." />

        <s-section padding="none">
          <s-box padding="base">
            <s-stack direction="inline" justifyContent="space-between" alignItems="center">
              <s-heading>Editing Blocks</s-heading>
              {arranging ? (
                <s-button variant="tertiary" onClick={done}>
                  Done
                </s-button>
              ) : (
                <s-button variant="tertiary" onClick={startArranging}>
                  Re-arrange Blocks
                </s-button>
              )}
            </s-stack>
          </s-box>
          <div onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
            {list.map((k, i) => (
              <div
                key={k}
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
                        borderRadius: 8,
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
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
