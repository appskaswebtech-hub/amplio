import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { parseConditions } from "../lib/strategy-config";
import { strategyReach } from "../lib/strategy-reach.server";

/**
 * Strategy editor → Who sees it → Reach.
 * POST JSON { markets: string[], conditions: Condition[] }
 *   → { reach: { matched, total, since, until } | null }
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const body = (await request.json().catch(() => ({}))) as {
    markets?: unknown;
    conditions?: unknown;
  };
  const markets = (Array.isArray(body.markets) ? body.markets : [])
    .map((m) => String(m).toUpperCase())
    .filter((m) => /^[A-Z]{2}$/.test(m));
  const conditions = parseConditions(JSON.stringify(body.conditions ?? []));
  const reach = await strategyReach(session.shop, markets, conditions).catch(
    (e) => {
      console.error("strategy reach", e);
      return null;
    },
  );
  return Response.json({ reach });
};
