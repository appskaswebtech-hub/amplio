import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, parseJsonArray, updateSettings } from "../models/settings.server";
import { syncUpsellDiscount } from "../lib/thank-you-upsell.server";
import { BLOCKS, blockByKey, orderedBlocks, type BlockKey } from "../lib/app-blocks";
import { Hero, IconTile } from "../components/ui";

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

function BlockRow({
  blockKey,
  enabled,
  arranging,
  dragging,
  onMove,
  onDragStart,
  onDragEnter,
  onDragEnd,
}: {
  blockKey: BlockKey;
  enabled: boolean;
  arranging: boolean;
  dragging: boolean;
  onMove: (by: number) => void;
  onDragStart: () => void;
  onDragEnter: () => void;
  onDragEnd: () => void;
}) {
  const block = blockByKey(blockKey)!;
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  // Optimistic: show the new state while saving.
  const on = fetcher.formData ? fetcher.formData.get("enabled") === "true" : enabled;

  useEffect(() => {
    if (fetcher.data?.message) shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  // While arranging, the whole row drags (native drag and drop); the grip
  // button also moves it with the arrow keys.
  const drag = arranging
    ? {
        draggable: true,
        tabIndex: 0,
        "aria-label": `${block.title}. Use the up and down arrow keys to move it.`,
        style: { cursor: dragging ? "grabbing" : "grab" },
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            onMove(e.key === "ArrowUp" ? -1 : 1);
          }
        },
        onDragStart: (e: React.DragEvent) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", blockKey);
          onDragStart();
        },
        onDragEnter,
        onDragOver: (e: React.DragEvent) => e.preventDefault(),
        onDrop: (e: React.DragEvent) => e.preventDefault(),
        onDragEnd,
      }
    : {};

  // Native drag and drop needs a plain element: web components and buttons
  // don't start drags reliably. The div only carries the drag behaviour.
  return (
    <div {...drag}>
      <s-box
        padding="base"
        borderStyle="solid none none none"
        borderWidth="base"
        borderColor="base"
        background={dragging ? "subdued" : undefined}
      >
        <s-grid gridTemplateColumns={arranging ? "auto auto minmax(0, 1fr) auto" : "auto minmax(0, 1fr) auto"} gap="base" alignItems="center">
          {arranging ? <s-icon type="drag-handle" tone="neutral" /> : null}
          <IconTile icon={block.icon} tone={on ? "accent" : "neutral"} />
          <s-stack gap="small-500">
            <s-stack direction="inline" gap="small" alignItems="center">
              <s-text type="strong">{block.title}</s-text>
              {on ? (
                <s-badge tone="success" icon="status-active">
                  On
                </s-badge>
              ) : (
                <s-badge>Off</s-badge>
              )}
            </s-stack>
            <s-text color="subdued">{block.text}</s-text>
          </s-stack>
          {arranging ? (
            <s-link href={`/app/app-blocks/${block.key}`}>Edit</s-link>
          ) : (
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-link href={`/app/app-blocks/${block.key}`}>Edit</s-link>
              <s-switch
                label={block.title}
                labelAccessibilityVisibility="exclusive"
                checked={on}
                onChange={() => fetcher.submit({ key: block.key, enabled: String(!on) }, { method: "post" })}
              />
            </s-stack>
          )}
        </s-grid>
      </s-box>
    </div>
  );
}

export default function AppBlocks() {
  const { order, enabled } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [arranging, setArranging] = useState(false);
  const [draft, setDraft] = useState<string[]>(order);
  const [dragKey, setDragKey] = useState<string | null>(null);

  useEffect(() => {
    if (fetcher.data?.message) shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  // While the new order is saving, keep showing it (no flash back to the old one).
  const saving = fetcher.formData?.get("intent") === "reorder" ? (JSON.parse(String(fetcher.formData.get("order"))) as string[]) : null;
  const list = arranging ? draft : (saving ?? order);

  function move(key: string, by: number) {
    setDraft((prev) => {
      const from = prev.indexOf(key);
      const to = from + by;
      if (from === -1 || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      next.splice(from, 1);
      next.splice(to, 0, key);
      return next;
    });
  }

  /** Dragging over another row puts the dragged block in its place. */
  function dragOver(target: string) {
    if (!dragKey || dragKey === target) return;
    setDraft((prev) => {
      const next = prev.filter((k) => k !== dragKey);
      next.splice(prev.indexOf(target), 0, dragKey);
      return next;
    });
  }

  function startArranging() {
    setDraft(order);
    setArranging(true);
  }

  function done() {
    setArranging(false);
    if (draft.join() !== order.join()) fetcher.submit({ intent: "reorder", order: JSON.stringify(draft) }, { method: "post" });
  }

  return (
    <s-page heading="App Blocks">
      <s-link slot="breadcrumb-actions" href="/app">
        Home
      </s-link>
      <s-stack gap="base">
        <Hero
          icon="apps"
          title="App Blocks"
          subtitle="Show different editing features to your customers. They appear on the thank-you and order status pages in this order."
          badge={<s-badge tone="info">{`${Object.values(enabled).filter(Boolean).length} of ${list.length} on`}</s-badge>}
        />

        <s-section padding="none">
          <s-box padding="base">
            <s-stack direction="inline" justifyContent="space-between" alignItems="center">
              <s-heading>Editing Blocks</s-heading>
              {arranging ? (
                <s-link onClick={done}>Done</s-link>
              ) : (
                <s-button variant="tertiary" onClick={startArranging}>
                  Re-arrange Blocks
                </s-button>
              )}
            </s-stack>
          </s-box>
          {list.map((k) => (
            <BlockRow
              key={k}
              blockKey={k as BlockKey}
              enabled={enabled[k as BlockKey]}
              arranging={arranging}
              dragging={dragKey === k}
              onMove={(by) => move(k, by)}
              onDragStart={() => setDragKey(k)}
              onDragEnter={() => dragOver(k)}
              onDragEnd={() => setDragKey(null)}
            />
          ))}
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
