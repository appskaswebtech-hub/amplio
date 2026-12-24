import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { DonutChart, LineChart, SparkLineChart } from "@shopify/polaris-viz";
import { BRAND, SERIES } from "./theme";

/**
 * Charts use Polaris Viz, Shopify's official chart library (the one in Shopify
 * Analytics). These wrappers keep one small API for the routes: axis, tooltip
 * and legend all come from Polaris Viz. Charts measure the page, so they
 * render after hydration; the server sends an empty box of the same size.
 */

export interface Point {
  label: string; // YYYY-MM-DD
  value: number;
}

export interface Series {
  key: string;
  label: string;
  values: number[];
}

export interface Slice {
  key: string;
  label: string;
  value: number;
  /** Slice colour (fixed per entity, so a filter never repaints the others). */
  color?: string;
}

export const shortDate = (s: string) => {
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? s
    : d.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
};

const compact = (n: number) =>
  new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
const num = (v: string | number | null) => Number(v ?? 0);
/** Hourly chart keys look like "2026-12-16T14" (see chartBuckets in lib/date-range). */
const isHourly = (keys: string[]) =>
  keys.length > 0 && keys[0].length === 13 && keys[0][10] === "T";
const date = (v: string | number | null) => shortDate(String(v ?? ""));

const noop = () => () => {};
/** false on the server and during hydration, true in the browser after. */
const useHydrated = () =>
  useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );

/**
 * Filled area like the client's reference: an even, light #1F44D6 fill under the line,
 * instead of Polaris Viz's faint fading gradient. CSS `fill` overrides the SVG attribute.
 */
export const AREA_CSS = `.amplio-area path[mask^="url(#default-area-mask"]{fill:rgba(31,68,214,0.14);mask:none}`;

/** Fixed-size box the chart fills (Polaris Viz takes its parent's size). */
function Frame({
  height,
  width,
  label,
  filled = false,
  children,
}: {
  height: number;
  width?: number;
  label?: string;
  filled?: boolean;
  children: ReactNode;
}) {
  const ready = useHydrated();
  return (
    <div
      className={filled ? "amplio-area" : undefined}
      style={{ height, width: width ?? "100%" }}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      {ready ? children : null}
    </div>
  );
}

export function AreaChart({
  data,
  format,
  axisFormat = compact,
  label,
  height = 240,
}: {
  data: Point[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  label: string;
  height?: number;
  /** Kept for callers; every chart is the same blue now. */
  tone?: "ink" | "green";
  /** Unused with Polaris Viz (the tooltip shows every value). */
  peakLabel?: boolean;
}) {
  const keys = data.map((p) => p.label);
  const series = [{ key: "value", label, values: data.map((p) => p.value) }];
  // Hourly points ("YYYY-MM-DDTHH"): hover by hour, days on the axis.
  if (isHourly(keys))
    return (
      <HourlyAreaChart
        hours={keys}
        series={series}
        format={format}
        axisFormat={axisFormat}
        label={label}
        height={height}
        showLegend={false}
      />
    );
  // One point per day. The dates are drawn under the plot: in small cards
  // Polaris Viz's own date row could land on the line.
  return (
    <OwnAxisAreaChart
      keys={keys}
      ticks={keys.map((k, index) => ({ index, text: shortDate(k) }))}
      titleFormatter={date}
      series={series}
      format={format}
      axisFormat={axisFormat}
      label={label}
      height={height}
      showLegend={false}
    />
  );
}

/** Tiny trend line for KPI tiles. Decorative: the number next to it is the data. */
export function Sparkline({ data, width = 110, height = 36 }: { data: number[]; width?: number; height?: number }) {
  return (
    <Frame height={height} width={width}>
      <SparkLineChart
        data={[
          {
            data: data.map((value, key) => ({ key, value })),
            color: BRAND.blue,
            styleOverride: { line: { hasArea: true } },
          },
        ]}
        accessibilityLabel="Trend"
      />
    </Frame>
  );
}

/** Up to three series on one axis (brand colours in fixed order), with the Polaris Viz legend and tooltip. */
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
  // Hourly points ("YYYY-MM-DDTHH"): hover by hour, days on the axis.
  if (isHourly(labels))
    return (
      <HourlyAreaChart
        hours={labels}
        series={series}
        format={format}
        axisFormat={axisFormat}
        label={label}
      />
    );
  return (
    <Frame height={280} filled>
      <LineChart
        data={series.map((s, i) => ({
          name: s.label,
          // Colour follows the series position, never its rank.
          color: SERIES[i],
          data: labels.map((l, i) => ({ key: l, value: s.values[i] ?? 0 })),
          styleOverride: { line: { hasArea: true } },
        }))}
        xAxisOptions={{ labelFormatter: date }}
        yAxisOptions={{ labelFormatter: (v) => axisFormat(num(v)) }}
        tooltipOptions={{
          titleFormatter: date,
          valueFormatter: (v) => format(num(v)),
        }}
        skipLinkText={`Skip ${label}`}
      />
    </Frame>
  );
}

