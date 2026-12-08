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
      <input type="hidden" name="brandColor" value={color} />
      <s-stack gap="base">
        <SettingsHeading>Customize</SettingsHeading>
        <SettingsCard
          heading="Brand Colors"
          description="Set the primary color used across thank-you, post-purchase, and customer account extensions."
        >
          <s-stack gap="small">
            <s-choice-list
              label="Primary color"
              values={preset ? [preset.hex] : []}
              onChange={(e) => {
                const v = e.currentTarget.values?.[0];
                if (v) setColor(v);
              }}
            >
              {PRESETS.map((p) => (
                <s-choice key={p.name} value={p.hex}>
                  {p.name}
                </s-choice>
              ))}
            </s-choice-list>
            <s-box inlineSize="260px">
              <s-color-field
                label="Custom color"
                value={color}
                details={preset ? undefined : "Custom color"}
                onInput={(e) => pick(e.currentTarget.value)}
                onChange={(e) => pick(e.currentTarget.value)}
              />
            </s-box>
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
