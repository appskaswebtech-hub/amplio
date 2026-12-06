import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { debugLog } from "../lib/debug-log.server";

/**
 * Dev-only: extensions POST their runtime errors here so they show up in
 * logs/extensions.log. Disabled in production.
 */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const loader = ({ request }: LoaderFunctionArgs) =>
  new Response(null, { status: request.method === "OPTIONS" ? 204 : 405, headers: CORS });

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (process.env.NODE_ENV === "production") return new Response(null, { status: 404, headers: CORS });

  const body = (await request.text()).slice(0, 4000);
  let data: Record<string, unknown> = { raw: body };
  try {
    data = JSON.parse(body);
  } catch {
    /* keep raw */
  }
  debugLog("client", data);
  return new Response(null, { status: 204, headers: CORS });
};
