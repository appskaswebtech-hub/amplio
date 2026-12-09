import { useMemo, useState } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectedIntegrations } from "../lib/integrations.server";
import { CATEGORIES, INTEGRATIONS, type Integration, type IntegrationCategory } from "../lib/integrations";
import { EmptyState, Hero } from "../components/ui";
import { IntegrationLogo } from "../components/integration-logo";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  return { connected: await connectedIntegrations(session.shop) };
};

function StatusOf({ item, connected }: { item: Integration; connected: boolean }) {
  if (item.status === "soon") return <s-badge icon="clock">Coming soon</s-badge>;
  return connected ? (
    <s-badge tone="success" icon="status-active">
      Connected
    </s-badge>
  ) : (
    <s-badge>Not connected</s-badge>
  );
}

export default function Integrations() {
  const { connected } = useLoaderData<typeof loader>();
  const [category, setCategory] = useState<IntegrationCategory | "All">("All");
  const [query, setQuery] = useState("");
  const isOn = (k: string) => connected.includes(k);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return INTEGRATIONS.filter(
      (i) => (category === "All" || i.category === category) && (!q || `${i.name} ${i.category}`.toLowerCase().includes(q)),
    );
  }, [category, query]);

  const count = (c: IntegrationCategory | "All") => (c === "All" ? INTEGRATIONS.length : INTEGRATIONS.filter((i) => i.category === c).length);

  return (
    <s-page heading="Integrations">
      <s-stack gap="base">
        <Hero
          icon="connect"
          title="Integrations"
          subtitle="Connect Amplio to your email, shipping, carrier, notification and recommendation tools."
          badge={
            <s-badge tone={connected.length ? "success" : "neutral"}>
              {connected.length} connected · {INTEGRATIONS.length} total
            </s-badge>
          }
        />

        <s-grid gridTemplateColumns="@container (inline-size > 760px) 220px 1fr, 1fr" gap="base" alignItems="start">
          <s-section padding="base">
            <s-stack gap="small-300">
              <s-text type="strong">Categories</s-text>
              {(["All", ...CATEGORIES] as const).map((c) => (
                <s-clickable
                  key={c}
                  onClick={() => setCategory(c)}
                  padding="small-200"
                  borderRadius="base"
                  background={category === c ? "strong" : "transparent"}
                  accessibilityLabel={`Show ${c}`}
                >
                  <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                    <s-text type={category === c ? "strong" : "generic"}>{c}</s-text>
                    <s-text color="subdued">{count(c)}</s-text>
                  </s-stack>
                </s-clickable>
              ))}
            </s-stack>
          </s-section>

          <s-stack gap="base">
            <s-search-field
              label="Search integrations"
              labelAccessibilityVisibility="exclusive"
              placeholder="Search integrations"
              value={query}
              onInput={(e) => setQuery(e.currentTarget.value)}
            />

            {list.length ? (
              <s-grid gridTemplateColumns="@container (inline-size > 900px) 1fr 1fr 1fr, @container (inline-size > 560px) 1fr 1fr, 1fr" gap="base">
                {list.map((i) => {
                  const on = isOn(i.key);
                  const soon = i.status === "soon";
                  return (
                    <s-section key={i.key} padding="base">
                      <s-stack gap="base" blockSize="100%">
                        <s-stack direction="inline" gap="small" alignItems="center">
                          <IntegrationLogo item={i} />
                          <s-stack gap="small-500">
                            <s-text type="strong">{i.name}</s-text>
                            <s-text color="subdued">{i.category}</s-text>
                          </s-stack>
                        </s-stack>
                        <s-text color="subdued">{i.summary}</s-text>
                        <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                          <StatusOf item={i} connected={on} />
                          {soon ? null : (
                            <s-button href={i.href ?? `/app/integrations/${i.key}`} variant={on ? "secondary" : "primary"}>
                              {on ? "Manage" : "Connect"}
                            </s-button>
                          )}
                        </s-stack>
                      </s-stack>
                    </s-section>
                  );
                })}
              </s-grid>
            ) : (
              <s-section>
                <EmptyState icon="search" heading="No integrations found" text="Try another name or category." />
              </s-section>
            )}
          </s-stack>
        </s-grid>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
