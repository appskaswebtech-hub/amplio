import { useSyncExternalStore, type ReactNode } from "react";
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
const date = (v: string | number | null) => shortDate(String(v ?? ""));

const noop = () => () => {};
/** false on the server and during hydration, true in the browser after. */
const useHydrated = () =>
  useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );

/** Fixed-size box the chart fills (Polaris Viz takes its parent's size). */
function Frame({ height, width, label, children }: { height: number; width?: number; label?: string; children: ReactNode }) {
  const ready = useHydrated();
  return (
    <div style={{ height, width: width ?? "100%" }} role={label ? "img" : undefined} aria-label={label}>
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
  tone = "ink",
}: {
  data: Point[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  label: string;
  height?: number;
  /** "green" (teal) for good-direction rates, otherwise the brand indigo. */
  tone?: "ink" | "green";
  /** Unused with Polaris Viz (the tooltip shows every value). */
  peakLabel?: boolean;
}) {
  return (
    <Frame height={height}>
      <LineChart
        data={[
          {
            name: label,
            color: tone === "green" ? BRAND.teal : BRAND.indigo,
            data: data.map((p) => ({ key: p.label, value: p.value })),
            styleOverride: { line: { hasArea: true } },
          },
        ]}
        showLegend={false}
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

/** Tiny trend line for KPI tiles. Decorative: the number next to it is the data. */
export function Sparkline({ data, width = 110, height = 36 }: { data: number[]; width?: number; height?: number }) {
  return (
    <Frame height={height} width={width}>
      <SparkLineChart
        data={[
          {
            data: data.map((value, key) => ({ key, value })),
            color: BRAND.indigo,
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
  return (
    <Frame height={280}>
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
