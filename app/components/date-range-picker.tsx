import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  DEFAULT_RANGE,
  LAST_QUICK,
  LAST_UNITS,
  PERIOD_TO_DATE,
  holidayYears,
  longDay,
  parseLast,
  presetRange,
  recentQuarters,
  type LastUnit,
} from "../lib/date-range";

/**
 * Date selector like Shopify Analytics: a grey pill with the range name opens a
 * panel with grouped options on the left (Today, Yesterday · Last, Period to date ·
 * Black Friday, Cyber Monday, Quarters · Custom range), start/end fields and a
 * two-month calendar on the right, and Cancel / Apply.
 * Writes ?range=<key> or ?from=&to= (custom).
 */
type Mode = "today" | "yesterday" | "last" | "ptd" | "black_friday" | "cyber_monday" | "quarters" | "custom";
type Draft = { key: string; from: string; to: string };

const SIDEBAR: Array<Array<{ mode: Mode; label: string }>> = [
  [
    { mode: "today", label: "Today" },
    { mode: "yesterday", label: "Yesterday" },
  ],
  [
    { mode: "last", label: "Last" },
    { mode: "ptd", label: "Period to date" },
  ],
  [
    { mode: "black_friday", label: "Black Friday" },
    { mode: "cyber_monday", label: "Cyber Monday" },
    { mode: "quarters", label: "Quarters" },
  ],
  [{ mode: "custom", label: "Custom range" }],
];

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthStart = (s: string) => new Date(`${s.slice(0, 7)}-01T00:00:00Z`);
const addMonths = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));

function modeOf(key: string): Mode {
  if (key === "today" || key === "yesterday") return key;
  if (key.startsWith("last_")) return "last";
  if (key.endsWith("_to_date")) return "ptd";
  if (key.startsWith("black_friday_")) return "black_friday";
  if (key.startsWith("cyber_monday_")) return "cyber_monday";
  if (/^q[1-4]_/.test(key)) return "quarters";
  return "custom";
}

/** Reads "11 December 2026", "Dec 11 2026" or "2026-12-11". */
function parseTyped(text: string): string | null {
  const t = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? null : t;
  const ms = Date.parse(`${t} 12:00 UTC`);
  return Number.isNaN(ms) ? null : iso(new Date(ms));
}

