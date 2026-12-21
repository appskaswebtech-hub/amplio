/**
 * Amplio content blocks ("Products and content" → Content block), drawn above
 * a strategy's products on Checkout, Thank you and Order status. The block
 * types are described in app/lib/content-blocks.ts.
 *
 * The same file is in extensions/checkout-upsell, thank-you-widgets and
 * order-status-tools (each extension is bundled on its own): keep the three
 * copies identical.
 *
 * ctx:
 *   saveAnswer(key, value) → Promise   saves a Checkbox / Text box / Surveys answer
 *   answers: { [lower-case key]: value }  answers already saved (checkout: cart attributes)
 *   cart: { subtotal, currency, items, lines: [{ productId, quantity }] } | null
 *                                      checkout only: the live cart for the Rewards bar
 *   intercept(fn)                      checkout only: buyerJourney.intercept (required checkbox)
 *   inputs: false                      answers can't be saved here: Checkbox / Text box / Surveys are hidden
 *   editor                             checkout editor: nothing is saved
 */
import "@shopify/ui-extensions/preact";
import { useEffect, useState } from "preact/hooks";

export function ContentBlocks({ blocks, ctx = {} }) {
  if (!blocks?.length) return null;
  return (
    <s-query-container>
      <s-stack gap="base">
        {blocks.map((b, i) => (
          <Block key={`${b.type}-${i}`} b={b} ctx={ctx} />
        ))}
      </s-stack>
    </s-query-container>
  );
}

const PAYMENT_LABELS = {
  visa: "Visa",
  mastercard: "Mastercard",
  "american-express": "American Express",
  paypal: "PayPal",
  "apple-pay": "Apple Pay",
  "google-pay": "Google Pay",
  "shop-pay": "Shop Pay",
  klarna: "Klarna",
  maestro: "Maestro",
  discover: "Discover",
  "diners-club": "Diners Club",
  jcb: "JCB",
  unionpay: "UnionPay",
  afterpay: "Afterpay",
  amazon: "Amazon Pay",
  venmo: "Venmo",
  ideal: "iDEAL",
  bancontact: "Bancontact",
  mobilepay: "MobilePay",
  dankort: "Dankort",
};

const safe = (fn, fallback = null) => {
  try {
    return fn() ?? fallback;
  } catch {
    return fallback;
  }
};

const money = (n, currency) =>
  safe(
    () => shopify.i18n.formatCurrency(n, { currency, minimumFractionDigits: n % 1 ? 2 : 0 }),
    `${Number(n).toFixed(n % 1 ? 2 : 0)} ${currency || ""}`.trim(),
  );

/** Paths on the store ("/collections/sale") become links to the storefront. */
const href = (link) => {
  if (!link || !link.startsWith("/")) return link;
  const base = safe(() => shopify.shop.storefrontUrl, "");
  return base ? `${base.replace(/\/$/, "")}${link}` : link;
};

