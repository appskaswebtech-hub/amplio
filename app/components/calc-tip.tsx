import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * "How X is Calculated": hovering (or focusing) a metric's name shows how its number
 * is worked out: a short description, the formula in a grey box and the figures
 * behind it. The popover is drawn in document.body, so a card can't clip it.
 */
export interface Calc {
  /** Defaults to "How {title} is Calculated". */
  heading?: string;
  text: string;
  formula?: string;
  /** Label and value, under a line. */
  rows?: Array<[string, string]>;
}

const WIDTH = 272;
const GAP = 8; // between the name and the popover
const MARGIN = 8; // from the window's edges

/** The dotted line under a name that explains itself on hover (as in the reference). */
export const NAME_UNDERLINE_COLOR = "#8a8a8a";

const CSS = [
  `.calc-tip{position:fixed;z-index:1000;box-sizing:border-box;width:${WIDTH}px;max-width:calc(100vw - ${MARGIN * 2}px);padding:12px;border-radius:10px;background:#fff;color:#303030;box-shadow:0 0 0 1px rgba(0,0,0,.07),0 8px 24px -4px rgba(0,0,0,.2);font-family:var(--p-font-family-sans,Inter,-apple-system,BlinkMacSystemFont,"San Francisco","Segoe UI",Roboto,"Helvetica Neue",sans-serif);font-size:12px;line-height:16px;text-align:left;pointer-events:auto}`,
  `.calc-tip h3{margin:0 0 4px;font-size:13px;line-height:18px;font-weight:650;color:#303030}`,
  `.calc-tip p{margin:0;color:#616161}`,
  `.calc-tip .calc-formula{margin-top:10px;padding:8px 10px;border:1px solid #e3e3e3;border-radius:8px;background:#f7f7f7;color:#303030}`,
  `.calc-tip .calc-rows{display:grid;gap:4px;margin-top:10px;padding-top:8px;border-top:1px solid #e3e3e3}`,
  `.calc-tip .calc-row{display:flex;justify-content:space-between;gap:12px}`,
  `.calc-tip .calc-row span:first-child{color:#616161}`,
  `.calc-tip .calc-row span:last-child{color:#303030;font-variant-numeric:tabular-nums;white-space:nowrap}`,
  `.calc-trigger:focus-visible{border-radius:4px;box-shadow:0 0 0 2px #005bd3}`,
].join("");

/** A metric's name that shows its calculation on hover. `children` replaces the plain name. */
export function CalcLabel({ title, calc, children }: { title: string; calc: Calc; children?: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const show = () => {
    clearTimeout(timer.current);
    setOpen(true);
  };
  // A short delay, so the pointer can move from the name onto the popover.
  const hide = (delay = 120) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setOpen(false);
      setPos(null);
    }, delay);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  // Once drawn (hidden), centre it under the name inside the window, above it when it
  // doesn't fit below. It follows the name when the page scrolls (e.g. keyboard focus
  // scrolling the name into view) or the window resizes; Esc closes it.
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const place = () => {
      const t = trigger.current?.getBoundingClientRect();
      const c = card.current;
      if (!t || !c) return;
      const w = c.offsetWidth;
      const h = c.offsetHeight;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const left = Math.min(Math.max(t.left + t.width / 2 - w / 2, MARGIN), Math.max(MARGIN, vw - w - MARGIN));
      const below = t.bottom + GAP;
      const top = below + h > vh - MARGIN && t.top - GAP - h >= MARGIN ? t.top - GAP - h : below;
      setPos({ left, top });
    };
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      clearTimeout(timer.current);
      setOpen(false);
      setPos(null);
    };
    place();
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <span
        ref={trigger}
        className="calc-trigger"
        // Focusable, so keyboard users get the calculation too.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        aria-describedby={open ? id : undefined}
        // Only as wide as the name (a flex or grid parent would stretch it), so the
        // popover centres under the words and the dotted line spans just the name.
        style={{
          display: "inline-block",
          alignSelf: "flex-start",
          justifySelf: "start",
          maxWidth: "100%",
          borderBottom: `1px dotted ${NAME_UNDERLINE_COLOR}`,
          cursor: "default",
          outline: "none",
        }}
        onMouseEnter={show}
        onMouseLeave={() => hide()}
        onFocus={show}
        onBlur={() => hide(0)}
      >
        {children ?? <s-text>{title}</s-text>}
      </span>
      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={card}
              id={id}
              role="tooltip"
              className="calc-tip"
              style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0, visibility: "hidden" }}
              onMouseEnter={show}
              onMouseLeave={() => hide()}
            >
              <style>{CSS}</style>
              <h3>{calc.heading ?? `How ${title} is Calculated`}</h3>
              <p>{calc.text}</p>
              {calc.formula ? <div className="calc-formula">{calc.formula}</div> : null}
              {calc.rows?.length ? (
                <div className="calc-rows">
                  {calc.rows.map(([label, value]) => (
                    <div key={label} className="calc-row">
                      <span>{label}</span>
                      <span>{value}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