const CSS = `
.dp-trigger{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 10px 0 8px;border:0;border-radius:9999px;background:#ebebeb;color:#303030;font:inherit;font-weight:550;cursor:pointer}
.dp-trigger:hover{background:#e3e3e3}
.dp-trigger:focus-visible,.dp-item:focus-visible,.dp-day:focus-visible,.dp-btn:focus-visible,.dp-chip:focus-visible,.dp-nav:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.dp-panel{position:absolute;top:calc(100% + 6px);left:0;z-index:520;display:flex;background:#fff;border-radius:16px;box-shadow:0 0 0 1px rgba(26,26,26,.08),0 8px 24px rgba(26,26,26,.16);overflow:hidden;max-width:calc(100vw - 32px)}
.dp-side{width:200px;flex:none;background:#f7f7f7;padding:8px;border-right:1px solid #ebebeb;display:flex;flex-direction:column}
.dp-group{display:flex;flex-direction:column;gap:2px;padding:6px 0;border-bottom:1px solid #e3e3e3}
.dp-group:last-child{border-bottom:0}
.dp-item{all:unset;box-sizing:border-box;padding:7px 12px;border-radius:8px;color:#303030;cursor:pointer}
.dp-item:hover{background:#efefef}
.dp-item[aria-pressed="true"]{background:#e3e3e3;font-weight:650}
.dp-main{display:flex;flex-direction:column;min-width:0}
.dp-body{padding:16px 16px 8px}
.dp-fields{display:flex;align-items:center;gap:10px}
.dp-field{flex:1;min-width:0;height:36px;padding:0 12px;border:1px solid #c9c9c9;border-radius:10px;font:inherit;color:#303030;background:#fff}
.dp-field:focus{outline:2px solid #005bd3;outline-offset:-1px;border-color:transparent}
.dp-sub{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:12px}
.dp-chip{all:unset;box-sizing:border-box;padding:5px 10px;border-radius:8px;background:#f1f1f1;color:#303030;cursor:pointer}
.dp-chip:hover{background:#e3e3e3}
.dp-chip[aria-pressed="true"]{background:#303030;color:#fff}
.dp-num{width:64px;height:32px;padding:0 8px;border:1px solid #c9c9c9;border-radius:8px;font:inherit}
.dp-select{height:32px;padding:0 8px;border:1px solid #c9c9c9;border-radius:8px;font:inherit;background:#fff}
.dp-cals{display:flex;gap:0;margin-top:12px}
.dp-cal{padding:0 8px;width:252px}
.dp-cal+.dp-cal{border-left:1px solid #e3e3e3}
.dp-head{display:flex;align-items:center;justify-content:space-between;height:32px;margin-bottom:6px;font-weight:650}
.dp-nav{all:unset;width:28px;height:28px;display:grid;place-items:center;border-radius:8px;cursor:pointer;color:#4a4a4a}
.dp-nav:hover{background:#f1f1f1}
.dp-grid{display:grid;grid-template-columns:repeat(7,36px);row-gap:2px}
.dp-wd{height:28px;display:grid;place-items:center;font-size:12px;color:#616161}
.dp-day{all:unset;box-sizing:border-box;height:36px;display:grid;place-items:center;border-radius:8px;cursor:pointer;color:#303030}
.dp-day:hover:not([disabled]){background:#f1f1f1}
.dp-day[disabled]{color:#b5b5b5;cursor:default}
.dp-day.in{background:#f1f1f1;border-radius:0}
.dp-day.end{background:#303030;color:#fff;font-weight:650}
.dp-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid #ebebeb}
.dp-btn{all:unset;box-sizing:border-box;height:32px;padding:0 14px;display:inline-flex;align-items:center;border-radius:9999px;background:#ebebeb;color:#303030;font-weight:550;cursor:pointer}
.dp-btn:hover{background:#e3e3e3}
.dp-btn.primary{background:#303030;color:#fff}
.dp-btn.primary[disabled]{background:#ebebeb;color:#b5b5b5;cursor:default}
@media (max-width:760px){.dp-panel{flex-direction:column}.dp-side{width:auto;border-right:0;border-bottom:1px solid #ebebeb}.dp-group{flex-direction:row;flex-wrap:wrap}.dp-cal+.dp-cal{display:none}}
`;

