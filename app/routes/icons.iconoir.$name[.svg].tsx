import type { LoaderFunctionArgs } from "react-router";
import { iconoirSvg } from "../lib/iconoir.server";

/**
 * Content block icons: an Iconoir icon in a colour, e.g.
 * /icons/iconoir/star.svg?c=323232 (solid: star--solid.svg).
 * Public, because checkout, Thank you and Order status load it as an image.
 */
export const loader = ({ params, request }: LoaderFunctionArgs) => {
  const c = new URL(request.url).searchParams.get("c") ?? "323232";
  const svg = iconoirSvg(String(params.name ?? ""), `#${c}`);
  if (!svg) return new Response("Not found", { status: 404 });
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
    },
  });
};
