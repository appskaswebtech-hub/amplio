import type { ReactNode } from "react";
import { PageTitle } from "./ui";

/**
 * The integration pages' layout (like the reference): the title with its status badge,
 * a Navigation card on the left (the chosen item as a dark pill) and the chosen part
 * on the right. Used by Integrations → Klaviyo and → Slack.
 */
export function IntegrationLayout<T extends string>({
  title,
  badge,
  tabs,
  tab,
  onTab,
  children,
}: {
  title: string;
  badge: ReactNode;
  tabs: { id: T; label: string }[];
  tab: T;
  onTab: (tab: T) => void;
  children: ReactNode;
}) {
  return (
    <s-stack gap="base">
      <style>{INTEGRATION_CSS}</style>
      <PageTitle title={title} badge={badge} />
      <div className="ig-grid">
        <s-section>
          <nav className="ig-nav" aria-label={title}>
            <p className="ig-nav-h">Navigation</p>
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className="ig-item"
                aria-current={tab === t.id ? "page" : undefined}
                onClick={() => onTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </s-section>
        <s-section>{children}</s-section>
      </div>
    </s-stack>
  );
}

/** A part's heading and its grey line, as in the reference. */
export function IntegrationHeading({ heading, text }: { heading: string; text: ReactNode }) {
  return (
    <s-stack gap="small-300">
      <s-heading>{heading}</s-heading>
      <s-text color="subdued">{text}</s-text>
    </s-stack>
  );
}

/** FAQ: every question open, with ▼ and a divider between them. */
export function FaqList({ items }: { items: { q: string; a: string }[] }) {
  return (
    <div className="ig-faq">
      {items.map((f) => (
        <details key={f.q} open>
          <summary>{f.q}</summary>
          <p>{f.a}</p>
        </details>
      ))}
    </div>
  );
}

/** Connected / Not connected, as the reference shows it. */
export function IntegrationBadge({ connected }: { connected: boolean }) {
  return (
    <s-badge tone={connected ? "success" : "warning"}>
      {connected ? "Connected" : "Not connected"}
    </s-badge>
  );
}

/** A card with a larger heading (and an optional badge) and its grey line, as on Clerk.io / Relewise. */
export function SectionCard({
  heading,
  badge,
  text,
  children,
}: {
  heading: string;
  badge?: ReactNode;
  text: ReactNode;
  children: ReactNode;
}) {
  return (
    <s-section>
      <s-stack gap="base">
        <div>
          <div className="ig-card-head">
            <h2 className="ig-card-h">{heading}</h2>
            {badge}
          </div>
          <p className="ig-card-text">{text}</p>
        </div>
        {children}
      </s-stack>
    </s-section>
  );
}

/** "How it works": what is sent and what Amplio still checks, as bullets. */
export function HowItWorksCard({ text, bullets }: { text: string; bullets: string[] }) {
  return (
    <SectionCard heading="How it works" text={text}>
      <ul className="ig-bullets">
        {bullets.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
    </SectionCard>
  );
}

/** Pickup-point changes: what the block does with this shipping system, and its switch. */
export function PickupPointCard({ text, blockOn }: { text: string; blockOn: boolean }) {
  return (
    <s-section>
      <s-stack gap="small">
        <s-stack gap="small-300">
          <s-heading>Pickup-point changes</s-heading>
          <s-paragraph>{text}</s-paragraph>
        </s-stack>
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-badge tone={blockOn ? "success" : "info"}>{blockOn ? "Block on" : "Block off"}</s-badge>
          <s-text>
            Switched on and off under <s-link href="/app/app-blocks/pickup">App blocks → Pickup Point Change</s-link>.
            Off by default for every store.
          </s-text>
        </s-stack>
      </s-stack>
    </s-section>
  );
}

export const INTEGRATION_CSS = `
.ig-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ig-card-h{margin:0;font-size:16px;line-height:24px;font-weight:650;color:#303030}
.ig-card-text{margin:2px 0 0;font-size:13px;line-height:20px;color:#616161}
.ig-bullets{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px}
.ig-bullets li{font-size:13px;line-height:20px;color:#303030}
.ig-bullets li::before{content:"\\2022";margin-right:6px}
.ig-help{margin:6px 0 0;font-size:13px;line-height:20px;color:#616161}
.ig-grid{display:grid;grid-template-columns:200px minmax(0,1fr);gap:16px;align-items:start}
@media (max-width:760px){.ig-grid{grid-template-columns:minmax(0,1fr)}}
.ig-nav{display:flex;flex-direction:column;gap:4px}
.ig-nav-h{margin:0 0 6px;font-size:13px;line-height:20px;font-weight:650;color:#303030}
.ig-item{all:unset;box-sizing:border-box;display:block;padding:6px 10px;border-radius:8px;font-family:inherit;font-size:13px;line-height:20px;color:#303030;cursor:pointer}
.ig-item:hover{background:#f1f1f1}
.ig-item[aria-current="page"]{background:#303030;color:#fff;font-weight:650}
.ig-item:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.ig-faq details{padding:12px 0;border-bottom:1px solid #e3e3e3}
.ig-faq details:last-child{border-bottom:0;padding-bottom:0}
.ig-faq summary{list-style:none;display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;font-weight:650;color:#303030;cursor:pointer}
.ig-faq summary::-webkit-details-marker{display:none}
.ig-faq summary::before{content:"\\25B6";font-size:9px;transition:transform .15s}
.ig-faq details[open] summary::before{transform:rotate(90deg)}
.ig-faq p{margin:6px 0 0 17px;font-size:13px;line-height:20px;color:#616161}
`;
