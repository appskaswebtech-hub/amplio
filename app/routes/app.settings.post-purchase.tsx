import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../models/settings.server";
import {
  TIME_RE,
  UPSELL_TIMES,
  minutesLabel,
  parseExcludedProducts,
  parseLockAttributes,
  parseStrings,
  parseTimeWindows,
  type ExcludedProduct,
  type LockAttribute,
  type TimeWindow,
} from "../lib/edit-rules";
import {
  GeneralCard as SettingsCard,
  ThemeSettingsHeading as SettingsHeading,
  GeneralRow as SettingsRow,
  GENERAL_STYLE,
  POST_STYLE,
  SettingsField,
  SettingsSelect,
  SettingsButton,
  SettingsToggle,
  SettingsChoices,
  SettingsChoice,
  SettingsNotice,
  SettingsText,
} from "../components/settings-theme";

type Admin = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

/** Sales channels seen on recent orders (Shopify lets apps read the last 60 days). */
const channelCache = new Map<
  string,
  { at: number; list: { source: string; app: string; orders: number }[] }
>();
async function recentChannels(admin: Admin, shop: string) {
  const hit = channelCache.get(shop);
  if (hit && Date.now() - hit.at < 1_800_000) return hit.list;
  const counts = new Map<
    string,
    { source: string; app: string; orders: number }
  >();
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  let after: string | null = null;
  for (let page = 0; page < 4; page++) {
    const res: Response = await admin.graphql(
      `#graphql
      query SettingsChannels($after: String, $query: String) {
        orders(first: 250, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
          pageInfo { hasNextPage endCursor }
          nodes { sourceName app { name } }
        }
      }`,
      { variables: { after, query: `created_at:>=${since}` } },
    );
    const data:
      | {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: { sourceName: string | null; app: { name: string } | null }[];
        }
      | undefined = (await res.json()).data?.orders;
    if (!data) break;
    for (const o of data.nodes) {
      const source = o.sourceName ?? "";
      // Online Store and Point of Sale orders always go through checkout.
      if (!source || source === "web" || source === "pos") continue;
      const c = counts.get(source) ?? {
        source,
        app: o.app?.name ?? "",
        orders: 0,
      };
      c.orders++;
      counts.set(source, c);
    }
    if (!data.pageInfo.hasNextPage) break;
    after = data.pageInfo.endCursor;
  }
  const list = [...counts.values()]
    .sort((a, b) => b.orders - a.orders)
    .slice(0, 12);
  channelCache.set(shop, { at: Date.now(), list });
  return list;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [s, tzRes, channels] = await Promise.all([
    getSettings(session.shop),
    admin.graphql(`#graphql
      query SettingsTimezone { shop { ianaTimezone } }`),
    recentChannels(admin, session.shop).catch((e) => {
      console.error("channel lookup failed", e);
      return [];
    }),
  ]);
  return {
    timeZone:
      ((await tzRes.json()).data?.shop?.ianaTimezone as string) || "UTC",
    channels,
    editWindowMinutes: s.editWindowMinutes,
    timeWindows: parseTimeWindows(s.timeWindows),
    noEditCountries: parseStrings(s.noEditCountries),
    noHoldChannels: parseStrings(s.noHoldChannels),
    lockTags: parseStrings(s.lockTags),
    lockAttributes: parseLockAttributes(s.lockAttributes),
    postEditPayment: s.postEditPayment,
    fulfillmentHold: s.fulfillmentHold,
    productExclusions: parseExcludedProducts(s.productExclusions),
    recommendMatching: s.recommendMatching,
    hideFreeItems: s.hideFreeItems,
  };
};

const LISTS = [
  "timeWindows",
  "noEditCountries",
  "noHoldChannels",
  "lockTags",
  "lockAttributes",
  "productExclusions",
] as const;
const BOOLS = [
  "fulfillmentHold",
  "recommendMatching",
  "hideFreeItems",
] as const;
type ListField = (typeof LISTS)[number];

