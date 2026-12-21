import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  redirect,
  useActionData,
  useLoaderData,
  useNavigate,
  useSearchParams,
  useSubmit,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { StateSaveBar, useResyncOnLoad } from "../components/state-save-bar";
import { DIALOG_CSS } from "../components/app-dialog";
import { CONTENT_CSS } from "../components/content-blocks-ui";
import {
  BLOCK_PAGE_CSS,
  BlockPageBody,
  type BlockForm,
  type CheckoutColours,
  type PageBlock,
} from "../components/block-page-ui";
import {
  MAX_CONTENT_BLOCKS,
  PAGE_TYPES,
  TEMPLATE_BY_TYPE,
  newBlock,
  parseBlock,
  parseRefs,
  type ContentType,
} from "../lib/content-blocks";
import {
  blockOf,
  blockUsage,
  moveInlineBlocks,
} from "../lib/content-blocks.server";
import { iconoirNames } from "../lib/iconoir.server";

/**
 * Create saved block / edit a saved block, for the block types with their own
 * page (Trust badges, Featured review, Purchase reassurance, Payment icons).
 *   /app/blocks/new?type=TRUST_BADGES&strategy=<id>   (opened from a strategy)
 *   /app/blocks/<id>?strategy=<id>
 * Saving a new block opened from a strategy also adds it to that strategy.
 */

const isPageType = (t: unknown): t is PageBlock["type"] =>
  PAGE_TYPES.includes(t as ContentType);

type Admin = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

