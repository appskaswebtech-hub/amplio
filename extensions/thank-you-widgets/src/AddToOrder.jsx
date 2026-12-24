/**
 * Order editing on the thank-you page.
 * A countdown shows how long the order can still be changed. Below it, the
 * App blocks that are turned on in Amplio, in the App blocks order: add
 * products (grid), contact details, shipping address, quantities, more
 * products (list), product options, forgotten discount code and
 * cancellation. The first section starts open, the others closed. Headings come from the block settings in the checkout
 * editor (with Danish versions), else the defaults below.
 */
import "@shopify/ui-extensions/preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { APP_URL } from "./config.js";
import { reportError } from "./debug.jsx";
import { ContentBlocks } from "./ContentBlocks.jsx";

/** Card width in the side-scrolling product row (two fit, the next one peeks in). */
const CARD_WIDTH = "220px";
const PENDING_RETRIES = 6;

async function api(path, init = {}) {
  const token = await shopify.sessionToken.get();
  const res = await fetch(`${APP_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed: ${res.status}`);
  return json;
}

export function isEditor() {
  try {
    return !!shopify.extension?.editor;
  } catch {
    return false;
  }
}

/* --------------------------------------------------------------- texts */

/** Section texts: [setting key, icon, English heading, Danish heading, English line, Danish line]. */
const SECTIONS = {
  "upsell-grid": [
    "upsell",
    "cart",
    "Add products to your order",
    "Tilføj produkter til din ordre",
    "Browse recommended products and add them to your order.",
    "Se anbefalede produkter og tilføj dem til din ordre.",
  ],
  contact: [
    "contact",
    "email",
    "Edit contact information",
    "Ret kontaktoplysninger",
    "Update your email and phone number for this order.",
    "Opdater din e-mail og dit telefonnummer for denne ordre.",
  ],
  address: [
    "shipping",
    "location",
    "Edit shipping address",
    "Ret leveringsadresse",
    "Change where your order will be delivered.",
    "Skift hvor din ordre skal leveres.",
  ],
  quantities: [
    "quantity",
    "list-bulleted",
    "Change product quantities",
    "Ret antal",
    "Adjust how many units you receive for each item.",
    "Juster hvor mange styk du får af hver vare.",
  ],
  "upsell-list": ["more", "bag", "More products", "Flere produkter", "Browse even more products...", "Se endnu flere produkter..."],
  options: [
    "options",
    "reorder",
    "Change product options",
    "Skift varianter",
    "Swap the size, color, or other options on items you ordered.",
    "Skift størrelse, farve eller andre valg på dine varer.",
  ],
  discount: [
    "discount",
    "discount",
    "Forgot a discount code?",
    "Glemt en rabatkode?",
    "Enter a code you missed at checkout and we'll apply it to this order.",
    "Indtast en kode du glemte ved betalingen, så giver vi rabatten på denne ordre.",
  ],
  cancel: [
    "cancellation",
    "x-circle",
    "Cancel order",
    "Annuller ordre",
    "Cancel your order and get a full refund.",
    "Annuller din ordre og få pengene retur.",
  ],
  "contact-us": [
    "contactus",
    "question-circle",
    "Contact us",
    "Kontakt os",
    "Questions about your order? Send us a message.",
    "Spørgsmål til din ordre? Send os en besked.",
  ],
};

/** Texts of the contact form, rating and address check: [English, Danish]. */
const TEXT = {
  message: ["Message", "Besked"],
  yourEmail: ["Your email", "Din e-mail"],
  sendMessage: ["Send message", "Send besked"],
  messageSent: ["Thanks! Your message was sent. We'll reply by email.", "Tak! Din besked er sendt. Vi svarer på e-mail."],
  rateQuestion: ["How easy was it to change your order?", "Hvor nemt var det at ændre din ordre?"],
  rateMore: ["Tell us more (optional)", "Fortæl os mere (valgfrit)"],
  send: ["Send", "Send"],
  rateThanks: ["Thanks for your feedback!", "Tak for din feedback!"],
  didYouMean: ["Did you mean this address?", "Mente du denne adresse?"],
  useAddress: ["Use this address", "Brug denne adresse"],
  keepMine: ["Keep mine", "Behold min"],
  notConfirmed: ["We couldn't confirm your shipping address", "Vi kunne ikke bekræfte din leveringsadresse"],
  checkBelow: [
    "Please check it under “Edit shipping address” below, so your order arrives without delay.",
    "Tjek den under “Ret leveringsadresse” nedenfor, så din ordre kommer frem uden forsinkelse.",
  ],
  itsCorrect: ["It's correct", "Den er korrekt"],
  stars: ["stars", "stjerner"],
};
const t = (key) => TEXT[key][danish() ? 1 : 0];

export function danish() {
  try {
    return String(shopify.localization?.language?.value?.isoCode ?? "")
      .toLowerCase()
      .startsWith("da");
  } catch {
    return false;
  }
}

/** The buyer's country, for prices in their market currency. */
function buyerCountry() {
  try {
    return String(shopify.localization?.country?.value?.isoCode ?? "");
  } catch {
    return "";
  }
}

function setting(key) {
  try {
    const v = shopify.settings?.value?.[key];
    return typeof v === "string" && v.trim() ? v.trim() : "";
  } catch {
    return "";
  }
}

function sectionText(key) {
  const [settingKey, icon, en, da, lineEn, lineDa] = SECTIONS[key];
  const isDa = danish();
  const heading = (isDa && setting(`heading_${settingKey}_da`)) || setting(`heading_${settingKey}`) || (isDa ? da : en);
  return { icon, heading, line: isDa ? lineDa : lineEn };
}

