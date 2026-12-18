import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useSearchParams } from "react-router";
import {
  DEFAULT_RANGE,
  LAST_QUICK,
  PERIOD_TO_DATE,
  holidayYears,
  longDay,
  presetRange,
  recentQuarters,
} from "../lib/date-range";

/**
 * Date selector like Shopify Analytics: a grey pill with the range name opens a
 * panel with grouped options on the left (Today, Yesterday · Last, Period to date ·
 * Black Friday, Cyber Monday, Quarters · Custom range), start/end fields and a
 * two-month calendar on the right, and Cancel / Apply.
 * Writes ?range=<key> or ?from=&to= (custom).
 */
type Mode =
  | "today"
  | "yesterday"
  | "last"
  | "ptd"
  | "black_friday"
  | "cyber_monday"
  | "quarters"
  | "custom";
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

/** Phone-sized window: one month with both arrows instead of two. */
const NARROW = "(max-width: 760px)";
function useNarrow() {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(NARROW);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}

const DAY_START = "00:00";
const DAY_END = "23:59";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthStart = (s: string) => new Date(`${s.slice(0, 7)}-01T00:00:00Z`);
const addMonths = (d: Date, n: number) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));

function modeOf(key: string): Mode {
  if (key === "today" || key === "yesterday") return key;
  if (key.startsWith("last_")) return "last";
  if (key.endsWith("_to_date")) return "ptd";
  if (key.startsWith("black_friday_")) return "black_friday";
  if (key.startsWith("cyber_monday_")) return "cyber_monday";
  if (/^q[1-4]_/.test(key)) return "quarters";
  return "custom";
}

/** Reads "December 11, 2026", "11 December 2026", "Dec 11 2026" or "2026-12-11". */
function parseTyped(text: string): string | null {
  const t = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t))
    return Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? null : t;
  const ms = Date.parse(`${t} 12:00 UTC`);
  return Number.isNaN(ms) ? null : iso(new Date(ms));
}

