import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { debugLog } from "./debug-log.server";

/**
 * Dev only: the Cloudflare tunnel URL changes on every `npm run dev`.
 * When the app server boots it knows the current URL (SHOPIFY_APP_URL), so it
 * writes it into each extension's src/config.js. The Shopify CLI watches those
 * files and rebuilds the extensions automatically.
 */
export function syncExtensionUrl() {
  if (process.env.NODE_ENV === "production") return;
  const url = (process.env.SHOPIFY_APP_URL || "").replace(/\/+$/, "");
  if (!/^https:\/\//.test(url)) return;

  const root = join(process.cwd(), "extensions");
  if (!existsSync(root)) return;

  for (const dir of readdirSync(root)) {
    const file = join(root, dir, "src", "config.js");
    if (!existsSync(file)) continue;
    const next =
      `// URL of the Amplio app server (no trailing slash).\n` +
      `// Updated automatically by \`npm run set-app-url -- https://your-app-url\`.\n` +
      `export const APP_URL = ${JSON.stringify(url)};\n`;
    if (readFileSync(file, "utf8") !== next) {
      writeFileSync(file, next);
      console.log(`[Amplio] ${dir} now calls ${url}`);
      debugLog("sync-extension-url", { dir, url });
    }
  }
}