/** Validates and normalises a submitted list; null = invalid. */
function cleanList(field: ListField, raw: unknown): unknown[] | null {
  if (!Array.isArray(raw) || raw.length > 50) return null;
  const str = (v: unknown, max = 80) =>
    String(v ?? "")
      .trim()
      .slice(0, max);
  const unique = <T,>(xs: T[], key: (x: T) => string) =>
    xs.filter((x, i) => xs.findIndex((y) => key(y) === key(x)) === i);
  switch (field) {
    case "timeWindows": {
      const out = raw.map((w) => ({
        from: str(w?.from, 5),
        to: str(w?.to, 5),
        minutes: Math.max(
          0,
          Math.min(1440, Math.round(Number(w?.minutes) || 0)),
        ),
      }));
      return out.every(
        (w) => TIME_RE.test(w.from) && TIME_RE.test(w.to) && w.from !== w.to,
      )
        ? out
        : null;
    }
    case "noEditCountries": {
      const out = raw.map((c) => str(c, 2).toUpperCase());
      return out.every((c) => /^[A-Z]{2}$/.test(c))
        ? unique(out, (c) => c)
        : null;
    }
    case "noHoldChannels":
      return unique(raw.map((c) => str(c)).filter(Boolean), (c) =>
        c.toLowerCase(),
      );
    case "lockTags":
      return unique(raw.map((t) => str(t, 40)).filter(Boolean), (t) =>
        t.toLowerCase(),
      );
    case "lockAttributes":
      return unique(
        raw
          .map((a) => ({ name: str(a?.name, 60), value: str(a?.value, 120) }))
          .filter((a) => a.name && a.value),
        (a) => `${a.name.toLowerCase()}=${a.value.toLowerCase()}`,
      );
    case "productExclusions":
      return unique(
        raw
          .map((p) => ({ id: str(p?.id, 80), title: str(p?.title, 200) }))
          .filter((p) => p.id.startsWith("gid://shopify/Product/")),
        (p) => p.id,
      );
  }
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const field = String(fd.get("field"));
  const value = String(fd.get("value") ?? "");

  if ((LISTS as readonly string[]).includes(field)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      return { ok: false, message: "Invalid value" };
    }
    const list = cleanList(field as ListField, parsed);
    if (!list) return { ok: false, message: "Check the value and try again" };
    await updateSettings(session.shop, { [field]: JSON.stringify(list) });
    return { ok: true, message: "Saved" };
  }
  if ((BOOLS as readonly string[]).includes(field)) {
    await updateSettings(session.shop, { [field]: value === "true" });
    return { ok: true, message: "Saved" };
  }
  if (field === "editWindowMinutes") {
    const n = Number(value);
    if (!(UPSELL_TIMES as readonly number[]).includes(n))
      return { ok: false, message: "Pick a time from the list" };
    await updateSettings(session.shop, { editWindowMinutes: n });
    return { ok: true, message: "Upsell window saved" };
  }
  if (field === "postEditPayment") {
    if (value !== "REDIRECT" && value !== "INLINE")
      return { ok: false, message: "Unknown option" };
    await updateSettings(session.shop, { postEditPayment: value });
    return { ok: true, message: "Saved" };
  }
  return { ok: false, message: "Unknown setting" };
};

/**
 * One setting that saves as soon as it changes. Shows the new value while
 * saving (optimistic) and a toast when done.
 */
function useSetting<T>(field: string, saved: T): [T, (v: T) => void, boolean] {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  useEffect(() => {
    if (fetcher.data && !fetcher.data.ok)
      shopify.toast.show(fetcher.data.message, { isError: true });
  }, [fetcher.data, shopify]);
  const pending = fetcher.formData?.get("value");
  const value =
    pending != null
      ? typeof saved === "string"
        ? (pending as T)
        : (JSON.parse(String(pending)) as T)
      : saved;
  const set = (v: T) =>
    fetcher.submit(
      { field, value: typeof v === "string" ? v : JSON.stringify(v) },
      { method: "post" },
    );
  return [value, set, fetcher.state !== "idle"];
}

function Chips<T>({
  items,
  label,
  onRemove,
}: {
  items: T[];
  label: (x: T) => string;
  onRemove: (x: T) => void;
}) {
  return (
    <div className="pp-chiplist">
      {items.map((x) => (
        <s-clickable-chip
          key={label(x)}
          removable
          accessibilityLabel={`Remove ${label(x)}`}
          onRemove={() => onRemove(x)}
        >
          {label(x)}
        </s-clickable-chip>
      ))}
    </div>
  );
}