/* ---------------------------------------------------------------- root */

/**
 * Loads the editable order (or sample data in the checkout editor) and ticks the
 * edit-window countdown. `data` is null when there is nothing to show.
 */
export function useOrderEdit() {
  const editor = isEditor();
  const confirmation = shopify.orderConfirmation?.value;
  const orderId = confirmation?.order?.id ?? "";
  const number = confirmation?.number ?? "";

  const [data, setData] = useState(undefined); // undefined = loading, null = nothing to show
  const [now, setNow] = useState(() => Date.now());
  const [added, setAdded] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  // App blocks → Rating After Edits: a change was saved, and this order may be rated. Kept
  // when the order closes (e.g. right after cancelling), so the question can still be answered.
  const [edited, setEdited] = useState(false);
  const [askRating, setAskRating] = useState(false);
  useEffect(() => {
    if (data && typeof data.askRating === "boolean") setAskRating(data.askRating);
  }, [data]);
  const rating =
    edited && askRating
      ? {
          post: (body) =>
            editor
              ? Promise.resolve({ ok: true })
              : api("/api/thank-you-edit", {
                  method: "POST",
                  body: JSON.stringify({ orderId, number, type: "rating", ...body }),
                }),
        }
      : null;

  useEffect(() => {
    if (editor) {
      // Show the merchant's real setup; sample data only if the app can't be reached.
      let off = false;
      const sample = sampleData();
      setData(sample);
      api("/api/thank-you-edit?preview=1")
        .then((d) => {
          if (!off) setData({ ...sample, ...d, order: sample.order, options: sample.options, real: true });
        })
        .catch((e) => reportError("preview-add-to-order", e));
      return () => {
        off = true;
      };
    }
    if (!orderId || !number) {
      setData(null);
      return undefined;
    }
    let cancelled = false;
    let timer;
    let tries = 0;
    const load = () =>
      api(`/api/thank-you-edit?orderId=${encodeURIComponent(orderId)}&number=${encodeURIComponent(number)}`)
        .then((d) => {
          if (cancelled) return;
          // The order is created a few seconds after this page opens.
          if (d.status === "pending" && tries++ < PENDING_RETRIES) {
            timer = setTimeout(load, 3000);
            return;
          }
          setData(d.status === "open" ? d : null);
        })
        .catch((e) => {
          reportError("load-add-to-order", e);
          if (!cancelled) setData(null);
        });
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [editor, orderId, number, reloadKey]);

  useEffect(() => {
    if (!data) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [data]);

  const left = data ? new Date(data.deadline).getTime() - now : 0;
  if (!data || left <= 0) return { editor, data: null, left: 0, ctx: null, added, setAdded, rating };

  // What every section needs to talk to the server.
  const ctx = {
    editor,
    data,
    payment: data.payment,
    onAdded: (a) => {
      setAdded(a);
      setEdited(true);
    },
    /** A change was saved (asks for a rating, when that's on). */
    edited: () => setEdited(true),
    reload: () => setReloadKey((k) => k + 1),
    post: (body) =>
      editor
        ? Promise.resolve({ ok: true, amountDue: 0 })
        : api("/api/thank-you-edit", { method: "POST", body: JSON.stringify({ orderId, number, ...body }) }),
  };
  return { editor, data, left, ctx, added, setAdded, rating };
}

export function AddToOrder() {
  const { editor, data, left, ctx, added, setAdded, rating } = useOrderEdit();
  // The order can't be changed any more (e.g. just cancelled): only the rating question stays.
  if (!data)
    return rating ? (
      <s-section>
        <RatingPrompt rating={rating} />
      </s-section>
    ) : null;
  const sections = data.sections ?? ["upsell-grid"];
  if (!sections.length) return null;

  return (
    <s-section>
      <s-stack gap="base">
        <s-text>
          <s-text type="strong">{countdown(left)}</s-text> {danish() ? "tid tilbage til at rette din ordre." : "left to edit your order."}
        </s-text>
        {added ? <Added added={added} payment={data.payment} onClose={() => setAdded(null)} /> : null}
        {rating ? <RatingPrompt rating={rating} /> : null}
        {data.addressCheck ? <AddressBanner check={data.addressCheck} ctx={ctx} /> : null}

        <s-box border="base" borderRadius="base">
          <s-stack gap="none">
            {sections.map((key, i) => (
              <Collapsible key={key} sectionKey={key} first={i === 0}>
                <SectionBody sectionKey={key} ctx={ctx} />
              </Collapsible>
            ))}
          </s-stack>
        </s-box>

        {editor ? (
          <s-text color="subdued">
            {data.real
              ? "Preview (only you see this note): your products, with a sample order. Turn sections on, off or re-order them in Amplio → App blocks."
              : "Preview with sample data (only you see this note): the app server couldn't be reached."}
          </s-text>
        ) : null}
      </s-stack>
    </s-section>
  );
}

function SectionBody({ sectionKey, ctx }) {
  switch (sectionKey) {
    case "upsell-grid":
      return <GridSection ctx={ctx} />;
    case "contact":
      return <ContactSection ctx={ctx} />;
    case "address":
      return <AddressSection ctx={ctx} />;
    case "quantities":
      return <QuantitySection ctx={ctx} />;
    case "upsell-list":
      return <ListSection ctx={ctx} />;
    case "options":
      return <OptionsSection ctx={ctx} />;
    case "discount":
      return <DiscountSection ctx={ctx} />;
    case "cancel":
      return <CancelSection ctx={ctx} />;
    case "contact-us":
      return <ContactUsSection ctx={ctx} />;
    default:
      return null;
  }
}

function Collapsible({ sectionKey, first, children }) {
  const [open, setOpen] = useState(first);
  const { icon, heading, line } = sectionText(sectionKey);
  return (
    <s-stack gap="none">
      {first ? null : <s-divider />}
      <s-clickable padding="base" accessibilityLabel={`${heading}, ${open ? "hide" : "show"}`} onClick={() => setOpen(!open)}>
        <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
          <s-icon type={icon} />
          <s-stack gap="none">
            <s-text type="strong">{heading}</s-text>
            <s-text color="subdued">{line}</s-text>
          </s-stack>
          <s-icon type={open ? "chevron-up" : "chevron-down"} />
        </s-grid>
      </s-clickable>
      {open ? (
        <s-box paddingInline="base" paddingBlockEnd="base">
          {children}
        </s-box>
      ) : null}
    </s-stack>
  );
}

/* ---------------------------------------------------- add products */

function GridSection({ ctx }) {
  const { data, editor } = ctx;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults(null);
      setSearching(false);
      return undefined;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      if (editor) {
        const lower = term.toLowerCase();
        setResults((data.products ?? []).filter((p) => p.title.toLowerCase().includes(lower)));
        setSearching(false);
        return;
      }
      api(`/api/thank-you-edit?q=${encodeURIComponent(term)}&country=${encodeURIComponent(buyerCountry())}`)
        .then((d) => setResults(d.products ?? []))
        .catch((e) => {
          reportError("search-add-to-order", e);
          setResults([]);
        })
        .finally(() => setSearching(false));
    }, 350);
    return () => clearTimeout(timer);
  }, [query, editor, data]);

  const bought = useBought(data);
  const offer = data.offer ?? null;
  const offerProducts = (offer?.products ?? []).map((p) => ({
    ...p,
    offerId: offer.id,
    buttonText: offer.buttonText,
    display: offer.display,
    // The strategy's Quantity settings: { start, min, max }.
    qtyRange: offer.quantity,
  }));
  const list = (results ?? [...offerProducts, ...(data.products ?? [])]).filter((p) => !bought.has(p.id));
  const benefit = setting("upsell_benefit");

  return (
    <s-stack gap="base">
      {benefit ? <s-text>{benefit}</s-text> : null}
      {offer && !results && (offer.headline || offer.description) ? (
        <s-stack gap="none">
          {offer.headline ? <s-text type="strong">{offer.headline}</s-text> : null}
          {offer.description ? <s-text color="subdued">{offer.description}</s-text> : null}
        </s-stack>
      ) : null}
      {offer && !results ? <OfferContent offer={offer} ctx={ctx} /> : null}
      <s-text-field
        label={danish() ? "Søg efter produkter" : "Search for products"}
        icon="search"
        value={query}
        onInput={(e) => setQuery(/** @type {any} */ (e.currentTarget).value)}
      />
      {searching ? (
        <s-skeleton-paragraph />
      ) : list.length === 0 ? (
        <s-text color="subdued">{results ? "No products match your search." : "No products to add right now."}</s-text>
      ) : (
        // One row that scrolls sideways (like the reference), instead of pages.
        // Shopify's overflow order is "block inline": no vertical scroll, sideways scroll.
        <s-scroll-box overflow="hidden auto" accessibilityLabel={danish() ? "Anbefalede produkter" : "Recommended products"}>
          <s-grid gridTemplateColumns={list.map(() => CARD_WIDTH).join(" ")} gap="base" paddingBlockEnd="small">
            {list.map((p) => (
              <ProductCard key={p.key ?? p.id} product={p} ctx={ctx} />
            ))}
          </s-grid>
        </s-scroll-box>
      )}
    </s-stack>
  );
}