/** "2026-12-16T14" → "Dec 16, 14:00" (UTC, like the days). */
const hourTitle = (v: string | number | null) => {
  const s = String(v ?? "");
  const [day, hour = "00"] = s.split("T");
  return `${shortDate(day)}, ${hour.padStart(2, "0")}:00`;
};

/** Plot area of a Polaris Viz chart inside `box`: a horizontal grid line spans exactly it (theme: horizontalOverflow off). */
function usePlotArea(box: RefObject<HTMLDivElement | null>) {
  const [plot, setPlot] = useState<{ left: number; width: number } | null>(
    null,
  );
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const line = el.querySelector("svg line[x2]");
        if (!line) return;
        const a = el.getBoundingClientRect();
        const b = line.getBoundingClientRect();
        if (!b.width) return;
        const next = { left: b.left - a.left, width: b.width };
        setPlot((p) =>
          p &&
          Math.abs(p.left - next.left) < 0.5 &&
          Math.abs(p.width - next.width) < 0.5
            ? p
            : next,
        );
      });
    };
    const mo = new MutationObserver(measure);
    mo.observe(el, { childList: true, subtree: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => {
      mo.disconnect();
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [box]);
  return plot;
}

/** Fewest pixels between two day labels under the hourly chart. */
const DAY_LABEL_GAP = 56;
/** Fewest pixels between two hour labels ("14:00") under a single day's chart. */
const HOUR_LABEL_GAP = 44;

/**
 * One point per hour (`hours` = "YYYY-MM-DDTHH", 24 per day from 00), so hovering moves
 * hour by hour ("Dec 16, 14:00"). Over several days only the days are on the x-axis;
 * a single day shows its hours (00:00, 02:00 … 22:00) with the date under them.
 */
export function HourlyAreaChart({
  hours,
  series,
  format,
  axisFormat = compact,
  label,
  height = 280,
  showLegend = true,
}: {
  hours: string[];
  series: Series[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  label: string;
  /** Whole chart: plot + day labels (+ legend). */
  height?: number;
  showLegend?: boolean;
}) {
  const day = hours[0]?.slice(0, 10) ?? "";
  const oneDay = hours.length > 0 && hours.every((h) => h.startsWith(day));
  return (
    <OwnAxisAreaChart
      keys={hours}
      ticks={hours.flatMap((h, index) =>
        oneDay
          ? index % 2 === 0
            ? [{ index, text: `${h.slice(11, 13)}:00` }]
            : []
          : index % 24 === 0
            ? [{ index, text: shortDate(h.slice(0, 10)) }]
            : [],
      )}
      caption={oneDay ? shortDate(day) : undefined}
      gap={oneDay ? HOUR_LABEL_GAP : DAY_LABEL_GAP}
      titleFormatter={hourTitle}
      series={series}
      format={format}
      axisFormat={axisFormat}
      label={label}
      height={height}
      showLegend={showLegend}
    />
  );
}

/**
 * Area chart whose x-axis labels are drawn here, in a row under the plot area
 * measured from the chart (Polaris Viz's own x-axis is hidden), so they never
 * touch the line. `ticks` are the points that may get a label; every k-th one
 * is shown so labels stay `gap` pixels apart. `caption` is a second line under
 * the first label (a single day's date under its hours).
 */
function OwnAxisAreaChart({
  keys,
  ticks,
  caption,
  gap = DAY_LABEL_GAP,
  titleFormatter,
  series,
  format,
  axisFormat = compact,
  label,
  height = 280,
  showLegend = true,
}: {
  keys: string[];
  ticks: { index: number; text: string }[];
  caption?: string;
  gap?: number;
  titleFormatter: (v: string | number | null) => string;
  series: Series[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  label: string;
  /** Whole chart: plot + labels (+ legend). */
  height?: number;
  showLegend?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const plot = usePlotArea(box);
  const ready = useHydrated();
  const last = Math.max(keys.length - 1, 1);
  // Points between two ticks, then every k-th tick so the labels don't touch.
  const apart = ticks.length > 1 ? ticks[1].index - ticks[0].index : 1;
  const step = plot
    ? Math.max(1, Math.ceil(gap / ((apart / last) * plot.width)))
    : 1;
  // The label row, plus a line for the caption: the plot gives up that height.
  const axis = caption ? 36 : 20;
  const labelStyle = {
    position: "absolute",
    transform: "translateX(-50%)",
    fontSize: 11,
    lineHeight: "16px",
    color: "#616161",
    whiteSpace: "nowrap",
  } as const;
  return (
    <div ref={box} style={{ position: "relative" }}>
      <Frame height={height - axis - (showLegend ? 24 : 0)} filled label={label}>
        <LineChart
          data={series.map((s, i) => ({
            name: s.label,
            // Colour follows the series position, never its rank.
            color: SERIES[i],
            data: keys.map((k, i) => ({ key: k, value: s.values[i] ?? 0 })),
            styleOverride: { line: { hasArea: true } },
          }))}
          showLegend={false}
          xAxisOptions={{ hide: true }}
          yAxisOptions={{ labelFormatter: (v) => axisFormat(num(v)) }}
          tooltipOptions={{
            titleFormatter,
            valueFormatter: (v) => format(num(v)),
          }}
          skipLinkText={`Skip ${label}`}
        />
      </Frame>
      {/* x-axis labels, under the point each one belongs to. */}
      <div aria-hidden="true" style={{ position: "relative", height: axis }}>
        {plot
          ? ticks.map((t, i) =>
              // The very last point's label would stick out past the chart.
              i % step || (t.index === last && ticks.length > 1) ? null : (
                <span
                  key={t.index}
                  style={{
                    ...labelStyle,
                    top: 4,
                    left: plot.left + (t.index / last) * plot.width,
                  }}
                >
                  {t.text}
                </span>
              ),
            )
          : null}
        {plot && caption && ticks.length ? (
          <span
            style={{
              ...labelStyle,
              top: 20,
              left: plot.left + (ticks[0].index / last) * plot.width,
            }}
          >
            {caption}
          </span>
        ) : null}
      </div>
      {/* Legend, like Polaris Viz's. */}
      {!showLegend ? null : ready ? (
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            gap: 16,
            paddingTop: 4,
            fontSize: 12,
            lineHeight: "20px",
            color: "#303030",
          }}
        >
          {series.map((s, i) => (
            <span
              key={s.key}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 12,
                  height: 2,
                  borderRadius: 1,
                  background: SERIES[i],
                }}
              />
              {s.label}
            </span>
          ))}
        </div>
      ) : (
        <div style={{ height: 24 }} />
      )}
    </div>
  );
}

/** Parts of a whole: Polaris Viz donut with its legend (name + count) on the right. */
export function Donut({ slices, label, height = 240 }: { slices: Slice[]; label: string; height?: number }) {
  return (
    <Frame height={height} label={label}>
      <DonutChart
        data={slices.map((s) => ({
          name: s.label,
          color: s.color,
          data: [{ key: s.label, value: s.value }],
        }))}
        legendPosition="right"
        showLegendValues
      />
    </Frame>
  );
}