function TimeWindows({
  saved,
  timeZone,
}: {
  saved: TimeWindow[];
  timeZone: string;
}) {
  const [windows, setWindows] = useSetting<TimeWindow[]>("timeWindows", saved);
  const [adding, setAdding] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [minutes, setMinutes] = useState("10");
  const valid = TIME_RE.test(from) && TIME_RE.test(to) && from !== to;

  function add() {
    if (!valid) return;
    setWindows([...windows, { from, to, minutes: Number(minutes) }]);
    setAdding(false);
    setFrom("");
    setTo("");
  }

  return (
    <SettingsCard
      heading="Time-of-day windows"
      description="Give orders placed at certain times a shorter window, or no hold at all, so they still make your carrier's last pickup."
    >
      {windows.length ? (
        <s-stack gap="small">
          {windows.map((w, i) => (
            <SettingsRow
              key={`${w.from}-${w.to}-${i}`}
              kind="static"
              icon="clock"
              title={`${w.from} – ${w.to}`}
              text={
                w.minutes
                  ? `${minutesLabel(w.minutes)} to edit`
                  : "No hold: released right away"
              }
              right={
                <SettingsButton
                  variant="tertiary"
                  icon="delete"
                  accessibilityLabel={`Remove ${w.from} to ${w.to}`}
                  onClick={() => setWindows(windows.filter((_, j) => j !== i))}
                />
              }
            />
          ))}
        </s-stack>
      ) : (
        <SettingsText color="subdued">
          No time windows. Every order gets the window above.
        </SettingsText>
      )}
      <SettingsText color="subdued">
        Times are in your store&apos;s time zone ({timeZone}). A window ends a
        set time after the order is placed, so an order at 13:55 with 10 minutes
        is released at 14:05.
      </SettingsText>
      {adding ? (
        <s-stack gap="small">
          <div className="pp-inline-form">
            <SettingsField
              label="From"
              placeholder="13:00"
              value={from}
              onInput={(e) => setFrom(e.currentTarget.value.trim())}
            />
            <SettingsField
              label="To"
              placeholder="15:00"
              value={to}
              onInput={(e) => setTo(e.currentTarget.value.trim())}
            />
            <SettingsSelect
              label="Window"
              value={minutes}
              onChange={(e) => setMinutes(e.currentTarget.value)}
            >
              <option value="0">No hold</option>
              {UPSELL_TIMES.map((m) => (
                <option key={m} value={String(m)}>
                  {minutesLabel(m)}
                </option>
              ))}
            </SettingsSelect>
          </div>
          {from && to && !valid ? (
            <SettingsText tone="critical">
              Use 24-hour times like 09:30, and different start and end times.
            </SettingsText>
          ) : null}
          <s-stack direction="inline" gap="small">
            <SettingsButton variant="primary" onClick={add} disabled={!valid}>
              Add
            </SettingsButton>
            <SettingsButton onClick={() => setAdding(false)}>
              Cancel
            </SettingsButton>
          </s-stack>
        </s-stack>
      ) : (
        <s-stack direction="inline">
          <SettingsButton onClick={() => setAdding(true)}>
            Add time window
          </SettingsButton>
        </s-stack>
      )}
    </SettingsCard>
  );
}

