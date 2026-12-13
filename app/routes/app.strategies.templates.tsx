import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { redirect, useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import type { Placement } from "../lib/strategies";
import { Card } from "../components/ui";

/**
 * Strategies → Create strategy → Templates.
 * "Create custom" starts an empty draft; each template starts a draft with
 * its placements, texts and options already filled in.
 */

type Template = {
  key: string;
  title: string;
  text: string;
  points: string[];
  badge: string;
  badgeTone: "success" | "info";
  preview: "free-shipping" | "checkout-offers" | "aov-flow" | null;
  preset: {
    placements: Placement[];
    headline: string;
    description?: string;
    buttonText: string;
    discountValue: number;
    productSelection?: "FIRST" | "GRID";
    freeShippingPick?: "SELECTED" | "ANY";
    offerBehavior?: "RESHOW" | "FALLBACK" | "NONE";
  };
};

const TEMPLATES: Template[] = [
  {
    key: "free-shipping",
    title: "One-click Free Shipping",
    text: "Help shoppers qualify for free shipping by recommending a product they can add in one click at checkout.",
    points: ["Detects your store's free-shipping threshold", "Adds a recommended item in one click", "Fully configurable modules & rules"],
    badge: "Recommended",
    badgeTone: "success",
    preview: "free-shipping",
    preset: {
      placements: ["CHECKOUT"],
      headline: "Add another item to qualify for free shipping",
      buttonText: "Yes, I want free shipping",
      discountValue: 0,
      freeShippingPick: "SELECTED",
    },
  },
  {
    key: "checkout-offers",
    title: "Checkout Offers",
    text: "Show a list of recommended products in the checkout order summary. Use rules and modules to control which products appear and when.",
    points: [
      "Renders in the order summary (after cart line list)",
      "Single product, best product, and recently viewed modules",
      "Optional locked strategy ID from app block settings",
    ],
    badge: "Order summary",
    badgeTone: "info",
    preview: "checkout-offers",
    preset: {
      placements: ["CHECKOUT"],
      headline: "Don't miss out on our most loved",
      buttonText: "Add",
      discountValue: 0,
      productSelection: "GRID",
    },
  },
  {
    key: "checkbox-upsell",
    title: "Checkbox Upsell",
    text: "A single tick-to-add offer inside checkout. Shoppers tick a checkbox to add the product and untick to remove it, with no page reload.",
    points: [
      "One hand-picked product with your own headline",
      "Tick adds it to the order, untick removes it again",
      "Place it anywhere with the Checkbox Upsell block in the checkout editor",
    ],
    badge: "Checkout",
    badgeTone: "info",
    preview: null,
    preset: {
      placements: ["CHECKOUT"],
      headline: "Add this to your order",
      buttonText: "Add",
      discountValue: 0,
    },
  },
  {
    key: "aov-booster",
    title: "One Click AOV Booster",
    text: "Upsell right after checkout with a tailored offer, as well as follow-up offers depending if the customer accepts or declines the first offer.",
    points: ["Automated multi-step upsell flow", "Strategic discount progression", "Best-seller recommendations"],
    badge: "Recommended",
    badgeTone: "success",
    preview: "aov-flow",
    preset: {
      placements: ["POST_PURCHASE"],
      headline: "Wait! Add this to your order",
      description: "Add it now with one click - no need to enter your payment details again.",
      buttonText: "Pay now",
      discountValue: 10,
      offerBehavior: "FALLBACK",
    },
  },
  {
    key: "bundle-upgrade",
    title: "Bundle Upgrade",
    text: "Offer the next-tier bundle to customers who already bought the trigger product. Renders on the thank-you page and the customer-account order-status page.",
    points: [
      "Auto-detected from Shopify automatic discounts",
      "Renders on thank-you + order-status surfaces",
      "One-click upgrade - adjusts the existing order line",
    ],
    badge: "Post-purchase",
    badgeTone: "info",
    preview: null,
    preset: {
      placements: ["THANK_YOU", "ORDER_STATUS"],
      headline: "Upgrade to the bundle",
      buttonText: "Upgrade",
      discountValue: 0,
    },
  },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const template = TEMPLATES.find((t) => t.key === String(fd.get("template")));
  const p = template?.preset;

  const offer = await db.offer.create({
    data: {
      shop: session.shop,
      title: template?.title ?? "Untitled Strategy",
      productId: "",
      variantId: "",
      productTitle: "",
      status: "DRAFT",
      active: false,
      placements: JSON.stringify(p?.placements ?? []),
      ...(p
        ? {
            headline: p.headline,
            description: p.description ?? "",
            buttonText: p.buttonText,
            discountValue: p.discountValue,
            productSelection: p.productSelection ?? "FIRST",
            freeShippingPick: p.freeShippingPick ?? "ANY",
            offerBehavior: p.offerBehavior ?? "RESHOW",
          }
        : {}),
    },
  });
  return redirect(`/app/strategies/${offer.id}`);
};

export default function Templates() {
  const fetcher = useFetcher();
  const busy = fetcher.state !== "idle" ? String(fetcher.formData?.get("template") ?? "") : null;
  const create = (template: string) => fetcher.submit({ template }, { method: "post" });

  return (
    <s-page heading="Templates">
      <s-link slot="breadcrumb-actions" href="/app/strategies">
        Strategies
      </s-link>

      <s-section>
        <s-stack gap="small-300">
          <s-heading>Select a template</s-heading>
          <s-text color="subdued">Choose a proven strategy to boost your revenue.</s-text>
        </s-stack>
      </s-section>

      <s-section>
        <s-box border="base" borderStyle="dashed" borderRadius="base" padding="large">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
            <s-stack gap="small-300">
              <s-heading>Start from scratch</s-heading>
              <s-text color="subdued">Build a completely custom strategy tailored to your unique business needs.</s-text>
            </s-stack>
            <s-button variant="primary" onClick={() => create("")} loading={busy === ""} disabled={busy !== null && busy !== ""}>
              Create custom
            </s-button>
          </s-stack>
        </s-box>
      </s-section>

      <s-section heading="Popular templates">
        <s-stack gap="base">
          <s-text color="subdued">Pre-built strategies designed by conversion experts.</s-text>
          <s-query-container>
            <s-grid
              gridTemplateColumns="@container (inline-size > 700px) 1fr 1fr 1fr, 1fr"
              gap="base"
            >
              {TEMPLATES.map((t) => (
                <Card key={t.key}>
                  <s-box background="subdued" padding="base" blockSize="180px" overflow="hidden">
                    <s-stack gap="small">
                      <s-stack direction="inline" justifyContent="end">
                        <s-badge tone={t.badgeTone}>{t.badge}</s-badge>
                      </s-stack>
                      <Preview kind={t.preview} />
                    </s-stack>
                  </s-box>
                  <s-divider />
                  <s-box padding="base">
                    <s-stack gap="base">
                      <s-stack gap="small-300">
                        <s-heading>{t.title}</s-heading>
                        <s-text color="subdued">{t.text}</s-text>
                      </s-stack>
                      <s-stack gap="small-200">
                        {t.points.map((pt) => (
                          <s-grid key={pt} gridTemplateColumns="auto minmax(0, 1fr)" gap="small-200" alignItems="start">
                            <s-icon type="check" tone="success" />
                            <s-text>{pt}</s-text>
                          </s-grid>
                        ))}
                      </s-stack>
                      <s-button
                        variant="primary"
                        icon="arrow-right"
                        onClick={() => create(t.key)}
                        loading={busy === t.key}
                        disabled={busy !== null && busy !== t.key}
                      >
                        Create strategy
                      </s-button>
                    </s-stack>
                  </s-box>
                </Card>
              ))}
            </s-grid>
          </s-query-container>
        </s-stack>
      </s-section>
    </s-page>
  );
}

/** A small product line used in the previews. */
function MockProduct({ name, price, action }: { name: string; price: string; action?: string }) {
  return (
    <s-grid gridTemplateColumns={action ? "auto minmax(0, 1fr) auto" : "auto minmax(0, 1fr)"} gap="small-200" alignItems="center">
      <s-thumbnail alt="" size="small-200" />
      <s-stack gap="none">
        <s-text>{name}</s-text>
        <s-text color="subdued">{price}</s-text>
      </s-stack>
      {action ? <s-badge>{action}</s-badge> : null}
    </s-grid>
  );
}

/** Small illustrations of where each template shows up. */
function Preview({ kind }: { kind: Template["preview"] }) {
  if (kind === "free-shipping") {
    return (
      <s-box background="base" border="base" borderRadius="base" padding="small" accessibilityVisibility="hidden">
        <s-stack gap="small-200">
          <s-text>Add another item to qualify for free shipping.</s-text>
          <MockProduct name="Sample product" price="24,95" />
          <s-badge tone="info">Yes, I want free shipping</s-badge>
        </s-stack>
      </s-box>
    );
  }
  if (kind === "checkout-offers") {
    return (
      <s-box background="base" border="base" borderRadius="base" padding="small" accessibilityVisibility="hidden">
        <s-stack gap="small-200">
          <s-text type="strong">Don&apos;t miss out on our most loved</s-text>
          <MockProduct name="Sample product" price="9,95" action="Add" />
          <MockProduct name="Another product" price="9,95" action="Add" />
        </s-stack>
      </s-box>
    );
  }
  if (kind === "aov-flow") {
    const screen = (label: string, active = false) => (
      <s-box background="base" border="base" borderRadius="base" padding="small" inlineSize="80px">
        <s-stack gap="small-300" alignItems="center">
          <s-icon type={active ? "cart" : "order"} />
          <s-text color={active ? undefined : "subdued"}>{label}</s-text>
        </s-stack>
      </s-box>
    );
    return (
      <s-stack direction="inline" gap="small" alignItems="center" justifyContent="center" accessibilityVisibility="hidden">
        {screen("Checkout")}
        <s-icon type="arrow-right" />
        {screen("Offer", true)}
        <s-icon type="arrow-right" />
        {screen("Thank you")}
      </s-stack>
    );
  }
  return <s-text color="subdued">Preview</s-text>;
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