/** The published checkout's colours for the preview, or why they aren't available. */
async function checkoutColours(
  admin: Admin,
): Promise<{ colours: CheckoutColours | null; note: string }> {
  try {
    const res = await admin.graphql(
      `#graphql
      query BlockCheckoutColours {
        checkoutAndAccountsConfigurations(first: 1, query: "is_published:true") {
          nodes {
            id
            branding {
              designTokens { colors { palette { color1 color2 color3 color4 color5 color6 } } }
              components { shared { colors { accent button control } } }
            }
          }
        }
      }`,
    );
    const json = (await res.json()) as {
      data?: {
        checkoutAndAccountsConfigurations?: {
          nodes: Array<{
            branding?: {
              designTokens?: { colors?: { palette?: Record<string, string | null> } };
              components?: { shared?: { colors?: Record<string, string | null> } };
            } | null;
          }>;
        };
      };
    };
    if ((json as { errors?: unknown }).errors || !json.data?.checkoutAndAccountsConfigurations)
      return {
        colours: null,
        note: "Amplio can't read your checkout settings yet. Open the app again and accept the new permission.",
      };
    const node = json.data.checkoutAndAccountsConfigurations.nodes?.[0];
    const palette = node?.branding?.designTokens?.colors?.palette ?? {};
    const hexes = Object.values(palette).filter(
      (c): c is string => !!c && /^#[0-9a-f]{6}$/i.test(c),
    );
    if (hexes.length < 2)
      return {
        colours: null,
        note: "Your checkout uses Shopify's default colours.",
      };
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const lum = (h: string) => {
      const [r, g, b] = rgb(h).map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const sorted = [...hexes].sort((a, b) => lum(a) - lum(b));
    const text = sorted[0];
    const bg = sorted[sorted.length - 1];
    const mix = (a: string, b: string, t: number) =>
      `#${rgb(a)
        .map((v, i) => Math.round(v + (rgb(b)[i] - v) * t))
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("")}`;
    const shared = node?.branding?.components?.shared?.colors ?? {};
    const ref = (v?: string | null) =>
      v && /^#[0-9a-f]{6}$/i.test(v)
        ? v
        : v && palette[v.toLowerCase()]
          ? palette[v.toLowerCase()]!
          : null;
    return {
      colours: {
        text,
        bg,
        muted: mix(text, bg, 0.4),
        border: mix(text, bg, 0.8),
        fill: mix(text, bg, 0.93),
        accent: ref(shared.accent) ?? ref(shared.button) ?? "#005bd3",
      },
      note: "",
    };
  } catch (e) {
    console.error("checkout colours", e);
    return {
      colours: null,
      note: "Amplio can't read your checkout settings yet. Open the app again and accept the new permission.",
    };
  }
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const strategyId = url.searchParams.get("strategy") ?? "";
  const strategy = strategyId
    ? await db.offer.findFirst({
        where: { id: strategyId, shop },
        select: { id: true, title: true },
      })
    : null;
  const back = strategy ? `/app/strategies/${strategy.id}` : "/app/strategies";

  let form: BlockForm;
  let usedBy: { id: string; title: string }[] = [];
  if (params.id === "new") {
    const type = url.searchParams.get("type");
    if (!isPageType(type)) throw redirect(back);
    form = {
      name: TEMPLATE_BY_TYPE[type].title,
      status: "ACTIVE",
      devices: "ALL",
      block: newBlock(type) as PageBlock,
    };
  } else {
    const row = await db.savedBlock.findFirst({
      where: { id: String(params.id), shop },
    });
    const block = row ? blockOf(row.block) : null;
    if (!row || !block || !isPageType(block.type)) throw redirect(back);
    form = {
      name: row.name,
      status: row.status === "DRAFT" ? "DRAFT" : "ACTIVE",
      devices:
        row.devices === "DESKTOP" || row.devices === "MOBILE"
          ? row.devices
          : "ALL",
      block: block as PageBlock,
    };
    usedBy = (await blockUsage(shop)).get(row.id) ?? [];
  }
  const [{ colours, note }, shopData] = await Promise.all([
    checkoutColours(admin),
    admin
      .graphql(`#graphql
        query BlockShopCurrency { shop { currencyCode } }`)
      .then((r) => r.json())
      .catch(() => null),
  ]);
  return {
    id: params.id === "new" ? null : String(params.id),
    strategy,
    back,
    form,
    usedBy,
    icons: iconoirNames(),
    currency: (shopData?.data?.shop?.currencyCode as string) || "USD",
    colours,
    coloursNote: note,
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const strategyId = url.searchParams.get("strategy") ?? "";
  const back = strategyId ? `/app/strategies/${strategyId}` : "/app/strategies";
  const fd = await request.formData();

  if (fd.get("intent") === "delete") {
    if (params.id !== "new")
      await db.savedBlock.deleteMany({ where: { id: String(params.id), shop } });
    return redirect(back);
  }

  let data: Partial<BlockForm> = {};
  try {
    data = JSON.parse(String(fd.get("data") ?? "{}")) as Partial<BlockForm>;
  } catch {
    data = {};
  }
  const block = parseBlock(data.block);
  if (!block || !isPageType(block.type))
    return { ok: false, message: "Add at least one row before saving" };
  const name = String(data.name ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
  if (!name) return { ok: false, message: "Give the block a name" };
  const fields = {
    name,
    type: block.type,
    block: JSON.stringify(block),
    status: data.status === "DRAFT" ? "DRAFT" : "ACTIVE",
    devices:
      data.devices === "DESKTOP" || data.devices === "MOBILE"
        ? data.devices
        : "ALL",
  };

  if (params.id === "new") {
    const row = await db.savedBlock.create({ data: { shop, ...fields } });
    // Opened from a strategy: the strategy uses the new block.
    const offer = strategyId
      ? await db.offer.findFirst({
          where: { id: strategyId, shop },
          select: { id: true, content: true },
        })
      : null;
    if (offer) {
      const refs = parseRefs(await moveInlineBlocks(shop, offer.id, offer.content));
      if (!refs.includes(row.id) && refs.length < MAX_CONTENT_BLOCKS)
        await db.offer.update({
          where: { id: offer.id },
          data: {
            content: JSON.stringify([...refs, row.id].map((ref) => ({ ref }))),
          },
        });
    }
    return redirect(
      `/app/blocks/${row.id}?${new URLSearchParams({
        ...(strategyId ? { strategy: strategyId } : {}),
        created: "1",
      })}`,
    );
  }
  const r = await db.savedBlock.updateMany({
    where: { id: String(params.id), shop },
    data: fields,
  });
  return r.count
    ? { ok: true, message: "Block saved" }
    : { ok: false, message: "This block no longer exists" };
};

export default function SavedBlockPage() {
  const d = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const submit = useSubmit();
  const navigate = useNavigate();
  const shopify = useAppBridge();
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState<BlockForm>(d.form);
  useResyncOnLoad(d.form, setForm);
  // A new block isn't saved yet, so the save bar shows right away.
  const dirty = d.id === null || JSON.stringify(form) !== JSON.stringify(d.form);

  useEffect(() => {
    if (result?.message) shopify.toast.show(result.message, { isError: !result.ok });
  }, [result, shopify]);
  useEffect(() => {
    if (params.get("created")) {
      shopify.toast.show("Block saved");
      const next = new URLSearchParams(params);
      next.delete("created");
      setParams(next, { replace: true });
    }
  }, [params, setParams, shopify]);

  const title = TEMPLATE_BY_TYPE[form.block.type].title;
  return (
    <s-page heading={d.id ? form.name || title : "Create saved block"} inlineSize="base">
      <s-link slot="breadcrumb-actions" href={d.back}>
        {d.strategy?.title || "Strategies"}
      </s-link>
      {d.id ? (
        <s-button
          slot="secondary-actions"
          tone="critical"
          onClick={() => submit({ intent: "delete" }, { method: "post" })}
        >
          Delete block
        </s-button>
      ) : null}
      <StateSaveBar
        id="block-save-bar"
        dirty={dirty}
        onSave={() =>
          submit(
            {
              intent: "save",
              // A Rewards bar counts money in the shop's currency.
              data: JSON.stringify(
                form.block.type === "REWARDS"
                  ? { ...form, block: { ...form.block, currency: d.currency } }
                  : form,
              ),
            },
            { method: "post" },
          )
        }
        onDiscard={() => (d.id ? setForm(d.form) : navigate(d.back))}
      />
      <style>{DIALOG_CSS + CONTENT_CSS + BLOCK_PAGE_CSS}</style>
      <BlockPageBody
        form={form}
        setForm={setForm}
        isNew={d.id === null}
        strategyTitle={d.strategy?.title ?? null}
        usedBy={d.usedBy}
        icons={d.icons}
        currency={d.currency}
        colours={d.colours}
        coloursNote={d.coloursNote}
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
