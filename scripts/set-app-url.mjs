// Writes the app URL into every extension's src/config.js so the
// checkout / customer account extensions know where the backend lives.
//
// Usage:
//   npm run set-app-url -- https://your-app.example.com
// Runs automatically on `npm run dev` (see shopify.web.toml), where the
// Shopify CLI provides the tunnel URL as SHOPIFY_APP_URL.
import { readdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const fromArg = process.argv[2];
// `shopify app dev` passes the tunnel URL as HOST (vite.config.ts copies it to
// SHOPIFY_APP_URL later, after this script has run).
const url = (
  fromArg ||
  process.env.SHOPIFY_APP_URL ||
  process.env.HOST ||
  ""
).replace(/\/+$/, "");

if (!/^https:\/\/[^\s/]+/.test(url)) {
  if (fromArg) {
    console.error("Please pass the HTTPS app URL, e.g. npm run set-app-url -- https://my-app.fly.dev");
    process.exit(1);
  }
  // Called from `dev` without a URL: warn but don't block the server.
  console.warn("[set-app-url] SHOPIFY_APP_URL not set; extension config left unchanged.");
  process.exit(0);
}

const root = join(import.meta.dirname, "..", "extensions");
for (const dir of readdirSync(root)) {
  const file = join(root, dir, "src", "config.js");
  if (!existsSync(file)) continue;
  const next =
    `// URL of the PurchasePilot app server (no trailing slash).\n` +
    `// Updated automatically by \`npm run set-app-url -- https://your-app-url\`.\n` +
    `export const APP_URL = ${JSON.stringify(url)};\n`;
  // Only write when it changed, so extensions are not rebuilt for nothing.
  if (readFileSync(file, "utf8") !== next) {
    writeFileSync(file, next);
    console.log(`[set-app-url] ${dir} → ${url}`);
  }
}