/** Text with [label](url) links (https, store paths, tel:, mailto:). */
function linkParts(text) {
  const out = [];
  const re = /\[([^\]]{1,200})\]\(([^)\s]{1,500})\)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    const url = m[2];
    const ok =
      /^https:\/\/[^\s"'<>]+$/.test(url) ||
      /^\/(?!\/)[^\s"'<>]*$/.test(url) ||
      /^tel:\+?[\d().-]{3,30}$/.test(url) ||
      /^mailto:[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]+$/.test(url);
    out.push(ok ? { text: m[1], href: href(url) } : { text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Text with **bold** words and [links]. */
const Rich = ({ text }) =>
  linkParts(text).flatMap((p, i) =>
    p.href ? (
      <s-link key={i} href={p.href}>
        {p.text}
      </s-link>
    ) : (
      p.text
        .split(/(\*\*[^*]+\*\*)/)
        .filter(Boolean)
        .map((t, j) =>
          /^\*\*[^*]+\*\*$/.test(t) ? (
            <s-text key={`${i}-${j}`} type="strong">
              {t.slice(2, -2)}
            </s-text>
          ) : (
            t
          ),
        )
    ),
  );

/** Customize → Spacing: the gap between rows (custom px → the nearest size). */
function gapOf(b, scale = 1) {
  const px = (b.spacing === "COMPACT" ? 8 : b.spacing === "ROOMY" ? 24 : b.spacing === "CUSTOM" ? Number(b.gap ?? 16) : 16) * scale;
  if (px <= 2) return "none";
  if (px <= 6) return "small-400";
  if (px <= 10) return "small-200";
  if (px <= 14) return "small";
  if (px <= 18) return "base";
  if (px <= 22) return "large";
  if (px <= 28) return "large-100";
  if (px <= 36) return "large-200";
  if (px <= 44) return "large-300";
  return "large-400";
}

/** Banner: Spacing is the room above and below it (Default = none). */
const padOf = (b) =>
  gapOf({ spacing: "CUSTOM", gap: Math.max(0, ((b.spacing === "COMPACT" ? 8 : b.spacing === "ROOMY" ? 24 : b.spacing === "CUSTOM" ? Number(b.gap ?? 16) : 16) - 16) / 2) });

/** Text → Custom spacing: padding sizes. */
const padToken = (p) => (p === "NONE" ? "none" : p === "SMALL" ? "small-200" : p === "LARGE" ? "large-100" : "base");
/** Corners: None / Small / Medium / Large. */
const radiusOf = (c) => (c === "NONE" ? "none" : c === "SMALL" ? "small" : c === "LARGE" ? "large" : "base");

/** FAQ questions and image blocks: the frame (Style) with its Corners. props: { style, corners, children } */
function Frame(props) {
  const { style, corners, children } = props;
  const r = radiusOf(corners);
  if (style === "OUTLINED")
    return (
      <s-box border="base" borderRadius={r} padding="base">
        {children}
      </s-box>
    );
  if (style === "DASHED")
    return (
      <s-box border="base" borderStyle="dashed" borderRadius={r} padding="base">
        {children}
      </s-box>
    );
  if (style === "FILLED")
    return (
      <s-box background="subdued" borderRadius={r} padding="base">
        {children}
      </s-box>
    );
  return <s-box>{children}</s-box>;
}

/** Customize → Look: the block's frame (plain, outlined, dashed or filled). props: { b, children } */
function Look(props) {
  const { b, children } = props;
  if (b.style === "OUTLINED")
    return (
      <s-box border="base" borderRadius="base" padding="base">
        {children}
      </s-box>
    );
  if (b.style === "DASHED")
    return (
      <s-box border="base" borderStyle="dashed" borderRadius="base" padding="base">
        {children}
      </s-box>
    );
  if (b.style === "FILLED")
    return (
      <s-box background="subdued" borderRadius="base" padding="base">
        {children}
      </s-box>
    );
  return children;
}

/** Featured review: a title, review or name set Regular / Bold / Italic / Small. props: { look, children } */
function Styled(props) {
  const { look, children } = props;
  if (look === "BOLD") return <s-text type="strong">{children}</s-text>;
  if (look === "ITALIC") return <s-text type="emphasis">{children}</s-text>;
  if (look === "SMALL") return <s-text type="small">{children}</s-text>;
  return <s-text>{children}</s-text>;
}

/** The element an event came from (a checkbox, field or choice list). */
const field = (e) => Object(e.currentTarget);

/** An icon, or the merchant's own picture used as one. props: { icon, image?, tone?, size?: "small" | "large" } */
function Icon(props) {
  const { icon, image, tone, size } = props;
  if (image) {
    return (
      <s-box inlineSize={size === "large" ? "28px" : "20px"} blockSize={size === "large" ? "28px" : "20px"}>
        <s-image src={image} alt="" inlineSize="fill" objectFit="contain" />
      </s-box>
    );
  }
  if (!icon) return null;
  const t = tone && tone !== "auto" ? tone : undefined;
  return size === "large" ? (
    <s-icon type={icon} tone={t} size="large" />
  ) : size === "small" ? (
    <s-icon type={icon} tone={t} size="small" />
  ) : (
    <s-icon type={icon} tone={t} />
  );
}

const textTone = (tone) => (tone && tone !== "auto" && tone !== "neutral" ? tone : undefined);

/** Icon + headline + short text (Trust badges, Purchase reassurance). props: { r, bold } */
function IconRow(props) {
  const { r, bold } = props;
  return (
    <s-grid gridTemplateColumns={r.icon || r.image ? "auto minmax(0, 1fr)" : "minmax(0, 1fr)"} gap="base" alignItems="center">
      {r.icon || r.image ? <Icon icon={r.icon} image={r.image} tone={r.tone} size="large" /> : null}
      <s-stack gap="none">
        {r.headline ? bold === false ? <s-text>{r.headline}</s-text> : <s-text type="strong">{r.headline}</s-text> : null}
        {r.text ? (
          <s-text type="small" color="subdued">
            <Rich text={r.text} />
          </s-text>
        ) : null}
      </s-stack>
    </s-grid>
  );
}

function Block({ b, ctx }) {
  const align = b.align || "start";
  switch (b.type) {
    case "TRUST_BADGES":
      return (
        <Look b={b}>
          {b.layout === "SIDE" ? (
            <s-grid gridTemplateColumns="@container (inline-size > 420px) minmax(0, 1fr) minmax(0, 1fr), minmax(0, 1fr)" gap={gapOf(b)}>
              {b.items.map((r, i) => (
                <IconRow key={i} r={r} bold={b.boldHeadings} />
              ))}
            </s-grid>
          ) : (
            <s-stack gap={gapOf(b)} alignItems={align}>
              {b.items.map((r, i) => (
                <IconRow key={i} r={r} bold={b.boldHeadings} />
              ))}
            </s-stack>
          )}
        </Look>
      );
    case "REVIEW":
      return (
        <Look b={b}>
          <s-stack gap={gapOf(b)} alignItems={align}>
            {(b.items ?? []).map((r, i) => (
              <s-stack key={i} gap="small-300" alignItems={align}>
                {i && b.dividers === "BETWEEN" ? <s-divider /> : null}
                <s-stack direction="inline" gap="small-500" accessibilityLabel={`${r.rating} out of 5 stars`}>
                  {Array.from({ length: r.rating }, (_, n) =>
                    b.star?.image ? (
                      <s-box key={n} inlineSize="18px" blockSize="18px">
                        <s-image src={b.star.image} alt="" inlineSize="fill" objectFit="contain" />
                      </s-box>
                    ) : (
                      <s-icon key={n} type="star-filled" size="small" />
                    ),
                  )}
                </s-stack>
                {r.title ? <Styled look={b.titleStyle}>{r.title}</Styled> : null}
                {r.quote ? (
                  <s-paragraph textAlign={align}>
                    <Styled look={b.reviewStyle}>
                      <Rich text={r.quote} />
                    </Styled>
                  </s-paragraph>
                ) : null}
                {r.author ? (
                  <s-text color="subdued">
                    <Styled look={b.nameStyle}>{r.author}</Styled>
                  </s-text>
                ) : null}
              </s-stack>
            ))}
          </s-stack>
        </Look>
      );
    case "REASSURANCE":
      return (
        <Look b={b}>
          <s-stack gap={gapOf(b)} alignItems={align}>
            {b.heading ? (
              <s-paragraph textAlign={align}>
                {b.boldHeadings === false ? <s-text>{b.heading}</s-text> : <s-text type="strong">{b.heading}</s-text>}
              </s-paragraph>
            ) : null}
            <s-divider />
            {b.items.map((r, i) => (
              <IconRow key={i} r={r} bold={b.boldHeadings} />
            ))}
          </s-stack>
        </Look>
      );
    case "PAYMENT_ICONS":
      return (
        <Look b={b}>
          <s-stack gap="small-200" alignItems={align}>
            <s-stack direction="inline" gap="small-200" alignItems="center" justifyContent={align}>
              {b.text && align !== "center" ? (
                <s-text type="small" color="subdued">
                  {b.text}
                </s-text>
              ) : null}
              {b.icons.map((id) => (
                <s-payment-icon key={id} type={id} accessibilityLabel={PAYMENT_LABELS[id] || id} />
              ))}
            </s-stack>
            {b.text && align === "center" ? (
              <s-paragraph textAlign="center" type="small" color="subdued">
                {b.text}
              </s-paragraph>
            ) : null}
          </s-stack>
        </Look>
      );
    case "SUBSCRIPTION":
      return (
        <Look b={b}>
          <s-stack gap="small-200" alignItems={align}>
            {b.heading ? <s-text type="strong">{b.heading}</s-text> : null}
            <s-stack gap={gapOf(b, 0.6)} alignItems={align}>
              {b.items.map((r, i) => (
                <s-stack key={i} direction="inline" gap="small-200" alignItems="center">
                  <Icon icon={r.icon} image={r.image} tone={r.tone} size="small" />
                  {b.boldText ? <s-text type="strong">{r.label}</s-text> : <s-text>{r.label}</s-text>}
                </s-stack>
              ))}
            </s-stack>
          </s-stack>
        </Look>
      );
    case "INCLUDED":
      return (
        <Look b={b}>
          <s-stack gap={gapOf(b, 0.6)} alignItems={align}>
            {b.items.map((t, i) => (
              <s-grid key={i} gridTemplateColumns="auto minmax(0, 1fr)" gap="small-200" alignItems="center">
                {b.checkImage ? (
                  <Icon image={b.checkImage} size="small" />
                ) : (
                  <s-icon type="check" tone={b.tone && b.tone !== "auto" ? b.tone : undefined} size="small" />
                )}
                {b.boldText ? <s-text type="strong">{t}</s-text> : <s-text>{t}</s-text>}
              </s-grid>
            ))}
          </s-stack>
        </Look>
      );
    case "FAQ": {
      const question = (r) => (
        <s-stack direction="inline" gap="small-200" alignItems="center">
          {r.icon ? <s-icon type={r.icon} size="small" /> : null}
          <s-text type="strong">{r.q}</s-text>
        </s-stack>
      );
      const answer = (r) => (
        <s-text color="subdued">
          <Rich text={r.a} />
        </s-text>
      );
      const item = (r) =>
        b.layout === "OPEN" ? (
          <s-stack gap="small-300">
            {question(r)}
            {answer(r)}
          </s-stack>
        ) : (
          <s-details defaultOpen={!!r.open}>
            <s-summary>{question(r)}</s-summary>
            {answer(r)}
          </s-details>
        );
      return (
        <s-stack gap="small-200">
          {b.heading ? <s-text type="strong">{b.heading}</s-text> : null}
          {b.layout === "ONE" ? (
            <Frame style={b.style} corners={b.corners}>
              <s-stack gap="base">
                {b.items.map((r, i) => (
                  <s-stack key={i} gap="base">
                    {i ? <s-divider /> : null}
                    {item(r)}
                  </s-stack>
                ))}
              </s-stack>
            </Frame>
          ) : (
            <s-stack gap={gapOf(b, 0.6)}>
              {b.items.map((r, i) => (
                <Frame key={i} style={b.style} corners={b.corners}>
                  {item(r)}
                </Frame>
              ))}
            </s-stack>
          )}
        </s-stack>
      );
    }
    case "BANNER":
      return (
        <s-box paddingBlock={padOf(b)}>
          <s-banner tone={b.tone} heading={b.heading || undefined} collapsible={b.collapsible && !!b.heading} dismissible={b.dismissible}>
            {b.text ? (
              <s-text>
                <Rich text={b.text} />
              </s-text>
            ) : null}
          </s-banner>
        </s-box>
      );
    case "TEXT": {
      const custom = b.spacing === "CUSTOM";
      const rows = (
        <s-stack gap={custom ? gapOf({ spacing: "CUSTOM", gap: b.rowGap ?? 8 }) : gapOf(b, 0.5)}>
          {b.rows.map((r, i) => {
            const body =
              r.style === "heading" ? (
                <s-heading>
                  <Rich text={r.text} />
                </s-heading>
              ) : r.style === "bold" ? (
                <s-text type="strong">
                  <Rich text={r.text} />
                </s-text>
              ) : (
                <Rich text={r.text} />
              );
            const para = (
              <s-paragraph
                textAlign={align}
                type={r.style === "small" ? "small" : undefined}
                tone={textTone(r.tone)}
                color={r.tone === "neutral" ? "subdued" : undefined}
              >
                {body}
              </s-paragraph>
            );
            return r.image || r.icon ? (
              <s-stack key={i} direction="inline" gap="small-200" alignItems="center" justifyContent={align}>
                <Icon icon={r.icon} image={r.image} size="small" />
                {para}
              </s-stack>
            ) : (
              <s-box key={i}>{para}</s-box>
            );
          })}
        </s-stack>
      );
      if (!custom) return <Look b={b}>{rows}</Look>;
      const sides = b.sides ?? { top: b.padding, right: b.padding, bottom: b.padding, left: b.padding };
      return (
        <Look b={b}>
          <s-box
            paddingBlockStart={padToken(sides.top)}
            paddingInlineEnd={padToken(sides.right)}
            paddingBlockEnd={padToken(sides.bottom)}
            paddingInlineStart={padToken(sides.left)}
          >
            {rows}
          </s-box>
        </Look>
      );
    }
    case "CHECKBOX":
      return ctx.inputs === false ? null : (
        <Look b={b}>
          <s-stack alignItems={align}>
            <CheckboxBlock b={b} ctx={ctx} />
          </s-stack>
        </Look>
      );
    case "TEXT_BOX":
      return ctx.inputs === false ? null : (
        <Look b={b}>
          <TextBoxBlock b={b} ctx={ctx} />
        </Look>
      );
    case "SURVEY":
      return ctx.inputs === false ? null : (
        <Look b={b}>
          <SurveyBlock b={b} ctx={ctx} />
        </Look>
      );
    case "REWARDS":
      return <RewardsBlock b={b} ctx={ctx} />;
    case "CAMPAIGN_IMAGE":
    case "IMAGE": {
      const img = <s-image src={b.image} alt={b.decorative ? "" : b.alt} inlineSize="fill" borderRadius={radiusOf(b.corners)} />;
      const width = b.width === "TWO_THIRDS" ? "67%" : b.width === "HALF" ? "50%" : b.width === "THIRD" ? "33%" : "100%";
      return (
        <s-stack alignItems={b.type === "IMAGE" ? align : "center"}>
          <s-box inlineSize={width}>
            <Frame style={b.style} corners={b.corners}>
              {b.link ? (
                <s-clickable href={href(b.link)} target="_blank" accessibilityLabel={b.decorative ? undefined : b.alt || undefined}>
                  {img}
                </s-clickable>
              ) : (
                img
              )}
            </Frame>
          </s-box>
        </s-stack>
      );
    }
    default:
      return null;
  }
}

/* --------------------------------------------------------- input blocks */

/** The block's saved answer and a way to save a new one (with its own error line). */
function useAnswer(b, ctx) {
  const start = b.answer ?? ctx.answers?.[b.key.toLowerCase()] ?? "";
  const [value, setValue] = useState(start);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(start);
  const save = async (v) => {
    setValue(v);
    if (ctx.editor || !ctx.saveAnswer || v === saved) return;
    setSaving(true);
    setError("");
    try {
      await ctx.saveAnswer(b.key, v);
      setSaved(v);
    } catch (e) {
      setError((e instanceof Error && e.message) || "We couldn't save this. Please try again.");
    } finally {
      setSaving(false);
    }
  };
  return { value, setValue, save, error, setError, saving };
}

function Intro({ b }) {
  return b.heading || b.text ? (
    <s-stack gap="none">
      {b.heading ? <s-text type="strong">{b.heading}</s-text> : null}
      {b.text ? <s-text color="subdued">{b.text}</s-text> : null}
    </s-stack>
  ) : null;
}

function CheckboxBlock({ b, ctx }) {
  const a = useAnswer(b, ctx);
  const checked = a.value === "Yes";
  // Checkout: a required box stops the shopper from paying until it's ticked.
  useEffect(() => {
    if (!b.required || !ctx.intercept) return undefined;
    let off = () => {};
    let gone = false;
    ctx
      .intercept(({ canBlockProgress }) =>
        canBlockProgress && !checked
          ? {
              behavior: "block",
              reason: "Required checkbox isn't ticked",
              perform: () => a.setError("Tick the box to continue."),
            }
          : { behavior: "allow", perform: () => a.setError("") },
      )
      .then((unsubscribe) => {
        if (gone) unsubscribe();
        else off = unsubscribe;
      })
      .catch(() => {});
    return () => {
      gone = true;
      off();
    };
  }, [b.required, checked]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-stack gap="small-200">
      <Intro b={b} />
      <s-checkbox
        label={b.label}
        checked={checked}
        error={a.error || undefined}
        disabled={a.saving}
        onChange={(e) => a.save(field(e).checked ? "Yes" : "No")}
      />
    </s-stack>
  );
}

function TextBoxBlock({ b, ctx }) {
  const a = useAnswer(b, ctx);
  const box = {
    label: b.label,
    value: a.value,
    maxLength: b.maxLength,
    error: a.error || undefined,
    onInput: (e) => a.setValue(String(field(e).value ?? "")),
    // Saved when the shopper leaves the field.
    onChange: (e) => a.save(String(field(e).value ?? "").slice(0, b.maxLength)),
  };
  return (
    <s-stack gap="small-200">
      <Intro b={b} />
      {b.multiline ? <s-text-area rows={3} {...box} /> : <s-text-field {...box} />}
    </s-stack>
  );
}

function SurveyBlock({ b, ctx }) {
  const a = useAnswer(b, ctx);
  const values = a.value
    ? a.value
        .split(",")
        .map((s) => s.trim())
        .filter((s) => b.options.includes(s))
    : [];
  return (
    <s-choice-list
      label={b.question}
      multiple={b.multiple}
      values={values}
      error={a.error || undefined}
      onChange={(e) => a.save((field(e).values ?? []).join(", "))}
    >
      {b.options.map((o) => (
        <s-choice key={o} value={o}>
          {o}
        </s-choice>
      ))}
    </s-choice-list>
  );
}

/* ----------------------------------------------------------- rewards bar */

function RewardsBlock({ b, ctx }) {
  const cart = ctx.cart;
  const currency = b.currency || cart?.currency || "";
  // Only these products count (chosen products, or ones with the tag); none = every product.
  const counted = b.products?.length ? new Set(b.products.map((p) => p.id)) : b.basis === "TAGGED" ? new Set(b.taggedIds ?? []) : null;
  const lines = (cart?.lines ?? []).filter((l) => !counted || counted.has(l.productId));
  let value = 0;
  if (typeof b.current === "number") value = b.current;
  else if (cart) {
    if (b.basis === "SUBTOTAL") {
      if (b.currency && cart.currency && b.currency !== cart.currency) return null;
      value = counted ? lines.reduce((n, l) => n + (l.amount ?? 0), 0) : cart.subtotal;
    } else value = lines.reduce((n, l) => n + l.quantity, 0);
  }
  const amount = (n) => (b.basis === "SUBTOTAL" ? money(n, currency) : `${n} ${n === 1 ? "item" : "items"}`);
  const next = b.tiers.find((t) => t.amount > value);
  if (!next && b.doneMode === "HIDE") return null;
  const align = b.align || "start";
  const heading = next
    ? (b.heading || "Spend $remaining more to unlock $reward")
        .replace(/\$remaining|\{remaining\}/g, () => amount(Math.max(0, Math.round((next.amount - value) * 100) / 100)))
        .replace(/\$reward|\{reward\}/g, () => next.name)
        .replace(/\$target/g, () => amount(next.amount))
        .replace(/\$cart/g, () => amount(Math.round(value * 100) / 100))
    : b.doneText || "You've unlocked every reward.";
  const label = (t, done) => (
    <s-stack gap="none" alignItems="center">
      <s-stack direction="inline" gap="small-300" alignItems="center">
        {done ? <s-icon type="check-circle" tone="success" size="small" /> : t.icon ? <s-icon type={t.icon} size="small" /> : null}
        <s-text type="small" color="subdued">
          {amount(t.amount)}
        </s-text>
      </s-stack>
      <s-text type="small">{t.name}</s-text>
    </s-stack>
  );
  const cols = b.tiers.map(() => "minmax(0, 1fr)").join(" ");
  const last = b.tiers[b.tiers.length - 1]?.amount || 1;

  return (
    <Look b={b}>
      <s-stack gap="small-200">
        <s-stack gap="none">
          <s-paragraph textAlign={align}>
            <s-text type="strong">{heading}</s-text>
          </s-paragraph>
          {b.subtext ? (
            <s-paragraph textAlign={align} type="small" color="subdued">
              {b.subtext}
            </s-paragraph>
          ) : null}
        </s-stack>
        {b.barStyle === "ONE" ? (
          <s-stack gap="small-300">
            <s-progress max={last} value={Math.max(0, Math.min(last, value))} accessibilityLabel={heading} />
            <s-grid gridTemplateColumns={cols} gap="small-200">
              {b.tiers.map((t, i) => (
                <s-box key={i}>{label(t, value >= t.amount)}</s-box>
              ))}
            </s-grid>
          </s-stack>
        ) : (
          <s-grid gridTemplateColumns={cols} gap="small-200">
            {b.tiers.map((t, i) => {
              const from = i ? b.tiers[i - 1].amount : 0;
              const done = value >= t.amount;
              return (
                <s-stack key={i} gap="small-300">
                  <s-progress
                    max={t.amount - from}
                    value={Math.max(0, Math.min(t.amount - from, value - from))}
                    accessibilityLabel={`${t.name}: ${done ? "unlocked" : `${amount(t.amount)} needed`}`}
                  />
                  {label(t, done)}
                </s-stack>
              );
            })}
          </s-grid>
        )}
      </s-stack>
    </Look>
  );
}