const CSS = `
.dp-trigger{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px 0 10px;border:0;border-radius:999px;background:#ebebeb;color:#303030;font:inherit;font-size:12px;line-height:16px;font-weight:600;cursor:pointer}
.dp-trigger:hover{background:#e3e3e3}
.dp-trigger:focus-visible,.dp-item:focus-visible,.dp-day:focus-visible,.dp-btn:focus-visible,.dp-nav:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.dp-panel{position:fixed;top:0;left:0;z-index:520;display:flex;width:700px;max-width:calc(100vw - 24px);max-height:calc(100vh - 32px);background:#fff;border-radius:var(--p-border-radius-400,14px);box-shadow:var(--p-shadow-600,0 .125rem .25rem -.0625rem rgba(0,0,0,.06),0 .1875rem .375rem -.125rem rgba(0,0,0,.06),0 .375rem .75rem -.1875rem rgba(0,0,0,.06),0 .75rem 1rem -.25rem rgba(0,0,0,.06),0 0 0 .0625rem rgba(0,0,0,.08));overflow:auto;color:#101010;font-family:var(--p-font-family-sans,Inter,-apple-system,BlinkMacSystemFont,"San Francisco","Segoe UI",Roboto,"Helvetica Neue",sans-serif);font-size:12px;font-weight:400}
.dp-panel,.dp-panel *{box-sizing:border-box}
.dp-panel.dp-single{width:auto}
.dp-panel button,.dp-panel input{font-family:inherit}
.dp-side{width:152px;flex:0 0 152px;padding:15px 9px 10px;background:#f7f7f7;border-right:1px solid #ededed;display:flex;flex-direction:column}
.dp-group{display:flex;flex-direction:column;padding:10px 0}
.dp-group:first-child{padding-top:0}
.dp-group:last-child{padding-bottom:0}
.dp-item{all:unset;box-sizing:border-box;width:100%;height:24px;padding:3px 5px;display:flex;align-items:center;justify-content:space-between;gap:8px;border-radius:7px;font-size:12px;line-height:18px;color:#101010;cursor:pointer;transition:background .15s ease}
.dp-item:hover{background:#f0f0f0}
.dp-item[aria-pressed="true"]{background:#ebebeb;font-weight:600}
.dp-chev{display:none;align-items:center;color:#616161}
.dp-item:hover .dp-chev,.dp-item:focus-visible .dp-chev{display:flex}
.dp-back{justify-content:flex-start;font-weight:600;margin-bottom:2px}
.dp-main{flex:1;min-width:0;display:flex;flex-direction:column;background:#fff}
.dp-body{flex:1;padding:13px 14px 18px}
.dp-fields{display:flex;align-items:center;gap:8px;width:100%}
.dp-fields>s-icon{flex-shrink:0;color:#616161}
.dp-field{display:block;flex:1;width:0;min-width:0;height:35px;padding:5px 10px;border:1px solid #d9d9d9;border-radius:10px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.04),inset 0 1px 1px rgba(0,0,0,.02);font:inherit;font-size:12px;line-height:18px;color:#101010;outline:none}
.dp-field:hover{border-color:#b5b5b5}
.dp-field:focus{border-color:#101010;outline:2px solid #005bd3;outline-offset:1px}
.dp-clock{all:unset;box-sizing:border-box;flex:0 0 24px;width:24px;height:24px;display:grid;place-items:center;border-radius:8px;background:#ebebeb;color:#101010;cursor:pointer}
.dp-clock:hover{background:#e0e0e0}
.dp-clock[aria-pressed="true"]{background:#d4d4d4}
.dp-clock:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.dp-clock-gap{width:24px;flex:none}
.dp-times{margin-top:8px}
.dp-time{display:flex;align-items:center;gap:8px;background:#f7f7f7}
.dp-time input{all:unset;flex:1;min-width:0;font:inherit;color:#101010}
.dp-time:focus-within{outline:2px solid #005bd3;outline-offset:-1px;border-color:transparent}
/* One column per month shown (two on desktop, one on phones or in the single-date picker). */
.dp-cals{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);align-items:start;width:100%;margin-top:10px}
.dp-cal{position:relative;min-width:0;padding:0 10px}
/* Month divider starts below the weekday labels, as in Shopify. */
.dp-cal:not(:last-child)::after{content:"";position:absolute;right:0;top:60px;bottom:-30px;width:1px;background:#e3e3e3;pointer-events:none}
.dp-head{display:flex;align-items:center;justify-content:space-between;height:26px;margin:0 0 8px}
.dp-head>span{font-size:13px;font-weight:600;line-height:18px;color:#101010;white-space:nowrap}
.dp-nav{all:unset;box-sizing:border-box;width:28px;height:28px;display:grid;place-items:center;border-radius:7px;color:#616161;cursor:pointer}
.dp-nav:hover:not([disabled]){background:#f1f1f1}
.dp-nav[disabled]{opacity:.5;cursor:default}
.dp-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));grid-auto-rows:29px;align-items:center;justify-items:center}
.dp-wd{display:flex;align-items:center;justify-content:center;width:100%;height:24px;font-size:11px;line-height:14px;color:#4a4a4a}
.dp-day{all:unset;box-sizing:border-box;width:29px;max-width:100%;height:29px;display:flex;align-items:center;justify-content:center;border-radius:8px;font-size:13px;line-height:18px;font-variant-numeric:tabular-nums;color:#101010;cursor:pointer;transition:background .12s ease}
.dp-day:hover:not([disabled]){background:#ebebeb}
.dp-day[disabled]{color:#b5b5b5;cursor:default}
.dp-day.in{width:100%;border-radius:0;background:#f0f0f0}
.dp-day.end,.dp-day.end:hover{background:#101010;color:#fff;font-weight:600;border-radius:8px}
.dp-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-height:48px;padding:10px 14px;border-top:1px solid #ededed;background:#fff}
.dp-btn{all:unset;box-sizing:border-box;min-width:51px;height:28px;padding:4px 12px;display:inline-flex;align-items:center;justify-content:center;border-radius:999px;background:#ebebeb;color:#101010;font-size:12px;line-height:20px;font-weight:500;cursor:pointer}
.dp-btn:hover{background:#e3e3e3}
.dp-btn.primary{background:#101010;color:#fff;font-weight:600}
.dp-btn.primary:hover:not([disabled]){background:#303030}
.dp-btn[disabled]{background:#dedede;color:#fff;cursor:default}
.df-label{display:block;margin-bottom:4px;color:#303030}
.df-trigger{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:0 10px;border:1px solid #8a8a8a;border-radius:8px;background:#fdfdfd;color:#303030;cursor:pointer}
.df-trigger:hover{background:#fafafa;border-color:#616161}
.df-trigger:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.df-trigger .df-empty{color:#8a8a8a}
@media (max-width:650px){.dp-panel{width:calc(100vw - 24px)}.dp-side{width:120px;flex-basis:120px}.dp-body{padding:12px}.dp-fields{flex-wrap:wrap}.dp-field{flex:1 1 100px}}
/* ---- Range styling supplied by the client (kept as given) ---- */
.dp-panel {
  --dp-range-bg: #f0f0f0;
  --dp-selected-bg: #101010;
  --dp-day-height: 29px;
  --dp-divider-color: #dedede;
  --s-date-picker-arrow-flip-p1s0: 0deg;
  --s-date-picker-arrow-p1s0: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 29' preserveAspectRatio='none'%3E%3Cpath d='M0 0H3Q7 0 8 5L11 11Q12 14.5 11 18L8 24Q7 29 3 29H0Z' fill='black'/%3E%3C/svg%3E");

  color: #101010 !important;
}
.dp-side {
    width: 170px !important;
    inline-size: 170px !important;
    min-inline-size: 150px;
    max-inline-size: 190px;
    flex: 0 0 170px !important;
    flex-shrink: 0;
    padding: 15px 9px 10px;
    background: #f7f7f7;
    border-right: 1px solid #ebebeb;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
}
.dp-panel .dp-cals {
  display: grid !important;
  grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  gap: 0 !important;
  padding: 0 12px !important;
  margin: 0 !important;
  width: 100% !important;
  box-sizing: border-box !important;
  border: none !important;
  box-shadow: none !important;
}

.dp-panel .dp-cal {
  position: relative !important;
  width: 100% !important;
  min-width: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
  border: none !important;
  box-shadow: none !important;
}

.dp-panel .dp-head {
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  height: 36px !important;
  padding: 0 12px !important;
  margin-bottom: 4px !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  color: #101010 !important;
}

.dp-panel .dp-grid {
  position: relative !important;
  display: grid !important;
  grid-template-columns: repeat(7, minmax(0, 1fr)) !important;
  grid-auto-rows: var(--dp-day-height) !important;
  gap: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
  width: 100% !important;
  height: auto !important;
  align-self: start !important;
  border: none !important;
  box-shadow: none !important;
  align-content: start !important;
  align-items: stretch !important;
  justify-items: stretch !important;
  isolation: isolate;
}

.dp-panel .dp-grid > * {
  box-sizing: border-box !important;
  margin: 0 !important;
  min-width: 0 !important;
}

.dp-panel .dp-wd {
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  font-size: 11px !important;
  font-weight: 400 !important;
  line-height: 16px !important;
  color: #616161 !important;
  background: transparent !important;
}

.dp-panel .dp-day {
  position: relative !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  width: 100% !important;
  max-width: none !important;
  height: var(--dp-day-height) !important;
  min-height: var(--dp-day-height) !important;
  padding: 0 !important;
  margin: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  color: #101010 !important;
  font-family: inherit !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  line-height: 20px !important;
  box-shadow: none !important;
  overflow: visible !important;
  cursor: pointer;
}

.dp-panel .dp-day.in {
  position: relative !important;
  z-index: 1 !important;
  background: var(--dp-range-bg) !important;
  border-radius: 0 !important;
  color: #101010 !important;
  box-shadow: none !important;
  block-size: 2rem !important;
}

.dp-panel .dp-grid::before,
.dp-panel .dp-grid::after {
  content: none !important;
  display: none !important;
}

.dp-panel .dp-cal:has(+ .dp-cal .dp-day[aria-pressed="true"])
.dp-grid:has(> .dp-day[aria-pressed="true"]:last-child)::after {
  content: "" !important;
  display: block !important;
  position: absolute !important;
  inset: auto 0 0 auto !important;
  height: var(--dp-day-height) !important;
  background: var(--dp-range-bg) !important;
  pointer-events: none !important;
  border-radius: 0 !important;
  z-index: 0 !important;
}

.dp-panel .dp-cal:has(+ .dp-cal .dp-day[aria-pressed="true"])
.dp-grid:has(> .dp-day[aria-pressed="true"]:last-child:nth-child(7n + 1))::after {
  width: calc(100% * 6 / 7) !important;
}

.dp-panel .dp-cal:has(+ .dp-cal .dp-day[aria-pressed="true"])
.dp-grid:has(> .dp-day[aria-pressed="true"]:last-child:nth-child(7n + 2))::after {
  width: calc(100% * 5 / 7) !important;
}

.dp-panel .dp-cal:has(+ .dp-cal .dp-day[aria-pressed="true"])
.dp-grid:has(> .dp-day[aria-pressed="true"]:last-child:nth-child(7n + 3))::after {
  width: calc(100% * 4 / 7) !important;
}

.dp-panel .dp-cal:has(+ .dp-cal .dp-day[aria-pressed="true"])
.dp-grid:has(> .dp-day[aria-pressed="true"]:last-child:nth-child(7n + 4))::after {
  width: calc(100% * 3 / 7) !important;
}

.dp-panel .dp-cal:has(+ .dp-cal .dp-day[aria-pressed="true"])
.dp-grid:has(> .dp-day[aria-pressed="true"]:last-child:nth-child(7n + 5))::after {
  width: calc(100% * 2 / 7) !important;
}

.dp-panel .dp-cal:has(+ .dp-cal .dp-day[aria-pressed="true"])
.dp-grid:has(> .dp-day[aria-pressed="true"]:last-child:nth-child(7n + 6))::after {
  width: calc(100% / 7) !important;
}

.dp-panel .dp-cal:has(+ .dp-cal .dp-day[aria-pressed="true"])
.dp-grid:has(> .dp-day[aria-pressed="true"]:last-child:nth-child(7n))::after {
  content: none !important;
  display: none !important;
}

.dp-panel .dp-cal:has(.dp-day[aria-pressed="true"]:last-child)
+ .dp-cal .dp-grid > span:empty:not(.dp-wd):has(~ .dp-day[aria-pressed="true"]) {
  background: var(--dp-range-bg) !important;
  position: relative !important;
  z-index: 1 !important;
}

.dp-panel .dp-day:is(.start, .end) {
  background: var(--dp-selected-bg) !important;
  color: #ffffff !important;
  font-weight: 600 !important;
  border-radius: 8px !important;
  position: relative !important;
  z-index: 2 !important;
  box-shadow: none !important;
  --s-date-picker-arrow-flip-p1s0: 0deg;
}

.dp-panel .dp-day:is(.start, .end)::before {
  content: none !important;
  position: absolute !important;
  inset-block: 0 !important;
  inset-inline-start: auto !important;
  inset-inline-end: 0 !important;
  width: 50% !important;
  background: var(--dp-range-bg) !important;
  border-radius: 0 !important;
  pointer-events: none !important;
  z-index: -2 !important;
}

.dp-panel .dp-day:is(.start, .end)::after {
  content: "" !important;
  position: absolute !important;
  inset-inline-end: -2px !important;
  inset-inline-start: auto !important;
  inset-block: 0 !important;
  z-index: 1 !important;
  inline-size: 10px !important;
  background-color: var(
    --p-color-bg-brand-accent,
    var(
      --p-color-bg-brand-accent-selected,
      rgba(16, 16, 16, 1)
    )
  );
  mask-image: var(--s-date-picker-arrow-p1s0);
  mask-size: 100% 100%;
  mask-repeat: no-repeat;
  transform: rotateY(
    var(--s-date-picker-arrow-flip-p1s0, 0deg)
  );
  pointer-events: none;
}

.dp-panel .dp-day:is(.start, .end):has(+ .dp-day[aria-pressed="true"]) {
  background: linear-gradient(
    to right,
    transparent 50%,
    var(--dp-range-bg) 50%
  ) !important;
  border-radius: 0 !important;
  --s-date-picker-arrow-flip-p1s0: 0deg;
}

.dp-panel .dp-day:is(.start, .end):has(+ .dp-day[aria-pressed="true"])::before {
  content: "" !important;
  position: absolute !important;
  inset: 0 !important;
  width: 100% !important;
  height: 100% !important;
  background: var(--dp-selected-bg) !important;
  border-radius: 8px !important;
  z-index: -1 !important;
}

.dp-panel .dp-day[aria-pressed="true"] + .dp-day:is(.start, .end) {
  background: linear-gradient(
    to right,
    var(--dp-range-bg) 50%,
    transparent 50%
  ) !important;
  border-radius: 0 !important;
  --s-date-picker-arrow-flip-p1s0: 180deg;
}

.dp-panel .dp-day[aria-pressed="true"] + .dp-day:is(.start, .end)::before {
  content: "" !important;
  position: absolute !important;
  inset: 0 !important;
  width: 100% !important;
  height: 100% !important;
  background: var(--dp-selected-bg) !important;
  border-radius: 8px !important;
  z-index: -1 !important;
}

.dp-panel .dp-day[aria-pressed="true"] + .dp-day:is(.start, .end)::after {
  inset-inline-start: -2px !important;
  inset-inline-end: auto !important;
  --s-date-picker-arrow-flip-p1s0: 180deg;
}

.dp-panel .dp-cal + .dp-cal {
  border: none !important;
  padding-left: 0 !important;
  margin-left: 0 !important;
  box-shadow: none !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid {
  border: none !important;
  box-shadow: none !important;
}

.dp-panel .dp-cal + .dp-cal::before,
.dp-panel .dp-cal + .dp-cal::after,
.dp-panel .dp-cal + .dp-cal .dp-grid::before {
  content: none !important;
  display: none !important;
  border: none !important;
  box-shadow: none !important;
}

.dp-panel .dp-cal + .dp-cal
.dp-grid > :nth-child(7n + 1):nth-child(n + 8) {
  border-inline-start: 1px solid var(--dp-divider-color) !important;
}

.dp-panel .dp-cal + .dp-cal
.dp-grid > .dp-day[aria-pressed="true"]:nth-child(7n + 1) {
  border-inline-start-color: transparent !important;
}

.dp-panel .dp-cal:has(.dp-day[aria-pressed="true"]:last-child)
+ .dp-cal .dp-grid
> span:empty:not(.dp-wd):nth-child(7n + 1):has(~ .dp-day[aria-pressed="true"]) {
  border-inline-start-color: transparent !important;
  background: var(--dp-range-bg) !important;
}

.dp-panel .dp-cal + .dp-cal
.dp-grid > span:empty:not(.dp-wd) {
  position: relative !important;
  z-index: 1 !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid::after {
  content: "" !important;
  display: block !important;
  position: absolute !important;
  top: 100% !important;
  left: 0 !important;
  width: 1px !important;
  height: var(--dp-day-height) !important;
  background: var(--dp-divider-color) !important;
  transform: scaleX(0.5) !important;
  transform-origin: left center !important;
  pointer-events: none !important;
  z-index: 0 !important;
}

.dp-panel .dp-day:not(:disabled):not(.in):not(.start):not(.end):hover {
  background: #ebebeb !important;
  border-radius: 8px !important;
}

.dp-panel .dp-day.in:hover {
  background: #e3e3e3 !important;
}

.dp-panel .dp-day:disabled {
  background: transparent !important;
  color: #b5b5b5 !important;
  opacity: 1 !important;
  font-weight: 400 !important;
  cursor: default !important;
}

.dp-panel .dp-day:disabled::before,
.dp-panel .dp-day:disabled::after {
  content: none !important;
  display: none !important;
}

.dp-panel .dp-body {
  padding-bottom:54px !important;
}

.dp-panel .dp-cals,
.dp-panel .dp-cal,
.dp-panel .dp-cal + .dp-cal,
.dp-panel .dp-grid {
  border: none !important;
  box-shadow: none !important;
  column-gap: 0 !important;
}

.dp-panel .dp-cal::before,
.dp-panel .dp-cal::after,
.dp-panel .dp-cal + .dp-cal .dp-grid::before {
  content: none !important;
  display: none !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid > * {
  border-inline-start: 0 !important;
  border-inline-end: 0 !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid
> :nth-child(7n + 1):nth-child(n + 8) {
  box-shadow: inset 0.5px 0 0 #dedede !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid
> .dp-day:is(.in, .start, .end, [aria-pressed="true"]):nth-child(7n + 1) {
  border: none !important;
  box-shadow: none !important;
}

.dp-panel .dp-cal:has(.dp-day[aria-pressed="true"]:last-child)
+ .dp-cal .dp-grid > span:empty:not(.dp-wd) {
  background: #f0f0f0 !important;
  border: none !important;
  box-shadow: none !important;
}

.dp-panel .dp-day.in {
  background: #f0f0f0 !important;
  border: none !important;
  box-shadow: none !important;
  border-radius: 0 !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid::after {
  content: "" !important;
  display: block !important;
  position: absolute !important;
  top: 100% !important;
  bottom: auto !important;
  left: 0 !important;
  right: auto !important;
  width: 1px !important;
  height: 29px !important;
  background: #dedede !important;
  transform: scaleX(0.5) !important;
  transform-origin: left center !important;
  border: none !important;
  box-shadow: none !important;
  pointer-events: none !important;
}
.dp-panel {
  --dp-center-gap: 16px;
}

.dp-panel .dp-cals {
  column-gap: var(--dp-center-gap) !important;
}

.dp-panel .dp-cal:first-child .dp-grid > .dp-day.in:nth-child(7n) {
  box-shadow: calc(var(--dp-center-gap) / 2) 0 0 var(--dp-range-bg) !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid > .dp-day:is(.in, .start, .end, [aria-pressed="true"]):nth-child(7n + 1) {
  box-shadow: calc(var(--dp-center-gap) / -2) 0 0 var(--dp-range-bg) !important;
}

.dp-panel .dp-cal:has(.dp-day[aria-pressed="true"]:last-child) + .dp-cal .dp-grid > span:empty:not(.dp-wd):nth-child(7n + 1) {
  box-shadow: calc(var(--dp-center-gap) / -2) 0 0 var(--dp-range-bg) !important;
}

.dp-panel .dp-cal:has(+ .dp-cal .dp-day[aria-pressed="true"]) .dp-grid:has(> .dp-day[aria-pressed="true"]:last-child)::after {
  box-shadow: calc(var(--dp-center-gap) / 2) 0 0 var(--dp-range-bg) !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid > :nth-child(7n + 1):nth-child(n + 8) {
  border-inline-start: 0 !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid > .dp-day:not([aria-pressed="true"]):nth-child(7n + 1) {
  box-shadow: none !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid > .dp-day:not([aria-pressed="true"]):nth-child(7n + 1)::before {
  content: "" !important;
  display: block !important;
  position: absolute !important;
  left: calc(var(--dp-center-gap) / -2) !important;
  top: 0 !important;
  bottom: 0 !important;
  width: 0.5px !important;
  background: var(--dp-divider-color) !important;
  pointer-events: none !important;
  border-radius: 0 !important;
}

.dp-panel .dp-cal + .dp-cal .dp-grid::after {
  left: calc(var(--dp-center-gap) / -2) !important;
}

/* ---- Our additions so the rules above don't break the one-month cases ---- */
/* Single-date picker (schedule, split-test date) and phones show one month. */
.dp-panel.dp-single .dp-cals { grid-template-columns: minmax(0, 1fr) !important; }
@media (max-width: 760px) { .dp-panel .dp-cals { grid-template-columns: minmax(0, 1fr) !important; } }
@media (max-width: 650px) {
  .dp-side { width: 120px !important; inline-size: 120px !important; min-inline-size: 0; flex: 0 0 120px !important; }
}
`;