/** Text input + "Add" button that appends one value to a saved list. */
function AddOne({
  label,
  placeholder,
  button,
  details,
  transform = (v) => v,
  validate = (v) => !!v,
  onAdd,
  width,
}: {
  label: string;
  placeholder: string;
  button: string;
  details?: string;
  transform?: (v: string) => string;
  validate?: (v: string) => boolean;
  onAdd: (v: string) => void;
  width?: number;
}) {
  const [v, setV] = useState("");
  const ok = validate(v);
  const submit = () => {
    if (!ok) return;
    onAdd(v);
    setV("");
  };
  return (
    <s-stack gap="small-300">
      <div className="pp-inline-form">
        {/* Enter in the field (inside) adds the value; the field itself is the keyboard target. */}
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
        <div
          style={{ width: width ?? 220 }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
        >
          <SettingsField
            label={label}
            placeholder={placeholder}
            value={v}
            onInput={(e) => setV(transform(e.currentTarget.value))}
          />
        </div>
        <SettingsButton onClick={submit} disabled={!ok}>
          {button}
        </SettingsButton>
      </div>
      {details ? <SettingsText color="subdued">{details}</SettingsText> : null}
    </s-stack>
  );
}

export default function PostPurchaseSettings() {
  const d = useLoaderData<typeof loader>();
  const shopify = useAppBridge();
  const [windowMin, setWindowMin] = useSetting<string>(
    "editWindowMinutes",
    String(d.editWindowMinutes),
  );
  const [countries, setCountries] = useSetting<string[]>(
    "noEditCountries",
    d.noEditCountries,
  );
  const [channels, setChannels] = useSetting<string[]>(
    "noHoldChannels",
    d.noHoldChannels,
  );
  const [tags, setTags] = useSetting<string[]>("lockTags", d.lockTags);
  const [attrs, setAttrs] = useSetting<LockAttribute[]>(
    "lockAttributes",
    d.lockAttributes,
  );
  const [payment, setPayment] = useSetting<string>(
    "postEditPayment",
    d.postEditPayment,
  );
  const [hold, setHold] = useSetting<boolean>(
    "fulfillmentHold",
    d.fulfillmentHold,
  );
  const [exclusions, setExclusions] = useSetting<ExcludedProduct[]>(
    "productExclusions",
    d.productExclusions,
  );
  const [matching, setMatching] = useSetting<boolean>(
    "recommendMatching",
    d.recommendMatching,
  );
  const [hideFree, setHideFree] = useSetting<boolean>(
    "hideFreeItems",
    d.hideFreeItems,
  );
  const [attrName, setAttrName] = useState("");
  const [attrValue, setAttrValue] = useState("");

  const regionName = (code: string) => {
    try {
      return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
    } catch {
      return code;
    }
  };
  const windowOptions = (UPSELL_TIMES as readonly number[]).includes(
    Number(windowMin),
  )
    ? UPSELL_TIMES
    : [...UPSELL_TIMES, Number(windowMin)].sort((a, b) => a - b);

  async function pickExclusions() {
    const selected = (await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: false },
      selectionIds: exclusions.map((p) => ({ id: p.id })),
    })) as unknown as { id: string; title: string }[] | undefined;
    if (selected)
      setExclusions(selected.map((p) => ({ id: p.id, title: p.title })));
  }

  function addAttr() {
    if (!attrName.trim() || !attrValue.trim()) return;
    setAttrs([...attrs, { name: attrName.trim(), value: attrValue.trim() }]);
    setAttrName("");
    setAttrValue("");
  }

  return (
    <div className="gs-page gs-post-page">
      <style>{GENERAL_STYLE + POST_STYLE}</style>
      <svg
        className="gs-wave"
        viewBox="0 0 900 140"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M-20 140C246 132 285 59 410 86S575 67 671 10 795-13 920-20V140Z"
          fill="#bac6ff"
          opacity=".5"
        />
      </svg>
      <SettingsHeading>Post-Purchase Editing</SettingsHeading>

      <SettingsCard
        heading="Upsell Window"
        description="Define how long customers have to add products after checkout."
      >
        <SettingsSelect
          label="Allotted Upsell Time"
          value={windowMin}
          details="Choose how long customers have to add upsells after placing their order."
          onChange={(e) => setWindowMin(e.currentTarget.value)}
        >
          {windowOptions.map((m) => (
            <option key={m} value={String(m)}>
              {minutesLabel(m)}
            </option>
          ))}
        </SettingsSelect>
        <SettingsNotice tone="info">
          Did you know? Most post-purchase upsells happen within the first 30
          minutes of an order. A shorter window gets orders to your warehouse
          sooner.
        </SettingsNotice>
      </SettingsCard>

      <TimeWindows saved={d.timeWindows} timeZone={d.timeZone} />

      <SettingsCard
        heading="Countries without order editing"
        description="Orders shipping to these countries get no edit window and no post-purchase upsells. Use this when a country's taxes or duties are calculated before fulfilment, so an edited order could not ship."
      >
        {countries.length ? (
          <Chips
            items={countries}
            label={(c) => `${c} · ${regionName(c)}`}
            onRemove={(c) => setCountries(countries.filter((x) => x !== c))}
          />
        ) : (
          <SettingsText color="subdued">
            No countries yet. Every order gets the window above.
          </SettingsText>
        )}
        <AddOne
          label="Country code"
          placeholder="US"
          button="Add country"
          width={110}
          transform={(v) =>
            v
              .replace(/[^a-z]/gi, "")
              .slice(0, 2)
              .toUpperCase()
          }
          validate={(v) => /^[A-Z]{2}$/.test(v) && !countries.includes(v)}
          onAdd={(v) => setCountries([...countries, v])}
          details="Two-letter ISO codes (US, CA, GB …). Decided by the shipping address on the order; checkout-time upsells are not affected."
        />
      </SettingsCard>

      <SettingsCard
        heading="Sales channels without a hold"
        description="Orders from these sales channels are never held and get no edit window or post-purchase upsells. Use this for marketplace and return apps whose orders don't go through your checkout."
      >
        {channels.length ? (
          <Chips
            items={channels}
            label={(c) => c}
            onRemove={(c) => setChannels(channels.filter((x) => x !== c))}
          />
        ) : (
          <SettingsText color="subdued">
            No sales channels yet. Orders from every channel are held as normal.
          </SettingsText>
        )}
        {d.channels.some((c) => !channels.includes(c.source)) ? (
          <s-stack gap="small-300">
            <SettingsText type="strong">
              Your sales channels, last 60 days
            </SettingsText>
            <div className="pp-chiplist">
              {d.channels
                .filter((c) => !channels.includes(c.source))
                .map((c) => (
                  <s-clickable-chip
                    key={c.source}
                    accessibilityLabel={`Add ${c.source}`}
                    onClick={() => setChannels([...channels, c.source])}
                  >
                    + {c.source}
                    {c.app ? ` ${c.app}` : ""} · {c.orders} orders
                  </s-clickable-chip>
                ))}
            </div>
          </s-stack>
        ) : null}
        <AddOne
          label="Sales channel"
          placeholder="e.g. 212719665153"
          button="Add channel"
          validate={(v) =>
            !!v.trim() &&
            !channels.some((c) => c.toLowerCase() === v.trim().toLowerCase())
          }
          onAdd={(v) => setChannels([...channels, v.trim()])}
          details="The order's sales channel (source name). Apps usually show up as a number; your Online Store and Point of Sale can't be listed."
        />
      </SettingsCard>

      <SettingsCard
        heading="Lock changes for specific orders"
        description="Orders with one of these tags or order attributes can't change their address or contact info or be cancelled, and quantities can't be lowered. Upsells still work. Use it for orders invoiced to a fixed recipient, e.g. EAN invoices."
      >
        <s-stack gap="small">
          <SettingsText type="strong">Order tags</SettingsText>
          {tags.length ? (
            <Chips
              items={tags}
              label={(t) => t}
              onRemove={(t) => setTags(tags.filter((x) => x !== t))}
            />
          ) : (
            <SettingsText color="subdued">No tags yet.</SettingsText>
          )}
          <AddOne
            label="Tag"
            placeholder="B2G"
            button="Add tag"
            validate={(v) =>
              !!v.trim() &&
              !tags.some((t) => t.toLowerCase() === v.trim().toLowerCase())
            }
            onAdd={(v) => setTags([...tags, v.trim()])}
            details="The whole tag must match (not case-sensitive). Tags added later, e.g. by Shopify Flow, count too."
          />
        </s-stack>
        <s-stack gap="small">
          <SettingsText type="strong">Order attributes</SettingsText>
          {attrs.length ? (
            <Chips
              items={attrs}
              label={(a) => `${a.name} = ${a.value}`}
              onRemove={(a) => setAttrs(attrs.filter((x) => x !== a))}
            />
          ) : (
            <SettingsText color="subdued">
              No order attributes yet.
            </SettingsText>
          )}
          <div className="pp-inline-form">
            <div style={{ width: 180 }}>
              <SettingsField
                label="Attribute name"
                placeholder="customertype"
                value={attrName}
                onInput={(e) => setAttrName(e.currentTarget.value)}
              />
            </div>
            <span style={{ paddingBottom: 8 }}>=</span>
            <div style={{ width: 150 }}>
              <SettingsField
                label="Value"
                placeholder="ean"
                value={attrValue}
                onInput={(e) => setAttrValue(e.currentTarget.value)}
              />
            </div>
            <SettingsButton
              onClick={addAttr}
              disabled={!attrName.trim() || !attrValue.trim()}
            >
              Add attribute
            </SettingsButton>
          </div>
          <SettingsText color="subdued">
            Order attributes (note attributes) set at checkout. Name and value
            must both match (not case-sensitive).
          </SettingsText>
        </s-stack>
      </SettingsCard>

      <SettingsCard
        heading="Post-edit Payment"
        description="Where the customer lands after an order edit that needs payment."
      >
        <SettingsChoices
          label="Post-edit payment"
          labelAccessibilityVisibility="exclusive"
          values={[payment]}
          onChange={(e) => {
            const v = (e.currentTarget as unknown as { values: string[] })
              .values[0];
            if (v && v !== payment) setPayment(v);
          }}
        >
          <SettingsChoice value="REDIRECT">
            Redirect to payment page (default)
            <SettingsText slot="details">
              After the customer adds or edits their order, they&apos;re taken
              straight to the payment page to settle the extra amount.
            </SettingsText>
          </SettingsChoice>
          <SettingsChoice value="INLINE">
            Keep customer on the order page
            <SettingsText slot="details">
              After an edit, the customer stays on their order. The updated
              order and the amount due are shown inline, so they can review and
              pay from there - no redirect.
            </SettingsText>
          </SettingsChoice>
        </SettingsChoices>
      </SettingsCard>

      <section className="gs-card gs-post-rows">
        <s-stack gap="small">
          <SettingsRow
            icon="lock"
            title="Fulfillment Holds"
            text="Hold orders from fulfillment during the upsell window."
            commandFor="hold-modal"
            right={
              hold ? <s-badge tone="success">On</s-badge> : <span>Off</span>
            }
          />
          <SettingsRow
            icon="product-remove"
            title="Product Exclusions"
            text="Products that never appear as upsell offers."
            commandFor="exclusions-modal"
            right={
              <span>
                {exclusions.length
                  ? `${exclusions.length} ${exclusions.length === 1 ? "product" : "products"}`
                  : "None"}
              </span>
            }
          />
          <SettingsRow
            icon="sort"
            title="Recommendation Matching"
            text="Show recommendations from the same group as the purchase first."
            commandFor="matching-modal"
            right={
              matching ? <s-badge tone="success">On</s-badge> : <span>Off</span>
            }
          />
        </s-stack>
      </section>

      <SettingsCard
        heading="Hidden Products"
        description="Automatically hide free items ($0) from the customer's order editing view. Useful for mystery bags (e.g. Profit Bundles) and free gift promotions."
      >
        <SettingsRow
          kind="static"
          icon="hide"
          title="Hide free items from order editing"
          text="Line items with a price of $0 are hidden from the customer's order editing view."
          right={
            <SettingsToggle
              label="Hide free items from order editing"
              labelAccessibilityVisibility="exclusive"
              checked={hideFree}
              onChange={() => setHideFree(!hideFree)}
            />
          }
        />
      </SettingsCard>

      <s-modal id="hold-modal" heading="Fulfillment Holds">
        <s-stack gap="base">
          <SettingsText>
            Keep new orders away from your warehouse until the upsell window
            ends, so items added after checkout ship in the same parcel.
          </SettingsText>
          <SettingsToggle
            label="Hold orders during the upsell window"
            checked={hold}
            onChange={() => setHold(!hold)}
          />
          <SettingsNotice tone="warning">
            Saved for now. Holding orders needs extra fulfillment permissions
            that the app doesn&apos;t request yet, so orders are not held.
          </SettingsNotice>
        </s-stack>
        <s-button
          slot="primary-action"
          commandFor="hold-modal"
          command="--hide"
        >
          Done
        </s-button>
      </s-modal>

      <s-modal id="exclusions-modal" heading="Product Exclusions">
        <s-stack gap="base">
          <SettingsText>
            These products are never offered as a post-purchase upsell or in the
            thank-you upsell grid.
          </SettingsText>
          {exclusions.length ? (
            <Chips
              items={exclusions}
              label={(p) => p.title || p.id}
              onRemove={(p) =>
                setExclusions(exclusions.filter((x) => x.id !== p.id))
              }
            />
          ) : (
            <SettingsText color="subdued">No products excluded.</SettingsText>
          )}
          <s-stack direction="inline">
            <SettingsButton icon="plus" onClick={pickExclusions}>
              Choose products
            </SettingsButton>
          </s-stack>
        </s-stack>
        <s-button
          slot="primary-action"
          commandFor="exclusions-modal"
          command="--hide"
        >
          Done
        </s-button>
      </s-modal>

      <s-modal id="matching-modal" heading="Recommendation Matching">
        <s-stack gap="base">
          <SettingsText>
            Show recommendations from the same product type or collection as the
            purchase first.
          </SettingsText>
          <SettingsToggle
            label="Match recommendations to the purchase"
            checked={matching}
            onChange={() => setMatching(!matching)}
          />
          <SettingsNotice tone="info">
            Saved for now. Recommendations don&apos;t use this setting yet.
          </SettingsNotice>
        </s-stack>
        <s-button
          slot="primary-action"
          commandFor="matching-modal"
          command="--hide"
        >
          Done
        </s-button>
      </s-modal>
    </div>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
