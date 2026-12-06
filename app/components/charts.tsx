import { useEffect, useMemo, useRef, useState } from "react";

/**
 * Dependency-free SVG area chart for the admin. One series (the section
 * heading names it, so no legend box), recessive grid, 2px line, hover and
 * keyboard tooltip. Every value is also available in a table on the page.
 */

export interface Point {
  label: string; // YYYY-MM-DD
  value: number;
}

const PAD = { top: 16, right: 16, bottom: 28, left: 64 };

const STYLE = `
.pp-chart { --series-1:#303030; --fill:#303030; --grid:#ebebeb; --axis-text:#616161; --tip-bg:#ffffff; --tip-text:#303030; --surface:#ffffff;
  position:relative; font: 12px/1.3 -apple-system, BlinkMacSystemFont, "San Francisco", "Segoe UI", Roboto, sans-serif; }
.pp-chart.green { --series-1:#008a17; --fill:#008a17; }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .pp-chart.green { --series-1:#0aac23; --fill:#0aac23; }
  :root:where(:not([data-theme="light"])) .pp-chart { --series-1:#e3e3e3; --fill:#e3e3e3; --grid:#333333; --axis-text:#a8a8a8; --tip-bg:#262626; --tip-text:#efefef; --surface:#1a1a1a; }
}
.pp-chart svg { display:block; overflow:visible; }
.pp-chart text { fill: var(--axis-text); font-variant-numeric: tabular-nums; }
.pp-chart .hit { fill: transparent; outline: none; }
.pp-chart .hit:focus-visible { stroke: var(--series-1); stroke-width: 2; }
.pp-tip { position:absolute; pointer-events:none; background:var(--tip-bg); color:var(--tip-text); border-radius:8px;
  padding:6px 10px; box-shadow:0 4px 12px rgba(0,0,0,.15); white-space:nowrap; transform:translate(-50%, calc(-100% - 12px)); }
.pp-tip strong { display:block; font-size:13px; font-variant-numeric: tabular-nums; }
.pp-tip span { opacity:.75; }
`;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

/** 0 plus three "nice" gridlines. */
function niceTicks(max: number) {
  if (max <= 0) return [0, 1, 2, 3];
  const raw = max / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  return [0, step, step * 2, step * 3];
}

/**
 * Smooth path through the points that never overshoots (monotone cubic,
 * Fritsch–Carlson), so a smooth line still shows the true peaks and zeros.
 */