/**
 * Popover behaviour shared by the pickers: closes on outside click or Escape, and
 * keeps the panel inside the window (opens rightwards if it fits, else leftwards,
 * else slides it in).
 */
function usePopover(
  open: boolean,
  setOpen: (open: boolean) => void,
  align: "start" | "end",
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // The panel is fixed to the window, so cards that clip their content (overflow: hidden)
  // can't cut it off. It opens below the trigger, or above when there's no room below.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const root = rootRef.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (!root || !panel) return;
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const margin = 16;
      const maxX = window.innerWidth - margin;
      const prefer = align === "end" ? root.right - width : root.left;
      const fallback = align === "end" ? root.left : root.right - width;
      const fits = (x: number) => x >= margin && x + width <= maxX;
      const x = fits(prefer)
        ? prefer
        : fits(fallback)
          ? fallback
          : Math.max(margin, Math.min(prefer, maxX - width));
      const below = root.bottom + 6;
      const above = root.top - 6 - height;
      const maxY = window.innerHeight - margin;
      // Below if it fits, else above, else slid up inside the window (it scrolls inside).
      const y =
        below + height <= maxY
          ? below
          : above >= margin
            ? above
            : Math.max(margin, maxY - height);
      panel.style.left = `${x}px`;
      panel.style.top = `${y}px`;
      panel.style.visibility = "visible";
    };
    place();
    window.addEventListener("resize", place);
    // Capture: also scrolling inside any scroll container.
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node))
        setOpen(false);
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
  }, [open, setOpen]);

  return { rootRef, panelRef };
}