/** Products already in the order aren't offered again. */
export function useBought(data) {
  return useMemo(() => {
    const ids = new Set((data.order?.lineItems ?? []).map((l) => l.productId).filter(Boolean));
    try {
      for (const l of shopify.lines?.value ?? []) if (l?.merchandise?.product?.id) ids.add(l.merchandise.product.id);
    } catch {
      /* no lines */
    }
    return ids;
  }, [data]);
}

/** Shared add-to-order logic for grid cards and list rows. */
export function useAdd(p, ctx) {
  const [variantId, setVariantId] = useState(p.variants[0].id);
  // Strategy products follow its Quantity settings; other products 1-10.
  const range = p.qtyRange ?? { start: 1, min: 1, max: 10 };
  const [qty, setQty] = useState(range.start);
  // Mix and Match (strategy offers): the variants the customer ticked.
  const [picked, setPicked] = useState(/** @type {string[]} */ ([]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const variant = p.variants.find((v) => v.id === variantId) ?? p.variants[0];
  const pct = Number(p.discountPercent) || 0;
  const final = Math.round(variant.price * (1 - pct / 100) * 100) / 100;
  const mix = !!p.mixMatch && !!p.offerId && p.variants.length > 1;

  async function add() {
    setError("");
    setBusy(true);
    try {
      const chosen = p.variants.filter((v) => picked.includes(v.id));
      const res = mix
        ? await ctx.post({ type: "add", offerId: p.offerId, items: chosen.map((v) => ({ variantId: v.id, quantity: 1 })) })
        : await ctx.post({ type: "add", variantId: variant.id, quantity: qty, offerId: p.offerId });
      const editorDue = mix
        ? chosen.reduce((sum, v) => sum + Math.round(v.price * (1 - pct / 100) * 100) / 100, 0)
        : final * qty;
      setQty(range.start);
      setPicked([]);
      ctx.onAdded({
        ...res,
        title: res.title ?? p.title,
        amountDue: ctx.editor ? editorDue : res.amountDue,
        currency: res.currency ?? p.currency,
      });
    } catch (e) {
      reportError("add-to-order", e);
      setError(String(e?.message || "Couldn't add the product. Please try again."));
    } finally {
      setBusy(false);
    }
  }
  return { variant, variantId, setVariantId, qty, setQty, range, picked, setPicked, mix, busy, error, add, pct, final };
}

export function Price({ p, a }) {
  // Struck-through price: the price before the strategy discount, or (with
  // "How products show → Compare-at price") the product's compare-at price.
  const compareAt = p.display?.compareAt && a.variant.compareAtPrice > a.variant.price ? a.variant.compareAtPrice : 0;
  const was = Math.max(a.pct > 0 ? a.variant.price : 0, compareAt);
  return was > a.final ? (
    <s-stack direction="inline" gap="small-200">
      <s-text type="redundant" color="subdued">
        {money(was, p.currency)}
      </s-text>
      <s-text type="strong" tone={a.pct > 0 ? "critical" : undefined}>
        {money(a.final, p.currency)}
      </s-text>
    </s-stack>
  ) : (
    <s-text>{money(a.variant.price, p.currency)}</s-text>
  );
}

/**
 * Content blocks from the strategy ("Products and content"), above its
 * products. Checkbox / Text box / Surveys answers are saved on the order by
 * the app (its Additional details); the Rewards bar's progress comes with them.
 */
function OfferContent({ offer, ctx }) {
  return (
    <ContentBlocks
      blocks={offer.content}
      ctx={{
        editor: ctx.editor,
        saveAnswer: async (key, value) => {
          const r = await ctx.post({ type: "answer", key, value });
          if (r && r.ok === false) throw new Error(r.error || "We couldn't save this. Please try again.");
        },
      }}
    />
  );
}

/** Mix and Match: tick several variants, added together in one order edit. */
function MixPicker({ p, a }) {
  return (
    <s-stack gap="small-300">
      <s-text color="subdued">{danish() ? "Vælg et par stykker" : "Pick a few"}</s-text>
      {p.variants.map((v) => (
        <s-checkbox
          key={v.id}
          label={v.title || p.title}
          checked={a.picked.includes(v.id)}
          onChange={(e) => {
            const on = /** @type {any} */ (e.currentTarget).checked;
            a.setPicked((cur) => (on ? [...new Set([...cur, v.id])] : cur.filter((x) => x !== v.id)));
          }}
        />
      ))}
    </s-stack>
  );
}

function QuantityField({ a }) {
  return (
    <s-number-field
      label={danish() ? "Antal" : "Quantity"}
      controls="stepper"
      min={a.range.min}
      max={a.range.max}
      step={1}
      value={String(a.qty)}
      onChange={(e) => {
        const n = Math.round(Number(/** @type {any} */ (e.currentTarget).value));
        a.setQty(Number.isFinite(n) ? Math.min(a.range.max, Math.max(a.range.min, n)) : a.range.start);
      }}
    />
  );
}

function VariantSelect({ p, a }) {
  if (p.variants.length < 2) return null;
  // `key` is unique per card when a product is split into one offer per option value.
  const pop = `variants-${p.offerId ? "o" : "p"}-${String(p.key ?? p.id).replace(/[^A-Za-z0-9]/g, "")}`;
  return (
    <s-stack direction="inline">
      <s-link commandFor={pop} accessibilityLabel={`${danish() ? "Vælg variant" : "Choose option"}: ${a.variant.title}`}>
        <s-stack direction="inline" gap="small-300" alignItems="center">
          <s-text>{a.variant.title}</s-text>
          <s-icon type="chevron-down" size="small" />
        </s-stack>
      </s-link>
      <s-popover id={pop}>
        <s-stack gap="none" padding="small-200">
          {p.variants.map((v) => (
            <s-clickable
              key={v.id}
              padding="small-200 small"
              command="--hide"
              commandFor={pop}
              onClick={() => a.setVariantId(v.id)}
            >
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-text type={v.id === a.variantId ? "strong" : undefined}>{v.title}</s-text>
                {v.id === a.variantId ? <s-icon type="check" size="small" /> : null}
              </s-stack>
            </s-clickable>
          ))}
        </s-stack>
      </s-popover>
    </s-stack>
  );
}

function ProductCard({ product: p, ctx }) {
  const a = useAdd(p, ctx);
  return (
    // Equal-height cards: details fill the top, the button sits at the bottom.
    <s-grid gridTemplateRows="1fr auto" gap="base" blockSize="100%" border="base" borderRadius="base" padding="base">
      <s-stack gap="base">
        {a.pct > 0 ? (
          <s-stack direction="inline">
            <s-badge tone="critical">-{Math.round(a.pct)}%</s-badge>
          </s-stack>
        ) : null}
        <s-box padding="base">
          {p.image ? (
            <s-image src={p.image} alt={p.title} aspectRatio="1" objectFit="contain" />
          ) : (
            <s-product-thumbnail alt={p.title} size="base" />
          )}
        </s-box>
        <s-stack gap="small-200">
          <s-text type="strong">{p.title}</s-text>
          {p.display?.description && p.description ? <s-text color="subdued">{p.description}</s-text> : null}
          <Price p={p} a={a} />
        </s-stack>
        {a.mix ? (
          <MixPicker p={p} a={a} />
        ) : (
          <>
            <VariantSelect p={p} a={a} />
            {a.range.max > a.range.min ? <QuantityField a={a} /> : null}
          </>
        )}
        {a.error ? <s-text tone="critical">{a.error}</s-text> : null}
      </s-stack>
      <s-button variant="primary" inlineSize="fill" loading={a.busy} disabled={a.mix && !a.picked.length} onClick={a.add}>
        {p.buttonText || (danish() ? "Tilføj til min ordre" : "Add to my order")}
      </s-button>
    </s-grid>
  );
}

/* ------------------------------------------------------- more products */

function ListSection({ ctx }) {
  const { data } = ctx;
  const [query, setQuery] = useState("");
  const bought = useBought(data);
  // Without the grid, the strategy's offer leads the list.
  const offer = !(data.sections ?? []).includes("upsell-grid") && data.offer ? data.offer : null;
  const offerProducts = (offer?.products ?? []).map((p) => ({
    ...p,
    offerId: offer.id,
    buttonText: offer.buttonText,
    display: offer.display,
    // The strategy's Quantity settings: { start, min, max }.
    qtyRange: offer.quantity,
  }));
  const term = query.trim().toLowerCase();
  const list = [...offerProducts, ...(data.listProducts ?? [])]
    .filter((p) => !bought.has(p.id))
    .filter((p) => !term || p.title.toLowerCase().includes(term));

  return (
    <s-stack gap="base">
      {offer && !term ? <OfferContent offer={offer} ctx={ctx} /> : null}
      <s-text-field
        label={danish() ? "Søg" : "Search"}
        icon="search"
        value={query}
        onInput={(e) => setQuery(/** @type {any} */ (e.currentTarget).value)}
      />
      {list.length === 0 ? (
        <s-text color="subdued">{term ? "No products match your search." : "No products to add right now."}</s-text>
      ) : (
        list.map((p, i) => (
          <s-stack key={p.key ?? p.id} gap="base">
            {i > 0 ? <s-divider /> : null}
            <ListRow product={p} ctx={ctx} />
          </s-stack>
        ))
      )}
    </s-stack>
  );
}

function ListRow({ product: p, ctx }) {
  const a = useAdd(p, ctx);
  return (
    <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
      <s-product-thumbnail src={p.image ?? undefined} alt={p.title} size="small" />
      <s-stack gap="small-300">
        <s-text>{p.title}</s-text>
        {p.display?.description && p.description ? <s-text color="subdued">{p.description}</s-text> : null}
        <Price p={p} a={a} />
        {a.mix ? (
          <MixPicker p={p} a={a} />
        ) : (
          <>
            <VariantSelect p={p} a={a} />
            {(p.qtyRange ? a.range.max > a.range.min : p.display?.quantity) ? <QuantityField a={a} /> : null}
          </>
        )}
        {a.error ? <s-text tone="critical">{a.error}</s-text> : null}
      </s-stack>
      <s-button variant="secondary" loading={a.busy} disabled={a.mix && !a.picked.length} onClick={a.add}>
        {p.buttonText || (danish() ? "Tilføj til min ordre" : "Add to my order")}
      </s-button>
    </s-grid>
  );
}

/* ------------------------------------------------------------ contact */

function useSave(ctx) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  async function save(body, message, after) {
    setBusy(true);
    setError("");
    setDone("");
    try {
      const res = await ctx.post(body);
      setDone(message);
      if (after) after(res);
      ctx.edited();
      if (!ctx.editor) ctx.reload();
    } catch (e) {
      reportError(`save-${body.type}`, e);
      setError(String(e?.message || "Something went wrong. Please try again."));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, done, save };
}

function Feedback({ s }) {
  return (
    <>
      {s.error ? <s-banner tone="critical" heading={s.error} /> : null}
      {s.done ? <s-banner tone="success" heading={s.done} /> : null}
    </>
  );
}

function ContactSection({ ctx }) {
  const order = ctx.data.order ?? {};
  const [email, setEmail] = useState(order.email ?? "");
  const [phone, setPhone] = useState(order.phone ?? "");
  const s = useSave(ctx);
  return (
    <s-stack gap="base">
      <s-email-field label="Email" value={email} onInput={(e) => setEmail(/** @type {any} */ (e.currentTarget).value)} />
      <s-phone-field label="Phone" value={phone} onInput={(e) => setPhone(/** @type {any} */ (e.currentTarget).value)} />
      <Feedback s={s} />
      <s-stack direction="inline" justifyContent="end">
        <s-button
          variant="primary"
          loading={s.busy}
          onClick={() => s.save({ type: "contact", email, phone }, "Contact information updated")}
        >
          {danish() ? "Gem kontaktoplysninger" : "Save contact information"}
        </s-button>
      </s-stack>
    </s-stack>
  );
}

/* ------------------------------------------------------------ address */

function AddressSection({ ctx }) {
  const a = ctx.data.order?.shippingAddress ?? {};
  const [address, setAddress] = useState({
    firstName: a.firstName ?? "",
    lastName: a.lastName ?? "",
    phone: a.phone ?? "",
    address1: a.address1 ?? "",
    address2: a.address2 ?? "",
    city: a.city ?? "",
    zip: a.zip ?? "",
  });
  const s = useSave(ctx);
  const field = (key) => ({
    value: address[key],
    onInput: (e) => setAddress((prev) => ({ ...prev, [key]: /** @type {any} */ (e.currentTarget).value })),
  });
  return (
    <s-stack gap="base">
      <s-grid gridTemplateColumns="1fr 1fr" gap="base">
        <s-text-field label="First name" {...field("firstName")} />
        <s-text-field label="Last name" {...field("lastName")} />
      </s-grid>
      <s-phone-field label="Phone" {...field("phone")} />
      <s-text-field label="Address" required {...field("address1")} />
      <s-text-field label="Apartment, suite, etc. (optional)" {...field("address2")} />
      <s-grid gridTemplateColumns="1fr 1fr" gap="base">
        <s-text-field label="City" required {...field("city")} />
        <s-text-field label="ZIP Code" required {...field("zip")} />
      </s-grid>
      <Feedback s={s} />
      <s-stack direction="inline" justifyContent="end">
        <s-button variant="primary" loading={s.busy} onClick={() => s.save({ type: "address", address }, "Shipping address updated")}>
          {danish() ? "Gem adresse" : "Save address"}
        </s-button>
      </s-stack>
    </s-stack>
  );
}

/* --------------------------------------------------------- quantities */

function QuantitySection({ ctx }) {
  const lines = (ctx.data.order?.lineItems ?? []).filter((l) => !l.free);
  const [qty, setQty] = useState(() => Object.fromEntries(lines.map((l) => [l.id, l.quantity])));
  const s = useSave(ctx);
  if (!lines.length) return <s-text>{danish() ? "Ingen produkter fundet i denne ordre." : "No products found in this order."}</s-text>;
  const changes = lines.filter((l) => qty[l.id] !== l.quantity).map((l) => ({ lineItemId: l.id, quantity: qty[l.id] }));
  const currency = ctx.data.order?.currency;
  return (
    <s-stack gap="base">
      {lines.map((l, i) => (
        <s-stack key={l.id} gap="base">
          {i > 0 ? <s-divider /> : null}
          <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
            <s-product-thumbnail src={l.image ?? undefined} alt={l.title} size="small" />
            <s-stack gap="none">
              <s-text>{l.title}</s-text>
              {l.variantTitle ? <s-text color="subdued">{l.variantTitle}</s-text> : null}
              <s-text color="subdued">{money(l.price, currency)}</s-text>
              {qty[l.id] === 0 ? <s-text tone="critical">Will be removed</s-text> : null}
            </s-stack>
            <Stepper
              label={l.title}
              value={qty[l.id]}
              min={0}
              max={l.quantity + 10}
              onChange={(n) => setQty((p) => ({ ...p, [l.id]: n }))}
            />
          </s-grid>
        </s-stack>
      ))}
      <Feedback s={s} />
      <s-stack direction="inline" justifyContent="end">
        <s-button
          variant="primary"
          disabled={!changes.length}
          loading={s.busy}
          onClick={() =>
            s.save({ type: "quantity", changes }, "Your order was updated", (res) => {
              if (res?.amountDue > 0) ctx.onAdded({ ...res, title: "Your new quantities" });
            })
          }
        >
          {danish() ? "Opdater antal" : "Update quantities"}
        </s-button>
      </s-stack>
    </s-stack>
  );
}

/* ------------------------------------------------------------ options */

function OptionsSection({ ctx }) {
  const options = ctx.data.options ?? {};
  const lines = (ctx.data.order?.lineItems ?? []).filter((l) => !l.free && options[l.productId]);
  if (!lines.length) return <s-text>{danish() ? "Ingen produkter fundet i denne ordre." : "No products found in this order."}</s-text>;
  return (
    <s-stack gap="base">
      {lines.map((l, i) => (
        <s-stack key={l.id} gap="base">
          {i > 0 ? <s-divider /> : null}
          <OptionRow line={l} variants={options[l.productId]} ctx={ctx} />
        </s-stack>
      ))}
    </s-stack>
  );
}

function OptionRow({ line, variants, ctx }) {
  const [choice, setChoice] = useState(line.variantId ?? variants[0].id);
  const s = useSave(ctx);
  const picked = variants.find((v) => v.id === choice);
  return (
    <s-stack gap="small">
      <s-grid gridTemplateColumns="auto 1fr" gap="base" alignItems="center">
        <s-product-thumbnail src={line.image ?? undefined} alt={line.title} size="small" />
        <s-stack gap="none">
          <s-text>{line.title}</s-text>
          <s-text color="subdued">
            {line.variantTitle ?? ""} × {line.quantity}
          </s-text>
        </s-stack>
      </s-grid>
      <s-select
        label={danish() ? "Ny variant" : "New option"}
        value={choice}
        onChange={(e) => setChoice(/** @type {any} */ (e.currentTarget).value)}
      >
        {variants.map((v) => (
          <s-option key={v.id} value={v.id} disabled={!v.available && v.id !== line.variantId}>
            {v.title}
            {v.available ? "" : " (sold out)"}
          </s-option>
        ))}
      </s-select>
      <Feedback s={s} />
      <s-stack direction="inline" justifyContent="end">
        <s-button
          variant="primary"
          disabled={choice === line.variantId || !picked?.available}
          loading={s.busy}
          onClick={() =>
            s.save({ type: "options", lineItemId: line.id, variantId: choice }, "Option changed", (res) => {
              if (res?.amountDue > 0) ctx.onAdded(res);
            })
          }
        >
          {danish() ? "Skift variant" : "Swap option"}
        </s-button>
      </s-stack>
    </s-stack>
  );
}

/* ------------------------------------------------------------- cancel */

const REASONS = ["Ordered by mistake", "Found a better price", "Delivery takes too long", "Want to change items", "Other"];

function CancelSection({ ctx }) {
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const s = useSave(ctx);
  // "Keep my order" counts as a kept order (Analytics: Cancellation outcomes by reason).
  function keep() {
    ctx.post({ type: "cancel_kept", reason }).catch(() => {});
    setConfirming(false);
  }
  if (s.done) return <s-banner tone="success" heading="Your order was cancelled. The refund goes to your original payment method." />;
  return (
    <s-stack gap="base">
      <s-text>The full amount is refunded to your original payment method. This can&apos;t be undone.</s-text>
      <s-select label="Reason (optional)" value={reason} onChange={(e) => setReason(/** @type {any} */ (e.currentTarget).value)}>
        <s-option value="">Choose a reason</s-option>
        {REASONS.map((r) => (
          <s-option key={r} value={r}>
            {r}
          </s-option>
        ))}
      </s-select>
      <Feedback s={s} />
      {confirming ? (
        <s-grid gridTemplateColumns="1fr 1fr" gap="small">
          <s-button disabled={s.busy} onClick={keep}>
            Keep my order
          </s-button>
          <s-button variant="primary" tone="critical" loading={s.busy} onClick={() => s.save({ type: "cancel", reason }, "Cancelled")}>
            Yes, cancel order
          </s-button>
        </s-grid>
      ) : (
        <s-stack direction="inline" justifyContent="end">
          <s-button tone="critical" onClick={() => setConfirming(true)}>
            {danish() ? "Annuller ordre" : "Cancel order"}
          </s-button>
        </s-stack>
      )}
    </s-stack>
  );
}

/* --------------------------------------------------------- contact us */

/** App blocks → Contact Form: a message to the store, answered by email. */
function ContactUsSection({ ctx }) {
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState(ctx.data.order?.email || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  if (sent) return <s-banner tone="success" heading={t("messageSent")} />;

  async function send() {
    setBusy(true);
    setError("");
    try {
      await ctx.post({ type: "support", message, email, context: "EDIT" });
      setSent(true);
    } catch (e) {
      reportError("save-support", e);
      setError(String(e?.message || "Something went wrong. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <s-stack gap="base">
      <s-text-area
        label={t("message")}
        rows={4}
        maxLength={2000}
        value={message}
        onInput={(e) => setMessage(/** @type {any} */ (e.currentTarget).value)}
      />
      <s-email-field label={t("yourEmail")} value={email} onInput={(e) => setEmail(/** @type {any} */ (e.currentTarget).value)} />
      {error ? <s-banner tone="critical" heading={error} /> : null}
      <s-stack direction="inline" justifyContent="end">
        <s-button variant="primary" loading={busy} disabled={message.trim().length < 2 || !email.trim()} onClick={send}>
          {t("sendMessage")}
        </s-button>
      </s-stack>
    </s-stack>
  );
}

/* ------------------------------------------------------------- rating */

/** App blocks → Rating After Edits: 1–5 stars and an optional comment, once per order. */
function RatingPrompt({ rating }) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  if (sent) return <s-banner tone="success" heading={t("rateThanks")} />;

  async function send() {
    setBusy(true);
    setError("");
    try {
      await rating.post({ stars, comment });
      setSent(true);
    } catch (e) {
      reportError("save-rating", e);
      setError(String(e?.message || "Something went wrong. Please try again."));
      setBusy(false);
    }
  }

  return (
    <s-box border="base" borderRadius="base" padding="base">
      <s-stack gap="base">
        <s-text type="strong">{t("rateQuestion")}</s-text>
        <s-stack direction="inline" gap="small-200">
          {[1, 2, 3, 4, 5].map((n) => (
            <s-clickable key={n} accessibilityLabel={`${n} ${t("stars")}`} onClick={() => setStars(n)}>
              <s-icon type={n <= stars ? "star-filled" : "star"} size="large" tone={n <= stars ? "warning" : "neutral"} />
            </s-clickable>
          ))}
        </s-stack>
        {stars ? (
          <s-stack gap="base">
            <s-text-area
              label={t("rateMore")}
              rows={2}
              maxLength={1000}
              value={comment}
              onInput={(e) => setComment(/** @type {any} */ (e.currentTarget).value)}
            />
            {error ? <s-banner tone="critical" heading={error} /> : null}
            <s-stack direction="inline" justifyContent="end">
              <s-button variant="primary" loading={busy} onClick={send}>
                {t("send")}
              </s-button>
            </s-stack>
          </s-stack>
        ) : null}
      </s-stack>
    </s-box>
  );
}

/* ------------------------------------------------- address validation */

/**
 * Settings → Address Validation: Google couldn't fully confirm the shipping address.
 * SUGGEST offers its corrected version; FIX asks the customer to check it in the
 * "Edit shipping address" section.
 */
function AddressBanner({ check, ctx }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function choose(choice) {
    setBusy(choice);
    setError("");
    try {
      await ctx.post({ type: "address_check", choice });
      if (choice === "use_suggestion") ctx.edited();
      if (!ctx.editor) ctx.reload();
    } catch (e) {
      reportError("save-address-check", e);
      setError(String(e?.message || "Something went wrong. Please try again."));
    } finally {
      setBusy("");
    }
  }

  const suggest = check.kind === "SUGGEST";
  return (
    <s-banner tone="warning" heading={suggest ? t("didYouMean") : t("notConfirmed")}>
      <s-stack gap="base">
        {suggest ? (
          <s-stack gap="none">
            {check.lines.map((line) => (
              <s-text key={line}>{line}</s-text>
            ))}
          </s-stack>
        ) : (
          <s-text>{t("checkBelow")}</s-text>
        )}
        {error ? <s-text tone="critical">{error}</s-text> : null}
        <s-stack direction="inline" gap="small">
          {suggest ? (
            <s-button variant="primary" loading={busy === "use_suggestion"} disabled={!!busy} onClick={() => choose("use_suggestion")}>
              {t("useAddress")}
            </s-button>
          ) : null}
          <s-button loading={busy === "confirm"} disabled={!!busy} onClick={() => choose("confirm")}>
            {suggest ? t("keepMine") : t("itsCorrect")}
          </s-button>
        </s-stack>
      </s-stack>
    </s-banner>
  );
}

/* ----------------------------------------------------------- discount */

function DiscountSection({ ctx }) {
  const [code, setCode] = useState("");
  const [result, setResult] = useState(null);
  const s = useSave(ctx);
  const da = danish();
  if (result) {
    const amount = money(result.amount, result.currency);
    const heading = ctx.editor
      ? "Preview: the code is checked against your discounts when a customer applies it."
      : result.method === "STORE_CREDIT"
        ? `${amount} was added to your account as store credit.`
        : result.method === "ORIGINAL_PAYMENT"
          ? `${amount} is being refunded to your original payment method.`
          : `Your code was approved. The store will refund ${amount} to you shortly.`;
    return <s-banner tone="success" heading={heading} />;
  }
  return (
    <s-stack gap="base">
      <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="end">
        <s-text-field
          label={da ? "Rabatkode" : "Discount code"}
          value={code}
          onInput={(e) => setCode(/** @type {any} */ (e.currentTarget).value)}
        />
        <s-button
          variant="primary"
          loading={s.busy}
          disabled={!code.trim()}
          onClick={() => s.save({ type: "discount", code: code.trim() }, "", (res) => setResult(res))}
        >
          {da ? "Anvend" : "Apply"}
        </s-button>
      </s-grid>
      {s.error ? <s-banner tone="critical" heading={s.error} /> : null}
    </s-stack>
  );
}

/* ------------------------------------------------------------- shared */

function Stepper({ label, value, min, max, onChange }) {
  return (
    <s-box border="base" borderRadius="base" padding="small-200">
      <s-grid gridTemplateColumns="1fr auto auto" gap="small-200" alignItems="center">
        <s-stack gap="none">
          <s-text color="subdued">{danish() ? "Antal" : "Quantity"}</s-text>
          <s-text>{value}</s-text>
        </s-stack>
        <s-button
          variant="secondary"
          accessibilityLabel={`Decrease ${label}`}
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
        >
          −
        </s-button>
        <s-button
          variant="secondary"
          accessibilityLabel={`Increase ${label}`}
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
        >
          +
        </s-button>
      </s-grid>
    </s-box>
  );
}

export function Added({ added, payment, onClose }) {
  const due = Number(added.amountDue) || 0;
  return (
    <s-banner
      tone="success"
      heading={`${added.title} ${added.title === "Your new quantities" ? "were saved" : "was added to your order"}`}
      dismissible
      onDismiss={onClose}
    >
      <s-stack gap="small">
        {due > 0 ? (
          <s-text>
            Amount due: <s-text type="strong">{money(due, added.currency)}</s-text>. We&apos;ve also emailed you the updated order.
          </s-text>
        ) : (
          <s-text>We&apos;ve emailed you the updated order.</s-text>
        )}
        {due > 0 && added.paymentUrl ? (
          <s-button variant={payment === "INLINE" ? "secondary" : "primary"} href={added.paymentUrl} target="_blank">
            Pay {money(due, added.currency)} now
          </s-button>
        ) : null}
      </s-stack>
    </s-banner>
  );
}

/** "27:16" or "1:05:09". */
export function countdown(ms) {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function money(amount, currency) {
  try {
    return shopify.i18n.formatCurrency(Number(amount), { currency: currency || undefined });
  } catch {
    return `${Number(amount).toFixed(2)} ${currency ?? ""}`.trim();
  }
}

/** What the checkout editor shows: a 30-minute window, a sample order and sample products. */
function sampleData() {
  let currency = "USD";
  try {
    currency = shopify.cost?.totalAmount?.value?.currencyCode || currency;
  } catch {
    /* keep USD */
  }
  const product = (n, title, price, options) => ({
    id: `sample-${n}`,
    title,
    image: null,
    currency,
    variants: (options ?? [""]).map((o, i) => ({ id: `sample-${n}-${i}`, title: o, price })),
  });
  const products = [
    product(1, "Sample socks", 40, ["36-40", "41-45"]),
    product(2, "Sample T-shirt", 600, ["S", "M", "L"]),
    product(3, "Sample cap", 250),
  ];
  return {
    status: "open",
    deadline: new Date(Date.now() + 30 * 60_000).toISOString(),
    payment: "REDIRECT",
    sections: ["upsell-grid", "contact", "address", "quantities", "upsell-list", "options", "discount", "cancel"],
    products,
    listProducts: products,
    order: {
      email: "customer@example.com",
      phone: "+45 12 34 56 78",
      currency,
      shippingAddress: { firstName: "Sample", lastName: "Customer", address1: "Main street 1", city: "Copenhagen", zip: "1000" },
      lineItems: [
        {
          id: "line-1",
          productId: "sample-p",
          variantId: "sample-v1",
          title: "Sample hoodie",
          variantTitle: "M",
          quantity: 1,
          price: 450,
          image: null,
          free: false,
        },
      ],
    },
    options: {
      "sample-p": [
        { id: "sample-v1", title: "M", price: 450, available: true },
        { id: "sample-v2", title: "L", price: 450, available: true },
      ],
    },
  };
}
