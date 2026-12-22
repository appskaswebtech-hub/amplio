import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

/**
 * Plan tiers by orders per month, in US dollars: Amplio's own prices, not the store's
 * currency. Shown only: billing isn't connected yet.
 */
const TIERS = [
  { max: 1000, label: "Up to 1,000 orders", price: "$59 USD/mo" },
  { max: 2500, label: "1,000–2,500 orders", price: "$89 USD/mo" },
  { max: 5000, label: "2,500–5,000 orders", price: "$169 USD/mo" },
  { max: 10000, label: "5,000–10,000 orders", price: "$329 USD/mo" },
  { max: 20000, label: "10,000–20,000 orders", price: "$499 USD/mo" },
  { max: Infinity, label: "Over 20,000 orders", price: "contact sales" },
] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  let orders: number | null = null;
  try {
    const res = await admin.graphql(
      `#graphql
      query PlanVolume($query: String) { ordersCount(query: $query, limit: null) { count } }`,
      { variables: { query: `created_at:>='${since}'` } },
    );
    orders = (await res.json()).data?.ordersCount?.count ?? null;
  } catch (e) {
    console.error("plan volume query failed", e);
  }
  return { orders };
};

export default function Plan() {
  const { orders } = useLoaderData<typeof loader>();
  const current = orders === null ? -1 : TIERS.findIndex((t) => orders <= t.max);

  return (
    <s-page inlineSize="base">
      <s-link slot="breadcrumb-actions" href="/app/settings">
        Settings
      </s-link>
      <s-stack gap="base">
        <s-section>
          <s-stack gap="small-300">
            <s-heading>Your plan</s-heading>
            <s-text color="subdued">Free during early access</s-text>
          </s-stack>
        </s-section>

        <s-section>
          <s-stack gap="base">
            <s-stack gap="small-300">
              <s-heading>Your volume</s-heading>
              <s-text color="subdued">
                {orders === null ? "Order count unavailable" : `${orders.toLocaleString()} orders in the last 30 days`}
              </s-text>
            </s-stack>
            {current >= 0 ? (
              <s-text>
                Your volume matches the {TIERS[current].label.toLowerCase()} plan. Nothing is charged while billing is in early access.
              </s-text>
            ) : null}
          </s-stack>
        </s-section>

        <s-section>
          <s-stack gap="base">
            <s-stack gap="small-300">
              <s-heading>Pricing</s-heading>
              <s-text color="subdued">Orders per month decide the plan. Plan prices are in US dollars.</s-text>
            </s-stack>
            <s-unordered-list>
              {TIERS.map((t, i) => (
                <s-list-item key={t.label}>
                  <s-text type={i === current ? "strong" : undefined} color={i === current ? undefined : "subdued"}>
                    {t.label} — {t.price}
                  </s-text>
                  {i === current ? <s-badge tone="info">Your volume</s-badge> : null}
                </s-list-item>
              ))}
            </s-unordered-list>
          </s-stack>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
