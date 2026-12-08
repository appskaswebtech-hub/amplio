/** Building blocks for the Settings pages, made of Polaris components only. */

/** Page heading inside the settings content column. */
export function SettingsHeading({ children }: { children: React.ReactNode }) {
  return <s-heading>{children}</s-heading>;
}

/** A card with a heading and optional description. */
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
            {heading ? <s-heading>{heading}</s-heading> : null}
            {description ? <s-text color="subdued">{description}</s-text> : null}
          </s-stack>
        ) : null}
        {children}
      </s-stack>
    </s-section>
  );
}

/** Chips (or any small items) that wrap onto new lines. */
export function InlineList({ children }: { children: React.ReactNode }) {
  return (
    <s-stack direction="inline" gap="small-200">
      {children}
    </s-stack>
  );
}

/** Fields and a button side by side, aligned to the bottom of the fields. */
export function InlineForm({ children }: { children: React.ReactNode }) {
  return (
    <s-stack direction="inline" gap="small" alignItems="end">
      {children}
    </s-stack>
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
    <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      <s-icon type={icon as any} />
      <s-stack gap="none">
        <s-text type="strong">{title}</s-text>
        {text ? <s-text color="subdued">{text}</s-text> : null}
      </s-stack>
      <s-stack direction="inline" gap="small" alignItems="center">
        {right}
        {kind === "link" ? <s-icon type="chevron-right" /> : null}
        {kind === "edit" ? (
          <s-button variant="tertiary" icon="edit" accessibilityLabel={`Edit ${title}`} onClick={onClick} commandFor={commandFor} />
        ) : null}
      </s-stack>
    </s-grid>
  );
  if (kind === "link" && (href || onClick || commandFor)) {
    return (
      <s-clickable
        href={href}
        onClick={onClick}
        commandFor={commandFor}
        border="base"
        borderRadius="base"
        padding="small base"
        accessibilityLabel={title}
      >
        {body}
      </s-clickable>
    );
  }
  return (
    <s-box border="base" borderRadius="base" padding="small base">
      {body}
    </s-box>
  );
}
