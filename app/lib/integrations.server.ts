import db from "../db.server";
import { getSettings } from "../models/settings.server";
import { decryptToken, encryptToken } from "./webshipper.server";
import { INTEGRATIONS, integrationByKey } from "./integrations";

/** Saved credentials for one provider ({} when not connected). Server only. */
export async function getIntegrationData(shop: string, provider: string): Promise<Record<string, string>> {
  const row = await db.integrationConnection.findUnique({ where: { shop_provider: { shop, provider } } });
  if (!row?.data) return {};
  try {
    return JSON.parse(decryptToken(row.data) || "{}");
  } catch {
    return {};
  }
}

export async function saveIntegrationData(shop: string, provider: string, data: Record<string, string>) {
  const enc = encryptToken(JSON.stringify(data));
  await db.integrationConnection.upsert({
    where: { shop_provider: { shop, provider } },
    create: { shop, provider, data: enc },
    update: { data: enc },
  });
}

export async function deleteIntegration(shop: string, provider: string) {
  await db.integrationConnection.deleteMany({ where: { shop, provider } });
}

/** Which providers are connected for this shop (all required fields filled). */
export async function connectedIntegrations(shop: string) {
  const [rows, s] = await Promise.all([db.integrationConnection.findMany({ where: { shop } }), getSettings(shop)]);
  const connected = new Map<string, Date>();
  for (const r of rows) {
    const def = integrationByKey(r.provider);
    if (!def) continue;
    let data: Record<string, string> = {};
    try {
      data = JSON.parse(decryptToken(r.data) || "{}");
    } catch {
      /* unreadable: not connected */
    }
    // Pages with an Enable switch (the carriers) count only while it is on.
    const enabled = data.enabled == null || data.enabled === "1";
    if (enabled && def.fields.every((f) => !!data[f.key])) connected.set(r.provider, r.updatedAt);
  }
  if (s.slackWebhookUrl) connected.set("slack", new Date(0));
  if (s.webshipperAccount && s.webshipperToken) connected.set("webshipper", s.webshipperCheckedAt ?? new Date(0));
  return INTEGRATIONS.filter((i) => connected.has(i.key)).map((i) => i.key);
}