export function smoothPath(pts: [number, number][]) {
  const n = pts.length;
  if (n === 0) return "";
  if (n < 3) return pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const dx: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    m.push((pts[i + 1][1] - pts[i][1]) / (dx[i] || 1));
  }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
    if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], h = dx[i] / 3;
    d += `C${(x0 + h).toFixed(1)},${(y0 + t[i] * h).toFixed(1)} ${(x1 - h).toFixed(1)},${(y1 - t[i + 1] * h).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

export const shortDate = (s: string) => {
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? s
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
};

const compact = (n: number) =>
  new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);

export function AreaChart({
  data,
  format,
  axisFormat = compact,
  label,
  height: HEIGHT = 240,
  tone = "ink",
  peakLabel = true,
}: {
  data: Point[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  label: string;
  /** Plot height in px (smaller for cards). */
  height?: number;
  /** "green" for good-direction rates, otherwise the neutral ink line. */
  tone?: "ink" | "green";
  /** Write the peak value above the highest point. */
  peakLabel?: boolean;
}) {
  const { ref, width } = useWidth();
  const [active, setActive] = useState<number | null>(null);

  const { ticks, x, y, step } = useMemo(() => {
    const ticks = niceTicks(Math.max(0, ...data.map((d) => d.value)));
    const top = ticks[ticks.length - 1];
    const innerW = width - PAD.left - PAD.right;
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const step = innerW / Math.max(1, data.length - 1);
    return {
      ticks,
      step,
      x: (i: number) => PAD.left + step * i,
      y: (v: number) => PAD.top + innerH - (v / top) * innerH,
    };
  }, [data, width, HEIGHT]);

  const baseline = y(0);
  const last = data.length - 1;
  const line = smoothPath(data.map((d, i) => [x(i), y(d.value)]));
  const area = data.length ? `${line}L${x(last)},${baseline}L${x(0)},${baseline}Z` : "";
  const labelEvery = Math.ceil(data.length / Math.max(2, Math.floor(width / 90)));
  const peak = data.reduce((best, d, i) => (d.value > (data[best]?.value ?? -1) ? i : best), 0);
  const marker = active ?? (data[peak]?.value ? peak : null);

  return (
    <div className={tone === "green" ? "pp-chart green" : "pp-chart"} ref={ref}>
      <style>{STYLE}</style>
      <svg width={width} height={HEIGHT} role="img" aria-label={label} onPointerLeave={() => setActive(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
              {axisFormat(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) =>
          i % labelEvery === 0 || i === last ? (
            <text
              key={d.label}
              x={x(i)}
              y={HEIGHT - 8}
              textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"}
            >
              {shortDate(d.label)}
            </text>
          ) : null,
        )}

        <path d={area} fill="var(--fill)" opacity={0.06} />
        {active !== null ? (
          <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={baseline} stroke="var(--axis-text)" strokeWidth={1} strokeDasharray="3 3" />
        ) : null}
        <path d={line} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {marker !== null && data[marker] ? (
          <>
            <circle cx={x(marker)} cy={y(data[marker].value)} r={4.5} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />
            {active === null && peakLabel ? (
              <text x={x(marker)} y={y(data[marker].value) - 10} textAnchor={marker > last * 0.85 ? "end" : marker < last * 0.15 ? "start" : "middle"}>
                {format(data[marker].value)}
              </text>
            ) : null}
          </>
        ) : null}

        {data.map((d, i) => (
          <rect
            key={`hit-${d.label}`}
            className="hit"
            x={x(i) - step / 2}
            y={PAD.top}
            width={Math.max(step, 8)}
            height={baseline - PAD.top}
            tabIndex={0}
            aria-label={`${shortDate(d.label)}: ${format(d.value)}`}
            onPointerMove={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
          />
        ))}
      </svg>

      {active !== null && data[active] ? (
        <div className="pp-tip" style={{ left: Math.min(Math.max(x(active), 70), width - 70), top: y(data[active].value) }}>
          <strong>{format(data[active].value)}</strong>
          <span>{shortDate(data[active].label)}</span>
        </div>
      ) : null}
    </div>
  );
}

/** Tiny trend line for KPI tiles. Decorative: the number next to it is the data. */
export function Sparkline({ data, width = 110, height = 36 }: { data: number[]; width?: number; height?: number }) {
  const max = Math.max(0, ...data);
  const pts: [number, number][] = data.map((v, i) => [
    (i / Math.max(1, data.length - 1)) * width,
    height - 2 - (max ? (v / max) * (height - 4) : 0),
  ]);
  const line = smoothPath(pts);
  return (
    <svg className="pp-spark" width={width} height={height} aria-hidden="true" style={{ display: "block", overflow: "visible" }}>
      {data.length ? <path d={`${line}L${width},${height}L0,${height}Z`} fill="currentColor" opacity={0.06} /> : null}
      <path d={line} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}

export interface Series {
  key: string;
  label: string;
  values: number[];
}

const MULTI_STYLE = `
.pp-multi { --s1:#257de0; --s2:#00b894; --grid:#ebebeb; --axis-text:#616161; --tip-bg:#ffffff; --tip-text:#303030; --surface:#ffffff;
  position:relative; font: 12px/1.3 -apple-system, BlinkMacSystemFont, "San Francisco", "Segoe UI", Roboto, sans-serif; }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .pp-multi { --s1:#338ced; --s2:#00a888; --grid:#333333; --axis-text:#a8a8a8; --tip-bg:#262626; --tip-text:#efefef; --surface:#1a1a1a; }
}
.pp-multi svg { display:block; overflow:visible; }
.pp-multi text { fill: var(--axis-text); font-variant-numeric: tabular-nums; }
.pp-multi .hit { fill: transparent; outline: none; }
.pp-multi .hit:focus-visible { stroke: var(--axis-text); stroke-width: 1; }
.pp-mtip { position:absolute; pointer-events:none; background:var(--tip-bg); color:var(--tip-text); border-radius:8px; min-width:160px;
  padding:8px 10px; box-shadow:0 4px 12px rgba(0,0,0,.15); transform:translate(12px, -50%); }
