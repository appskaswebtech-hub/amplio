/** Building blocks for the Settings pages (cards and row links like the reference). */

export const SETTINGS_STYLE = `
.pp-set-h1 { margin:0 0 4px; font-size:1.0625rem; line-height:1.75rem; font-weight:650; }
.pp-row { display:flex; align-items:center; gap:12px; padding:12px 14px; border:1px solid #e3e3e3; border-radius:10px; background:#fff; }
.pp-row-text { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:2px; }
.pp-row-text b { font-weight:600; font-size:13px; }
.pp-row-text span { color:#616161; font-size:12px; }
.pp-row-right { display:flex; align-items:center; gap:8px; color:#616161; font-size:12px; }
.pp-chiplist { display:flex; flex-wrap:wrap; gap:6px; }
.pp-inline-form { display:flex; gap:8px; align-items:flex-end; flex-wrap:wrap; }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .pp-row { background:transparent; border-color:#333; }
  :root:where(:not([data-theme="light"])) .pp-row-text span, :root:where(:not([data-theme="light"])) .pp-row-right { color:#a8a8a8; }
}
`;

/** Page heading inside the settings content column. */
export function SettingsHeading({ children }: { children: React.ReactNode }) {
  return <h1 className="pp-set-h1">{children}</h1>;
}

/** A white card with a bold heading and optional description. */
export function SettingsCard({
  heading,
  description,
  children,
}: {
  heading?: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <s-section>
      <s-stack gap="base">
        {heading || description ? (
          <s-stack gap="small-300">
            {heading ? <h2 className="app-section-heading">{heading}</h2> : null}
            {description ? <s-text color="subdued">{description}</s-text> : null}
          </s-stack>
        ) : null}
        {children}
      </s-stack>
    </s-section>
  );
}

/**
 * Bordered row: icon, title, description, and on the right either a value +
 * chevron (link), a pencil (edit), or custom content.
 */
export function SettingsRow({
  icon,
  title,
  text,
  href,
  onClick,
  commandFor,
  right,
  kind = "link",
}: {
  icon: string;
  title: string;
  text?: string;
  href?: string;
  onClick?: () => void;
  commandFor?: string;
  right?: React.ReactNode;
  kind?: "link" | "edit" | "static";
}) {
  const body = (
    <div className="pp-row">
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      <s-icon type={icon as any} />
      <div className="pp-row-text">
        <b>{title}</b>
        {text ? <span>{text}</span> : null}
      </div>
      <div className="pp-row-right">
        {right}
        {kind === "link" ? <s-icon type="chevron-right" /> : null}
      </div>
      {kind === "edit" ? (
        <s-button variant="tertiary" icon="edit" accessibilityLabel={`Edit ${title}`} onClick={onClick} commandFor={commandFor} />
      ) : null}
    </div>
  );
  if (kind === "link" && (href || onClick || commandFor)) {
    return (
      <s-clickable href={href} onClick={onClick} commandFor={commandFor} borderRadius="large" accessibilityLabel={title}>
        {body}
      </s-clickable>
    );
  }
  return body;
}
