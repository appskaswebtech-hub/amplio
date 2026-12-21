import type { PartialTheme } from "@shopify/polaris-viz";

/**
 * Amplio look for the admin. Polaris components keep Shopify's own tokens;
 * these add the brand accent where Polaris allows a colour of our own:
 * charts (Polaris Viz theme) and the soft tints behind icon tiles.
 *
 * Chart series, in fixed order (validated: lightness band, chroma, colour-
 * blind separation ΔE 12.2 all-pairs, 3:1 contrast on white):
 *   1 indigo  #5b4be6 - the single-series colour (revenue, views…)
 *   2 teal    #0f9b8e - second series, "good direction" rates
 *   3 orange  #e8702a - third series
 */
export const BRAND = {
  /** Chart blue requested by the client: every graph and sparkline. */
  blue: "#1F44D6",
  /** Lighter blue for a second series next to the main blue. */
  blueLight: "#93A6F2",
  indigo: "#5b4be6",
  teal: "#0f9b8e",
  orange: "#e8702a",
} as const;

export const SERIES = [BRAND.blue, BRAND.blueLight, BRAND.orange];

export const AMPLIO_VIZ_THEME: PartialTheme = {
  seriesColors: {
    single: BRAND.blue,
    all: SERIES,
  },
  chartContainer: {
    backgroundColor: "transparent",
    padding: "0",
    borderRadius: "0",
    // Polaris Viz makes every chart at least 200px tall; ours fill the box
    // they are given (Frame in charts.tsx), so a shorter chart never spills
    // over the date labels under it.
    minHeight: 0,
  },
  grid: { horizontalOverflow: false, color: "#ebebeb" },
  xAxis: { labelColor: "#616161" },
  yAxis: { labelColor: "#616161", backgroundColor: "transparent" },
  crossHair: { color: "#b5b5b5", width: 1 },
  line: { width: 2, hasSpline: true },
  tooltip: {
    backgroundColor: "#ffffff",
    textColor: "#303030",
    titleColor: "#616161",
  },
  legend: {
    labelColor: "#303030",
    valueColor: "#616161",
    backgroundColor: null,
  },
};

/** Soft tints behind icons, one per Polaris tone (light admin surface). */
export const TONE_TINT = {
  accent: "#f1efff",
  success: "#e9f7f1",
  info: "#eaf3ff",
  warning: "#fff4e2",
  critical: "#fdeeee",
  neutral: "#f3f3f3",
} as const;

export type TileTone = keyof typeof TONE_TINT;
