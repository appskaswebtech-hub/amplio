import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { StateSaveBar, useResyncOnLoad } from "../components/state-save-bar";
import { Form, useActionData, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { form, getSettings, updateSettings } from "../models/settings.server";
import { SettingsCard, SettingsHeading } from "../components/settings-ui";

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
    <Form method="post" ref={formRef}>
      <StateSaveBar
        id="customize-save-bar"
        dirty={color.toLowerCase() !== d.brandColor.toLowerCase()}
        onSave={() => formRef.current?.requestSubmit()}
        onDiscard={() => setColor(d.brandColor)}
      />
      <style>{STYLE}</style>
      <input type="hidden" name="brandColor" value={color} />
      <s-stack gap="base">
        <SettingsHeading>Customize</SettingsHeading>
        <SettingsCard
          heading="Brand Colors"
          description="Set the primary color used across thank-you, post-purchase, and customer account extensions."
        >
          <s-stack gap="small">
            <s-text type="strong">Primary color</s-text>
            <s-stack direction="inline" gap="small" alignItems="center">
              <span className="pp-swatch lg" style={{ background: color }} />
              <s-text>{preset ? preset.name : `Custom (${color})`}</s-text>
            </s-stack>
            <div className="pp-colors" role="radiogroup" aria-label="Primary color">
              {PRESETS.map((p) => (
                <label key={p.name}>
                  <input type="radio" name="preset" checked={preset?.hex === p.hex} onChange={() => setColor(p.hex)} />
                  <span className="pp-swatch" style={{ background: p.hex }} />
                  {p.name}
                </label>
              ))}
            </div>
            <div style={{ maxWidth: 220 }}>
              <s-color-picker value={color} onInput={(e) => pick(e.currentTarget.value)} onChange={(e) => pick(e.currentTarget.value)} />
            </div>
          </s-stack>
          <s-text color="subdued">
            Checkout keeps your store&apos;s default theme so native elements (e.g. credit card box) are unchanged.
          </s-text>
        </SettingsCard>
      </s-stack>
    </Form>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
