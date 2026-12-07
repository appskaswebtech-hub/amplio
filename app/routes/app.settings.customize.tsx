import { useEffect, useRef, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { StateSaveBar, useResyncOnLoad } from "../components/state-save-bar";
import { Form, useActionData, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { form, getSettings, updateSettings } from "../models/settings.server";
import {
  GeneralCard as SettingsCard,
  ThemeSettingsHeading as SettingsHeading,
  SettingsText,
  SettingsWave,
  GENERAL_STYLE,
  POST_STYLE,
} from "../components/settings-theme";

const HEX = /^#[0-9a-f]{6}$/i;
const PRESETS = [
  { name: "Grey", hex: "#6d7175" },
  { name: "Blue", hex: "#2463eb" },
  { name: "Pink", hex: "#e3268e" },
  { name: "Green", hex: "#108a00" },
  { name: "Purple", hex: "#6b5cf6" },
  { name: "Teal", hex: "#0e9ea4" },
] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return { brandColor: s.brandColor };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const color = form.str(await request.formData(), "brandColor");
  if (!HEX.test(color)) return { ok: false, message: "Pick a color" };
  await updateSettings(session.shop, { brandColor: color.toLowerCase() });
  return { ok: true, message: "Brand color saved" };
};

const STYLE = `
.pp-swatch { width:14px; height:14px; border-radius:3px; display:inline-block; flex:none; }
.pp-swatch.lg { width:24px; height:24px; border-radius:5px; }
.pp-colors { display:flex; flex-direction:column; gap:4px; }
.pp-colors label { display:flex; align-items:center; gap:8px; font-size:13px; cursor:pointer; }
.pp-colors input { margin:0; accent-color:#005bd3; }
.gs-customize-page .pp-colors { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; margin:6px 0; }.gs-customize-page .pp-colors label { gap:10px; padding:11px 12px; border:1px solid #d6e0f7; border-radius:12px; background:linear-gradient(#fff,#f9fbff); color:#1a2a4b; font-size:14px; font-weight:600; }.gs-customize-page .pp-colors label:has(input:checked) { border-color:#8eb7ff; background:linear-gradient(110deg,#edf5ff,#e1eaff); box-shadow:0 2px 4px #2b58a912; }.gs-customize-page .pp-colors input { appearance:none; width:18px; height:18px; flex:none; border:1.5px solid #9baac2; border-radius:50%; background:#fff; }.gs-customize-page .pp-colors input:checked { border:5px solid #0751ff; }.gs-customize-page .pp-colors label:has(input:focus-visible) { outline:2px solid #0751ff; outline-offset:2px; }.gs-customize-page .pp-swatch { width:19px; height:19px; border:1px solid #0000000d; border-radius:5px; box-shadow:0 2px 3px #112a551a; }.gs-customize-page .pp-swatch.lg { width:34px; height:34px; border-radius:9px; }.gs-picker-frame { padding:14px; border:1px solid #d3dff7; border-radius:15px; background:linear-gradient(#fff,#f2f6ff); box-shadow:0 3px 5px #294f9d10; }.gs-picker-frame s-color-picker { display:block; width:100%; }
@media(max-width:1000px) { .gs-customize-page .pp-colors { grid-template-columns:repeat(2,minmax(0,1fr)); } }@media(max-width:400px) { .gs-customize-page .pp-colors { grid-template-columns:minmax(0,1fr); } }

`;

export default function CustomizeSettings() {
  const d = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const shopify = useAppBridge();
  const [color, setColor] = useState(d.brandColor);
  const formRef = useRef<HTMLFormElement>(null);
  useResyncOnLoad(d.brandColor, setColor);

  useEffect(() => {
    if (result) shopify.toast.show(result.message, { isError: !result.ok });
  }, [result, shopify]);

  const preset = PRESETS.find((p) => p.hex === color.toLowerCase());
  const pick = (hex: string) => {
    const v = hex.slice(0, 7).toLowerCase();
    if (HEX.test(v)) setColor(v);
  };

  return (
    <Form
      method="post"
      ref={formRef}
      className="gs-page gs-post-page gs-customize-page"
    >
      <StateSaveBar
        id="customize-save-bar"
        dirty={color.toLowerCase() !== d.brandColor.toLowerCase()}
        onSave={() => formRef.current?.requestSubmit()}
        onDiscard={() => setColor(d.brandColor)}
      />
      <style>{GENERAL_STYLE + POST_STYLE + STYLE}</style>
      <SettingsWave />
      <input type="hidden" name="brandColor" value={color} />
      <s-stack gap="base">
        <SettingsHeading icon="palette">Customize</SettingsHeading>
        <SettingsCard
          heading="Brand Colors"
          description="Set the primary color used across thank-you, post-purchase, and customer account extensions."
        >
          <s-stack gap="small">
            <SettingsText type="strong">Primary color</SettingsText>
            <s-stack direction="inline" gap="small" alignItems="center">
              <span className="pp-swatch lg" style={{ background: color }} />
              <SettingsText>
                {preset ? preset.name : `Custom (${color})`}
              </SettingsText>
            </s-stack>
            <div
              className="pp-colors"
              role="radiogroup"
              aria-label="Primary color"
            >
              {PRESETS.map((p) => (
                <label key={p.name}>
                  <input
                    type="radio"
                    name="preset"
                    checked={preset?.hex === p.hex}
                    onChange={() => setColor(p.hex)}
                  />
                  <span className="pp-swatch" style={{ background: p.hex }} />
                  {p.name}
                </label>
              ))}
            </div>
            <div className="gs-picker-frame" style={{ maxWidth: 250 }}>
              <s-color-picker
                value={color}
                onInput={(e) => pick(e.currentTarget.value)}
                onChange={(e) => pick(e.currentTarget.value)}
              />
            </div>
          </s-stack>
          <SettingsText color="subdued">
            Checkout keeps your store&apos;s default theme so native elements
            (e.g. credit card box) are unchanged.
          </SettingsText>
        </SettingsCard>
      </s-stack>
    </Form>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
