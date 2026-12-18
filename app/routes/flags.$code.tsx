import { readFile } from "node:fs/promises";
import path from "node:path";
import type { LoaderFunctionArgs } from "react-router";

/**
 * GET /flags/<country code> → the 4:3 flag SVG from flag-icons.
 * Served as plain images, so pages that show flags don't load them as code.
 */
const DIR = path.join(process.cwd(), "node_modules", "flag-icons", "flags", "4x3");

export const loader = async ({ params }: LoaderFunctionArgs) => {
  const code = String(params.code ?? "").toLowerCase();
  if (!/^[a-z]{2}(-[a-z]+)?$/.test(code)) return new Response("Not found", { status: 404 });
  try {
    const svg = await readFile(path.join(DIR, `${code}.svg`));
    return new Response(svg, {
      headers: {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
};
