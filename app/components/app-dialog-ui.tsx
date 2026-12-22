import type { ReactNode } from "react";

/**
 * The app's own popup (styles in DIALOG_CSS, app-dialog.ts): the heading with a round ✕
 * (grey circle on hover), the padded body, then the footer buttons above a divider.
 * Open it with `showModal()` (the editor's `open(id)`); a click on the backdrop, Esc
 * (built into <dialog>) or the ✕ closes it, and `onClose` runs whichever way it closed.
 */
export function AppDialog({
  id,
  heading,
  footer,
  onClose,
  children,
}: {
  id: string;
  heading: ReactNode;
  footer?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
}) {
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      id={id}
      className="ap-dialog"
      aria-labelledby={`${id}-heading`}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
      onClose={onClose}
    >
      <div className="ap-head">
        <h2 id={`${id}-heading`} className="ap-heading">
          {heading}
        </h2>
        <button
          type="button"
          className="ap-close"
          aria-label="Close"
          onClick={(e) => e.currentTarget.closest("dialog")?.close()}
        >
          <s-icon type="x" />
        </button>
      </div>
      <div className="ap-body">
        <div className="ap-pad">{children}</div>
      </div>
      {footer ? <div className="ap-foot ap-ruled">{footer}</div> : null}
    </dialog>
  );
}
