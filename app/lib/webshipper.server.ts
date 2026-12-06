import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Webshipper connection helpers. The access token is stored encrypted
 * (AES-256-GCM, key derived from the app secret) and never sent to the browser.
 */

function key() {
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) throw new Error("SHOPIFY_API_SECRET is not set");
  return createHash("sha256").update(`webshipper:${secret}`).digest();
}

export function encryptToken(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function decryptToken(stored: string) {
  if (!stored) return "";
  const [v, iv, tag, data] = stored.split(":");
  if (v !== "v1" || !iv || !tag || !data) return "";
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return ""; // secret changed or data corrupted: treat as not connected
  }
}

/** "my-shop", "my-shop.webshipper.io" or a full URL → "my-shop". */
export function normalizeAccount(input: string) {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\.(api\.)?webshipper\.io.*$/, "")
    .replace(/[^a-z0-9-]/g, "");
}

/** Calls a cheap read endpoint to check the account name and token. */
export async function testWebshipper(account: string, token: string) {
  if (!account || !token) return { ok: false as const, error: "Enter the account name and access token first." };
  try {
    const res = await fetch(`https://${account}.api.webshipper.io/v2/carriers?page[size]=1`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.api+json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true as const };
    if (res.status === 401 || res.status === 403)
      return { ok: false as const, error: "Webshipper rejected the token. Check it and its scopes." };
    if (res.status === 404) return { ok: false as const, error: "Account not found. Check the account name." };
    return { ok: false as const, error: `Webshipper answered with status ${res.status}.` };
  } catch {
    return { ok: false as const, error: "Couldn't reach Webshipper. Check the account name." };
  }
}