export function DateRangePicker({
  id = "date-range",
  range,
  align = "start",
}: {
  id?: string;
  range: { key: string; from: string; to: string; label: string };
  /** "end" opens the panel leftwards, for a picker on the right edge. */
  align?: "start" | "end";
}) {
  const [params, setParams] = useSearchParams();
  const today = iso(new Date());
  const current: Draft = { key: range.key, from: range.from, to: range.to };
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(current);
  const [mode, setMode] = useState<Mode>(modeOf(range.key));
  const [view, setView] = useState(() => monthStart(range.to));
  const [picking, setPicking] = useState(false);
  const [typed, setTyped] = useState({ from: longDay(range.from), to: longDay(range.to) });
  const last = parseLast(draft.key) ?? { n: 30, unit: "days" as LastUnit };
  const [lastN, setLastN] = useState(String(last.n));
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Keep the panel inside the window: open rightwards if it fits, else leftwards, else slide it in.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const root = rootRef.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (!root || !panel) return;
      const width = panel.offsetWidth;
      const margin = 16;
      const max = window.innerWidth - margin;
      const prefer = align === "end" ? root.right - width : root.left;
      const fallback = align === "end" ? root.left : root.right - width;
      const fits = (x: number) => x >= margin && x + width <= max;
      const x = fits(prefer) ? prefer : fits(fallback) ? fallback : Math.max(margin, Math.min(prefer, max - width));
      panel.style.left = `${x - root.left}px`;
      panel.style.visibility = "visible";
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, align]);

  const bfYears = useMemo(() => holidayYears("black_friday"), []);
  const cmYears = useMemo(() => holidayYears("cyber_monday"), []);
  const quarters = useMemo(() => recentQuarters(), []);

  const reset = () => {
    setDraft(current);
    setMode(modeOf(range.key));
    setView(monthStart(range.to));
    setTyped({ from: longDay(range.from), to: longDay(range.to) });
    setLastN(String(parseLast(range.key)?.n ?? 30));
    setPicking(false);
  };

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const show = (d: Draft) => {
    setDraft(d);
    setTyped({ from: longDay(d.from), to: longDay(d.to) });
    setView(monthStart(d.to));
  };
  const pickKey = (key: string) => {
    const r = presetRange(key);
    if (r) show({ key, from: iso(r.from), to: iso(r.to) });
  };
  const setCustom = (from: string, to: string) => {
    const [a, b] = from <= to ? [from, to] : [to, from];
    const clamp = (s: string) => (s > today ? today : s);
    setMode("custom");
    setDraft({ key: "custom", from: clamp(a), to: clamp(b) });
    setTyped({ from: longDay(clamp(a)), to: longDay(clamp(b)) });
  };

  const chooseMode = (m: Mode) => {
    setMode(m);
    setPicking(false);
    if (m === "today" || m === "yesterday") pickKey(m);
    else if (m === "last") pickKey(`last_${Number(lastN) || 30}_${last.unit}`);
    else if (m === "ptd") pickKey(draft.key.endsWith("_to_date") ? draft.key : "month_to_date");
    else if (m === "black_friday") pickKey(`black_friday_${bfYears[0]}`);
    else if (m === "cyber_monday") pickKey(`cyber_monday_${cmYears[0]}`);
    else if (m === "quarters") pickKey(quarters[0].key);
  };

  const clickDay = (day: string) => {
    if (!picking) {
      setCustom(day, day);
      setPicking(true);
    } else {
      setCustom(draft.from, day);
      setPicking(false);
    }
  };

  const changed = draft.key !== current.key || draft.from !== current.from || draft.to !== current.to;
  const apply = () => {
    const p = new URLSearchParams(params);
    p.delete("range");
    p.delete("from");
    p.delete("to");
    if (draft.key === "custom") {
      p.set("from", draft.from);
      p.set("to", draft.to);
    } else if (draft.key !== DEFAULT_RANGE) {
      p.set("range", draft.key);
    }
    setParams(p, { replace: true });
    setOpen(false);
  };

  const months = [addMonths(view, -1), view];
  const canNext = iso(addMonths(view, 1)) <= today;

  return (
    <div ref={rootRef} style={{ position: "relative", display: "inline-block" }}>
      <style>{CSS}</style>
      <button
        type="button"
        className="dp-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          if (!open) reset();
          setOpen((o) => !o);
        }}
      >
        <s-icon type="calendar" />
        <span>{range.label}</span>
        <s-icon type="chevron-down" size="small" />
      </button>

      {open ? (
        <div className="dp-panel" id={id} ref={panelRef} style={{ left: 0, visibility: "hidden" }} role="dialog" aria-label="Date range">
          <div className="dp-side">
            {SIDEBAR.map((group, i) => (
              <div className="dp-group" key={i}>
                {group.map((item) => (
                  <button
                    type="button"
                    key={item.mode}
                    className="dp-item"
                    aria-pressed={mode === item.mode}
                    onClick={() => chooseMode(item.mode)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
          </div>

          <div className="dp-main">
            <div className="dp-body">
              <div className="dp-fields">
                <input
                  className="dp-field"
                  aria-label="Start date"
                  value={typed.from}
                  onChange={(e) => setTyped((t) => ({ ...t, from: e.target.value }))}
                  onBlur={() => {
                    const d = parseTyped(typed.from);
                    if (d) setCustom(d, draft.to);
                    else setTyped((t) => ({ ...t, from: longDay(draft.from) }));
                  }}
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                />
                <s-icon type="arrow-right" />
                <input
                  className="dp-field"
                  aria-label="End date"
                  value={typed.to}
                  onChange={(e) => setTyped((t) => ({ ...t, to: e.target.value }))}
                  onBlur={() => {
                    const d = parseTyped(typed.to);
                    if (d) setCustom(draft.from, d);
                    else setTyped((t) => ({ ...t, to: longDay(draft.to) }));
                  }}
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                />
              </div>

              {mode === "last" ? (
                <div className="dp-sub">
                  <span>Last</span>
                  <input
                    className="dp-num"
                    type="number"
                    min={1}
                    max={999}
                    aria-label="Number"
                    value={lastN}
                    onChange={(e) => {
                      setLastN(e.target.value);
                      const n = Math.floor(Number(e.target.value));
                      if (n >= 1 && n <= 999) pickKey(`last_${n}_${last.unit}`);
                    }}
                  />
                  <select
                    className="dp-select"
                    aria-label="Unit"
                    value={last.unit}
                    onChange={(e) => pickKey(`last_${Number(lastN) || 30}_${e.target.value}`)}
                  >
                    {LAST_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                  <span style={{ width: "100%" }} />
                  {LAST_QUICK.map((q) => (
                    <button
                      type="button"
                      key={q.key}
                      className="dp-chip"
                      aria-pressed={draft.key === q.key}
                      onClick={() => {
                        pickKey(q.key);
                        const p = parseLast(q.key);
                        if (p) setLastN(String(p.n));
                      }}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              ) : null}

              {mode === "ptd" || mode === "black_friday" || mode === "cyber_monday" || mode === "quarters" ? (
                <div className="dp-sub">
                  {(mode === "ptd"
                    ? PERIOD_TO_DATE.map((p) => ({ key: p.key as string, label: p.label as string }))
                    : mode === "quarters"
                      ? quarters
                      : (mode === "black_friday" ? bfYears : cmYears).map((y) => ({ key: `${mode}_${y}`, label: String(y) }))
                  ).map((o) => (
                    <button type="button" key={o.key} className="dp-chip" aria-pressed={draft.key === o.key} onClick={() => pickKey(o.key)}>
                      {o.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="dp-cals">
                {months.map((m, i) => (
                  <Month
                    key={iso(m)}
                    month={m}
                    from={draft.from}
                    to={draft.to}
                    today={today}
                    onPrev={i === 0 ? () => setView(addMonths(view, -1)) : undefined}
                    onNext={i === 1 && canNext ? () => setView(addMonths(view, 1)) : undefined}
                    onPick={clickDay}
                  />
                ))}
              </div>
            </div>

            <div className="dp-foot">
              <button type="button" className="dp-btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button" className="dp-btn primary" disabled={!changed} onClick={apply}>
                Apply
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Month({
  month,
  from,
  to,
  today,
  onPrev,
  onNext,
  onPick,
}: {
  month: Date;
  from: string;
  to: string;
  today: string;
  onPrev?: () => void;
  onNext?: () => void;
  onPick: (day: string) => void;
}) {
  const y = month.getUTCFullYear();
  const m = month.getUTCMonth();
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7; // Monday first
  const title = month.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className="dp-cal">
      <div className="dp-head">
        {onPrev ? (
          <button type="button" className="dp-nav" aria-label="Previous month" onClick={onPrev}>
            <s-icon type="chevron-left" />
          </button>
        ) : (
          <span style={{ width: 28 }} />
        )}
        <span>{title}</span>
        {onNext ? (
          <button type="button" className="dp-nav" aria-label="Next month" onClick={onNext}>
            <s-icon type="chevron-right" />
          </button>
        ) : (
          <span style={{ width: 28 }} />
        )}
      </div>
      <div className="dp-grid" role="grid" aria-label={title}>
        {WEEKDAYS.map((w) => (
          <span key={w} className="dp-wd">
            {w}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`b${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const day = iso(new Date(Date.UTC(y, m, i + 1)));
          const end = day === from || day === to;
          const inside = day > from && day < to;
          return (
            <button
              type="button"
              key={day}
              className={`dp-day${end ? " end" : inside ? " in" : ""}`}
              disabled={day > today}
              aria-label={longDay(day)}
              aria-pressed={end || inside}
              onClick={() => onPick(day)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}