.pp-mtip.left { transform:translate(calc(-100% - 12px), -50%); }
.pp-mtip-h { opacity:.75; margin-bottom:6px; }
.pp-mtip-row { display:flex; align-items:center; gap:8px; justify-content:space-between; margin-top:2px; }
.pp-mtip-row strong { font-variant-numeric: tabular-nums; }
.pp-key { display:inline-block; width:14px; height:2px; border-radius:1px; vertical-align:middle; }
.pp-legend { display:flex; justify-content:center; gap:16px; margin-top:8px; color:var(--axis-text); }
`;

/**
 * Two-to-three series area chart on one axis, with legend + crosshair tooltip
 * listing every series. Colors come from the validated palette (slot 1, slot 3).
 */
export function MultiAreaChart({
  labels,
  series,
  format,
  axisFormat = compact,
  label,
}: {
  labels: string[];
  series: Series[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  label: string;
}) {
  const { ref, width } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const colors = ["var(--s1)", "var(--s2)"];
  const HEIGHT = 240;

  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const innerW = width - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const step = innerW / Math.max(1, labels.length - 1);
  const x = (i: number) => PAD.left + step * i;
  const y = (v: number) => PAD.top + innerH - (v / top) * innerH;
  const baseline = y(0);
  const last = labels.length - 1;
  const labelEvery = Math.ceil(labels.length / Math.max(2, Math.floor(width / 90)));

  return (
    <div className="pp-multi" ref={ref}>
      <style>{MULTI_STYLE}</style>
      <svg width={width} height={HEIGHT} role="img" aria-label={label} onPointerLeave={() => setActive(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
              {axisFormat(t)}
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          i % labelEvery === 0 || i === last ? (
            <text key={l} x={x(i)} y={HEIGHT - 8} textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"}>
              {shortDate(l)}
            </text>
          ) : null,
        )}
        {active !== null ? (
          <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={baseline} stroke="var(--axis-text)" strokeWidth={1} opacity={0.5} />
        ) : null}
        {series.map((s, si) => {
          const line = smoothPath(s.values.map((v, i) => [x(i), y(v)]));
          return (
            <g key={s.key}>
              {s.values.some((v) => v > 0) ? (
                <path d={`${line}L${x(last)},${baseline}L${x(0)},${baseline}Z`} fill={colors[si]} opacity={0.18} />
              ) : null}
              <path d={line} fill="none" stroke={colors[si]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {active !== null ? (
                <circle cx={x(active)} cy={y(s.values[active] ?? 0)} r={4} fill={colors[si]} stroke="var(--surface)" strokeWidth={2} />
              ) : null}
            </g>
          );
        })}
        {labels.map((l, i) => (
          <rect
            key={`hit-${l}`}
            className="hit"
            x={x(i) - step / 2}
            y={PAD.top}
            width={Math.max(step, 8)}
            height={baseline - PAD.top}
            tabIndex={0}
            aria-label={`${shortDate(l)}: ${series.map((s) => `${s.label} ${format(s.values[i] ?? 0)}`).join(", ")}`}
            onPointerMove={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
          />
        ))}
      </svg>

      {active !== null ? (
        <div
          className={`pp-mtip${x(active) > width * 0.7 ? " left" : ""}`}
          style={{ left: x(active), top: PAD.top + innerH / 2 }}
        >
          <div className="pp-mtip-h">{shortDate(labels[active])}</div>
          {series.map((s, si) => (
            <div className="pp-mtip-row" key={s.key}>
              <span>
                <span className="pp-key" style={{ background: colors[si] }} /> {s.label}
              </span>
              <strong>{format(s.values[active] ?? 0)}</strong>
            </div>
          ))}
        </div>
      ) : null}

      <div className="pp-legend">
        {series.map((s, si) => (
          <span key={s.key}>
            <span className="pp-key" style={{ background: colors[si] }} /> {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export interface Slice {
  key: string;
  label: string;
  value: number;
  /** CSS color (a palette slot). */
  color: string;
}

const DONUT_STYLE = `
.pp-donut { position:relative; display:inline-block; }
.pp-donut svg { display:block; }
.pp-donut .seg { outline:none; cursor:default; transition:opacity 120ms; }
.pp-donut .seg:focus-visible { stroke:#303030; stroke-width:2; }
.pp-donut-center { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; flex-direction:column;
  font-variant-numeric:tabular-nums; pointer-events:none; text-align:center; }
.pp-donut-center strong { font-size:16px; font-weight:650; }
.pp-donut-center span { font-size:12px; opacity:.7; }
`;

/**
 * Ring chart for parts of a whole. Only non-zero slices are drawn, with a 2px
 * surface gap between them. The total (or the hovered slice) sits in the hole;
 * the legend next to it always carries name + count, so identity is never
 * color alone.
 */
export function Donut({
  slices,
  size = 220,
  label,
  active,
  onActive,
}: {
  slices: Slice[];
  size?: number;
  label: string;
  active: string | null;
  onActive: (key: string | null) => void;
}) {
  const shown = slices.filter((s) => s.value > 0);
  const total = shown.reduce((n, s) => n + s.value, 0);
  const stroke = Math.round(size * 0.1);
  const r = size / 2 - stroke / 2 - 2;
  const circ = 2 * Math.PI * r;
  const gap = shown.length > 1 ? 2 : 0;
  // Start of each slice along the ring.
  const starts = shown.map((_, i) => shown.slice(0, i).reduce((n, s) => n + (s.value / total) * circ, 0));
  const hovered = shown.find((s) => s.key === active);

  return (
    <div className="pp-donut" style={{ width: size, height: size }}>
      <style>{DONUT_STYLE}</style>
      <svg width={size} height={size} role="img" aria-label={label}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#ebebeb" strokeWidth={stroke} />
        {shown.map((s, i) => {
          const len = (s.value / total) * circ;
          return (
            <circle
              key={s.key}
              className="seg"
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth={stroke}
              strokeDasharray={`${Math.max(0, len - gap)} ${circ}`}
              strokeDashoffset={-starts[i]}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              opacity={active && active !== s.key ? 0.35 : 1}
              tabIndex={0}
              aria-label={`${s.label}: ${s.value}`}
              onPointerEnter={() => onActive(s.key)}
              onPointerLeave={() => onActive(null)}
              onFocus={() => onActive(s.key)}
              onBlur={() => onActive(null)}
            />
          );
        })}
      </svg>
      <div className="pp-donut-center">
        <strong>{hovered ? hovered.value : total}</strong>
        {hovered ? <span>{hovered.label}</span> : null}
      </div>
    </div>
  );
}
