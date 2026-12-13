import { useMemo, useState } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectedIntegrations } from "../lib/integrations.server";
import {
  CATEGORIES,
  INTEGRATIONS,
  type Integration,
  type IntegrationCategory,
} from "../lib/integrations";
import { Card, EmptyState, PageTitle } from "../components/ui";
import { IntegrationLogo } from "../components/integration-logo";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  return { connected: await connectedIntegrations(session.shop) };
};

function StatusOf({
  item,
  connected,
}: {
  item: Integration;
  connected: boolean;
}) {
  if (item.status === "soon") return <s-badge tone="info">Coming soon</s-badge>;
  return connected ? (
    <s-badge tone="success">Connected</s-badge>
  ) : (
    <s-badge tone="warning">Not connected</s-badge>
  );
}

function IntegrationCard({
  item,
  connected,
}: {
  item: Integration;
  connected: boolean;
}) {
  const soon = item.status === "soon";
  const body = (
    <s-box padding="large-100">
      <div style={{ opacity: soon ? 0.5 : 1 }}>
        <s-stack gap="base">
          <s-stack
            direction="inline"
            justifyContent="space-between"
            alignItems="start"
          >
            <IntegrationLogo item={item} size={36} />
            <StatusOf item={item} connected={connected} />
          </s-stack>
          <s-stack gap="small-200">
            <s-heading>
              <span
                style={{ fontSize: 18, lineHeight: "24px", fontWeight: 650 }}
              >
                {item.name}
              </span>
            </s-heading>
            <s-text color="subdued">
              <span style={{ fontSize: 12, letterSpacing: "0.04em" }}>
                {item.category}
              </span>
            </s-text>
          </s-stack>
        </s-stack>
      </div>
    </s-box>
  );
  return (
    <Card style={{ height: "100%" }}>
      {soon ? (
        body
      ) : (
        <s-clickable
          href={item.href ?? `/app/integrations/${item.key}`}
          accessibilityLabel={`Open ${item.name}`}
        >
          {body}
        </s-clickable>
      )}
    </Card>
  );
}

export default function Integrations() {
  const { connected } = useLoaderData<typeof loader>();
  const [category, setCategory] = useState<IntegrationCategory | "All">("All");
  const [query, setQuery] = useState("");

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return INTEGRATIONS.filter(
      (i) =>
        (category === "All" || i.category === category) &&
        (!q || `${i.name} ${i.category}`.toLowerCase().includes(q)),
    );
  }, [category, query]);

  return (
    <s-page heading="Integrations">
      <s-stack gap="large">
        <PageTitle
          title="Integrations"
          subtitle="Connect your email marketing platform and carrier accounts."
        />

        {/* @container sizes need an s-query-container above the grid. */}
        <s-query-container>
          <s-grid
            gridTemplateColumns="@container (inline-size > 760px) 200px 1fr, 1fr"
            gap="large"
            alignItems="start"
          >
            <s-stack gap="base">
              <s-stack gap="small-300">
                <s-text color="subdued" type="strong">
                  Categories
                </s-text>
                {(["All", ...CATEGORIES] as const).map((c) => (
                  <s-clickable
                    key={c}
                    onClick={() => setCategory(c)}
                    paddingBlock="small-200"
                    paddingInline="small"
                    borderRadius="base"
                    background={category === c ? "strong" : "transparent"}
                    accessibilityLabel={`Show ${c}`}
                  >
                    <s-text type={category === c ? "strong" : "generic"}>
                      {c}
                    </s-text>
                  </s-clickable>
                ))}
              </s-stack>
              <s-box padding="small" background="subdued" borderRadius="base">
                <s-text color="subdued">
                  <s-text type="strong">{connected.length}</s-text> Connected ·{" "}
                  <s-text type="strong">{INTEGRATIONS.length}</s-text> Total
                </s-text>
              </s-box>
            </s-stack>

            <s-stack gap="base">
              <s-search-field
                label="Search integrations"
                labelAccessibilityVisibility="exclusive"
                placeholder="Search integrations..."
                value={query}
                onInput={(e) => setQuery(e.currentTarget.value)}
              />

              {list.length ? (
                <s-query-container>
                  <s-grid
                    gridTemplateColumns="@container (inline-size > 560px) 1fr 1fr, 1fr"
                    gap="base"
                  >
                    {list.map((i) => (
                      <IntegrationCard
                        key={i.key}
                        item={i}
                        connected={connected.includes(i.key)}
                      />
                    ))}
                  </s-grid>
                </s-query-container>
              ) : (
                <s-section>
                  <EmptyState
                    icon="search"
                    heading="No integrations found"
                    text="Try another name or category."
                  />
                </s-section>
              )}
            </s-stack>
          </s-grid>
        </s-query-container>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
