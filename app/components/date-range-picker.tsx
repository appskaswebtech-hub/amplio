import { useState } from "react";
import { useSearchParams } from "react-router";
import { PRESETS, presetDays, rangeLabel, type PresetKey } from "../lib/date-range";

/**
 * Date selector like Shopify Analytics: a calendar button with the range name;
 * the popover has presets on the left, start/end dates and a calendar on the
 * right, and Cancel / Apply. Writes ?range= (preset) or ?from=&to= (custom).
 */
type Draft = { key: PresetKey | "custom"; from: string; to: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

export function DateRangePicker({
  id = "date-range",
  range,
}: {
  id?: string;
  range: { key: string; from: string; to: string; label: string };
}) {
  const [params, setParams] = useSearchParams();
  const current: Draft = { key: range.key as Draft["key"], from: range.from, to: range.to };
  const [draft, setDraft] = useState<Draft>(current);
  const today = iso(new Date());

  const pickPreset = (key: PresetKey) => {
    const { from, to } = presetDays(key);
    setDraft({ key, from: iso(from), to: iso(to) });
  };
  const setDays = (from: string, to: string) => {
    if (!isDay(from) || !isDay(to)) return;
    const [a, b] = from <= to ? [from, to] : [to, from];
    // A typed/clicked range that equals a preset keeps the preset's name.
    const match = PRESETS.find((p) => {
      const d = presetDays(p.key);
      return iso(d.from) === a && iso(d.to) === b;
    });
    setDraft({ key: match?.key ?? "custom", from: a, to: b });
  };

  const apply = () => {
    const p = new URLSearchParams(params);
    p.delete("range");
    p.delete("from");
    p.delete("to");
    if (draft.key === "custom") {
      p.set("from", draft.from);
      p.set("to", draft.to);
    } else if (draft.key !== "last_30_days") {
      p.set("range", draft.key);
    }
    setParams(p, { replace: true });
  };

  const draftLabel = draft.key === "custom" ? rangeLabel(draft.from, draft.to) : PRESETS.find((p) => p.key === draft.key)?.label;

  return (
    <>
      <s-button icon="calendar" commandFor={id}>
        {range.label}
      </s-button>
      <s-popover id={id} onShow={() => setDraft(current)} maxInlineSize="720px">
        <s-grid gridTemplateColumns="@container (inline-size > 520px) 180px 1fr, 1fr" gap="none">
          {/* Presets */}
          <s-box
            padding="small"
            borderStyle="none solid none none"
            borderWidth="none base none none"
            borderColor="base"
            maxBlockSize="420px"
            overflow="hidden"
          >
            <s-stack gap="none">
              {PRESETS.map((p) => (
                <s-clickable
                  key={p.key}
                  onClick={() => pickPreset(p.key)}
                  paddingBlock="small-200"
                  paddingInline="small"
                  borderRadius="base"
                  background={draft.key === p.key ? "strong" : "transparent"}
                  accessibilityLabel={`${p.label}${draft.key === p.key ? ", selected" : ""}`}
                >
                  <s-text type={draft.key === p.key ? "strong" : "generic"}>{p.label}</s-text>
                </s-clickable>
              ))}
            </s-stack>
          </s-box>

          {/* Dates + calendar */}
          <s-box padding="base">
            <s-stack gap="base">
              <s-grid gridTemplateColumns="1fr auto 1fr" gap="small" alignItems="end">
                <s-date-field
                  label="Start date"
                  value={draft.from}
                  allow={`--${today}`}
                  onChange={(e) => setDays(e.currentTarget.value, draft.to)}
                />
                <s-box paddingBlockEnd="small-200">
                  <s-icon type="arrow-right" />
                </s-box>
                <s-date-field
                  label="End date"
                  value={draft.to}
                  allow={`--${today}`}
                  onChange={(e) => setDays(draft.from, e.currentTarget.value)}
                />
              </s-grid>
              <s-date-picker
                type="range"
                value={`${draft.from}--${draft.to}`}
                view={draft.to.slice(0, 7)}
                allow={`--${today}`}
                onChange={(e) => {
                  const [a, b] = e.currentTarget.value.split("--");
                  if (a) setDays(a, b || a);
                }}
              />
              <s-text color="subdued">{draftLabel}</s-text>
            </s-stack>
          </s-box>
        </s-grid>

        <s-box padding="small" borderStyle="solid none none none" borderWidth="base none none none" borderColor="base">
          <s-stack direction="inline" justifyContent="end" gap="small">
            <s-button commandFor={id} command="--hide">
              Cancel
            </s-button>
            <s-button variant="primary" commandFor={id} command="--hide" onClick={apply}>
              Apply
            </s-button>
          </s-stack>
        </s-box>
      </s-popover>
    </>
  );
}
