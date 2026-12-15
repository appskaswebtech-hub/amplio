import jwt from "jsonwebtoken";

/**
 * Helpers for the post-purchase (checkout_post_purchase) extension endpoints.
 * Those requests are not signed with an App Bridge session token. Instead the
 * extension forwards `inputData.token`, a JWT Shopify signs with the app secret.
 */

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "7200",
};

export function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS, ...init.headers },
  });
}

export function preflight(request: Request) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  return json({ error: "Method not allowed" }, { status: 405 });
}

interface PostPurchaseClaims {
  dest?: string;
  input_data?: {
    shop?: { domain?: string };
    initialPurchase?: {
      referenceId?: string;
      lineItems?: Array<{
        quantity?: number;
        product?: { id?: string | number; variant?: { id?: string | number } | null } | null;
        variant?: { id?: string | number } | null;
      } | null>;
    };
  };
}

/** Verifies the Shopify-signed token and returns the shop domain it is for. */
export function verifyPostPurchaseToken(request: Request) {
  const header = request.headers.get("Authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "");
  if (!token) throw json({ error: "Missing token" }, { status: 401 });

  let claims: PostPurchaseClaims;
  try {
    claims = jwt.verify(token, process.env.SHOPIFY_API_SECRET || "") as PostPurchaseClaims;
  } catch {
    throw json({ error: "Invalid token" }, { status: 401 });
  }

  const shop = (claims.input_data?.shop?.domain || claims.dest || "").replace(
    /^https?:\/\//,
    "",
  );
  if (!shop) throw json({ error: "Token has no shop" }, { status: 401 });

  // Products of the purchase, as Shopify signed them (not what the client says).
  const productIds = (claims.input_data?.initialPurchase?.lineItems ?? [])
    .map((l) => l?.product?.id)
    .filter((id): id is string | number => id !== undefined && id !== null && id !== "")
    .map((id) => (String(id).startsWith("gid://") ? String(id) : `gid://shopify/Product/${id}`));

  // Units per product and the variants bought, for the quantity / variant filters.
  const lines = claims.input_data?.initialPurchase?.lineItems ?? [];
  const quantities: Record<string, number> = {};
  const variantIds: string[] = [];
  for (const l of lines) {
    const pid = l?.product?.id;
    if (pid !== undefined && pid !== null && pid !== "") {
      const gid = String(pid).startsWith("gid://") ? String(pid) : `gid://shopify/Product/${pid}`;
      quantities[gid] = (quantities[gid] ?? 0) + Math.max(0, Number(l?.quantity) || 0);
    }
    const vid = l?.product?.variant?.id ?? l?.variant?.id;
    if (vid !== undefined && vid !== null && vid !== "")
      variantIds.push(String(vid).startsWith("gid://") ? String(vid) : `gid://shopify/ProductVariant/${vid}`);
  }

  return {
    shop,
    referenceId: claims.input_data?.initialPurchase?.referenceId,
    productIds,
    // Only when Shopify sent the lines; otherwise the filters that need them are skipped.
    quantities: lines.length ? quantities : undefined,
    variantIds: variantIds.length ? variantIds : undefined,
  };
}

/** Signs the changeset that `applyChangeset` sends to Shopify. */
export function signChangeset(referenceId: string, changes: unknown[]) {
  return jwt.sign(
    {
      iss: process.env.SHOPIFY_API_KEY,
      jti: crypto.randomUUID(),
      iat: Date.now(),
      sub: referenceId,
      changes,
    },
    process.env.SHOPIFY_API_SECRET || "",
  );
}