export function DateRangePicker({
  id = "date-range",
  range,
  align = "start",
}: {
  id?: string;
  range: {
    key: string;
    from: string;
    to: string;
    label: string;
    /** HH:MM, or "" for whole days. */
    fromTime?: string;
    toTime?: string;
  };
  /** "end" opens the panel leftwards, for a picker on the right edge. */
  align?: "start" | "end";
}) {
  const [params, setParams] = useSearchParams();
  const today = iso(new Date());
  const current: Draft = { key: range.key, from: range.from, to: range.to };
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(current);
  const [mode, setMode] = useState<Mode>(modeOf(range.key));
  const [submenu, setSubmenu] = useState<Mode | null>(null);
  const [view, setView] = useState(() => monthStart(range.to));
  const [picking, setPicking] = useState(false);
  const [typed, setTyped] = useState({
    from: longDay(range.from),
    to: longDay(range.to),
  });
  // Optional times (clock button), as in Shopify: 12:00 AM → 11:59 PM by default.
  const hasTime = !!(range.fromTime && range.toTime);
  const currentTime = {
    on: hasTime,
    from: range.fromTime || DAY_START,
    to: range.toTime || DAY_END,
  };
  const [time, setTime] = useState(currentTime);
  const { rootRef, panelRef } = usePopover(open, setOpen, align);

  const bfYears = useMemo(() => holidayYears("black_friday"), []);
  const cmYears = useMemo(() => holidayYears("cyber_monday"), []);
  const quarters = useMemo(() => recentQuarters(), []);

  const reset = () => {
    setDraft(current);
    setMode(modeOf(range.key));
    setView(monthStart(range.to));
    setTyped({ from: longDay(range.from), to: longDay(range.to) });
    setPicking(false);
    setSubmenu(null);
    setTime(currentTime);
  };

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

  // Items with their own options open a submenu; the others apply straight away.
  const chooseMode = (m: Mode) => {
    setPicking(false);
    if (subGroups(m).length) {
      setSubmenu(m);
      return;
    }
    setMode(m);
    if (m === "today" || m === "yesterday") pickKey(m);
  };
  const chooseOption = (m: Mode, key: string) => {
    setMode(m);
    setPicking(false);
    pickKey(key);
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

  // Submenu options, in groups, for the sidebar items that have them (as in Shopify).
  const subGroups = (m: Mode): Array<Array<{ key: string; label: string }>> => {
    const opts = (list: ReadonlyArray<{ key: string; label: string }>) =>
      list.map((o) => ({ key: o.key, label: o.label }));
    if (m === "last")
      return [opts(LAST_QUICK.slice(0, 4)), opts(LAST_QUICK.slice(4))];
    if (m === "ptd") return [opts(PERIOD_TO_DATE)];
    if (m === "quarters") return [quarters];
    if (m === "black_friday" || m === "cyber_monday")
      return [
        (m === "black_friday" ? bfYears : cmYears).map((y) => ({
          key: `${m}_${y}`,
          label: String(y),
        })),
      ];
    return [];
  };
  const submenuLabel =
    SIDEBAR.flat().find((i) => i.mode === submenu)?.label ?? "";

  const timeOn = time.on && (time.from !== DAY_START || time.to !== DAY_END);
  const changed =
    draft.key !== current.key ||
    draft.from !== current.from ||
    draft.to !== current.to ||
    timeOn !== hasTime ||
    (timeOn && (time.from !== currentTime.from || time.to !== currentTime.to));
  const apply = () => {
    const p = new URLSearchParams(params);
    p.delete("range");
    p.delete("from");
    p.delete("to");
    p.delete("ft");
    p.delete("tt");
    if (timeOn) {
      p.set("ft", time.from);
      p.set("tt", time.to);
    }
    if (draft.key === "custom") {
      p.set("from", draft.from);
      p.set("to", draft.to);
    } else if (draft.key !== DEFAULT_RANGE) {
      p.set("range", draft.key);
    }
    setParams(p, { replace: true });
    setOpen(false);
  };

  const narrow = useNarrow();
  const months = narrow ? [view] : [addMonths(view, -1), view];
  const canNext = iso(addMonths(view, 1)) <= today;

  return (
    <div
      ref={rootRef}
      style={{ position: "relative", display: "inline-block" }}
    >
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
        <s-icon type="calendar" size="small" />
        <span>{range.label}</span>
        <s-icon type="chevron-down" size="small" />
      </button>

      {open ? (
        <div
          className="dp-panel"
          id={id}
          ref={panelRef}
          style={{ left: 0, visibility: "hidden" }}
          role="dialog"
          aria-label="Date range"
        >
          <div className="dp-side">
            {submenu ? (
              <>
                <button
                  type="button"
                  className="dp-item dp-back"
                  onClick={() => setSubmenu(null)}
                >
                  <s-icon type="arrow-left" />
                  <span>{submenuLabel}</span>
                </button>
                {subGroups(submenu).map((group, i) => (
                  <div className="dp-group" key={i}>
                    {group.map((o) => (
                      <button
                        type="button"
                        key={o.key}
                        className="dp-item"
                        aria-pressed={draft.key === o.key}
                        onClick={() => chooseOption(submenu, o.key)}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                ))}
              </>
            ) : (
              SIDEBAR.map((group, i) => (
                <div className="dp-group" key={i}>
                  {group.map((item) => {
                    const hasMenu = subGroups(item.mode).length > 0;
                    return (
                      <button
                        type="button"
                        key={item.mode}
                        className="dp-item"
                        aria-pressed={mode === item.mode}
                        aria-haspopup={hasMenu ? "menu" : undefined}
                        onClick={() => chooseMode(item.mode)}
                      >
                        <span>{item.label}</span>
                        {hasMenu ? (
                          <span className="dp-chev">
                            <s-icon type="chevron-right" size="small" />
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          <div className="dp-main">
            <div className="dp-body">
              <div className="dp-fields">
                <input
                  className="dp-field"
                  aria-label="Start date"
                  value={typed.from}
                  onChange={(e) =>
                    setTyped((t) => ({ ...t, from: e.target.value }))
                  }
                  onBlur={() => {
                    const d = parseTyped(typed.from);
                    if (d) setCustom(d, draft.to);
                    else setTyped((t) => ({ ...t, from: longDay(draft.from) }));
                  }}
                  onKeyDown={(e) =>
                    e.key === "Enter" && (e.target as HTMLInputElement).blur()
                  }
                />
                <s-icon type="arrow-right" />
                <input
                  className="dp-field"
                  aria-label="End date"
                  value={typed.to}
                  onChange={(e) =>
                    setTyped((t) => ({ ...t, to: e.target.value }))
                  }
                  onBlur={() => {
                    const d = parseTyped(typed.to);
                    if (d) setCustom(draft.from, d);
                    else setTyped((t) => ({ ...t, to: longDay(draft.to) }));
                  }}
                  onKeyDown={(e) =>
                    e.key === "Enter" && (e.target as HTMLInputElement).blur()
                  }
                />
                <button
                  type="button"
                  className="dp-clock"
                  aria-label={time.on ? "Hide times" : "Set times"}
                  aria-pressed={time.on}
                  onClick={() =>
                    setTime((t) =>
                      t.on
                        ? { on: false, from: DAY_START, to: DAY_END }
                        : { ...t, on: true },
                    )
                  }
                >
                  <s-icon type="clock" />
                </button>
              </div>
              {time.on ? (
                <div className="dp-fields dp-times">
                  <label className="dp-field dp-time">
                    <s-icon type="clock" />
                    <input
                      type="time"
                      aria-label="Start time"
                      value={time.from}
                      onChange={(e) =>
                        setTime((t) => ({
                          ...t,
                          from: e.target.value || DAY_START,
                        }))
                      }
                    />
                  </label>
                  <s-icon type="arrow-right" />
                  <label className="dp-field dp-time">
                    <s-icon type="clock" />
                    <input
                      type="time"
                      aria-label="End time"
                      value={time.to}
                      onChange={(e) =>
                        setTime((t) => ({
                          ...t,
                          to: e.target.value || DAY_END,
                        }))
                      }
                    />
                  </label>
                  <span className="dp-clock-gap" />
                </div>
              ) : null}

              <div className="dp-cals">
                {months.map((m, i) => (
                  <Month
                    key={iso(m)}
                    month={m}
                    from={draft.from}
                    to={draft.to}
                    max={today}
                    onPrev={
                      i === 0 ? () => setView(addMonths(view, -1)) : undefined
                    }
                    onNext={
                      i === months.length - 1
                        ? () => setView(addMonths(view, 1))
                        : undefined
                    }
                    nextDisabled={!canNext}
                    onPick={clickDay}
                  />
                ))}
              </div>
            </div>

            <div className="dp-foot">
              <button
                type="button"
                className="dp-btn"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="dp-btn primary"
                disabled={!changed}
                onClick={apply}
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Single-date field in the same style as the Analytics date picker: a field that
 * opens a panel with a typed date, a one-month calendar and Cancel / Apply.
 * Drop-in for <s-date-field>: value and onChange use YYYY-MM-DD ("" when empty).
 */
export function DateField({
  id,
  label,
  labelHidden = false,
  value,
  onChange,
  align = "start",
}: {
  id: string;
  label: string;
  labelHidden?: boolean;
  value: string;
  onChange: (value: string) => void;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [typed, setTyped] = useState(value ? longDay(value) : "");
  const [view, setView] = useState(() => monthStart(value || iso(new Date())));
  const { rootRef, panelRef } = usePopover(open, setOpen, align);

  const pick = (day: string) => {
    setDraft(day);
    setTyped(longDay(day));
  };
  const apply = () => {
    onChange(draft);
    setOpen(false);
  };

  return (
    <div ref={rootRef} style={{ position: "relative" }}>
      <style>{CSS}</style>
      {labelHidden ? null : (
        <span className="df-label" id={`${id}-label`}>
          {label}
        </span>
      )}
      <button
        type="button"
        className="df-trigger"
        aria-label={labelHidden ? label : undefined}
        aria-labelledby={labelHidden ? undefined : `${id}-label`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          if (!open) {
            setDraft(value);
            setTyped(value ? longDay(value) : "");
            setView(monthStart(value || iso(new Date())));
          }
          setOpen(!open);
        }}
      >
        <s-icon type="calendar" />
        <span className={value ? undefined : "df-empty"} style={{ flex: 1 }}>
          {value ? longDay(value) : "Select date"}
        </span>
        <s-icon type="chevron-down" size="small" />
      </button>

      {open ? (
        <div
          className="dp-panel dp-single"
          id={id}
          ref={panelRef}
          style={{ left: 0, visibility: "hidden" }}
          role="dialog"
          aria-label={label}
        >
          <div className="dp-main">
            <div className="dp-body">
              <input
                className="dp-field"
                style={{ width: "100%" }}
                aria-label={label}
                placeholder="Select date"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onBlur={() => {
                  const d = parseTyped(typed);
                  if (d) {
                    pick(d);
                    setView(monthStart(d));
                  } else setTyped(draft ? longDay(draft) : "");
                }}
                onKeyDown={(e) =>
                  e.key === "Enter" && (e.target as HTMLInputElement).blur()
                }
              />
              <div className="dp-cals one">
                <Month
                  month={view}
                  from={draft}
                  to={draft}
                  onPrev={() => setView(addMonths(view, -1))}
                  onNext={() => setView(addMonths(view, 1))}
                  onPick={pick}
                />
              </div>
            </div>
            <div className="dp-foot">
              <button
                type="button"
                className="dp-btn"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="dp-btn primary"
                disabled={!draft || draft === value}
                onClick={apply}
              >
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
  max,
  onPrev,
  onNext,
  nextDisabled = false,
  onPick,
}: {
  month: Date;
  from: string;
  to: string;
  /** Days after this are disabled. */
  max?: string;
  onPrev?: () => void;
  onNext?: () => void;
  nextDisabled?: boolean;
  onPick: (day: string) => void;
}) {
  const y = month.getUTCFullYear();
  const m = month.getUTCMonth();
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const lead = new Date(Date.UTC(y, m, 1)).getUTCDay(); // Sunday first, like Shopify
  const title = month.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <div className="dp-cal">
      <div className="dp-head">
        {onPrev ? (
          <button
            type="button"
            className="dp-nav"
            aria-label="Previous month"
            onClick={onPrev}
          >
            <s-icon type="chevron-left" />
          </button>
        ) : (
          <span style={{ width: 28 }} />
        )}
        <span>{title}</span>
        {onNext ? (
          <button
            type="button"
            className="dp-nav"
            aria-label="Next month"
            disabled={nextDisabled}
            onClick={onNext}
          >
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
              disabled={max ? day > max : false}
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
