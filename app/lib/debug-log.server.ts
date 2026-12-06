import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Dev-only request log for the extension endpoints: logs/extensions.log.
 * Makes it easy to see whether checkout / customer account extensions reach
 * the server and why a request failed. Does nothing in production.
 */
const enabled = process.env.NODE_ENV !== "production";
const dir = join(process.cwd(), "logs");

export function debugLog(event: string, data: Record<string, unknown> = {}) {
  if (!enabled) return;
  try {
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      join(dir, "extensions.log"),
      `${new Date().toISOString()} ${event} ${JSON.stringify(data)}\n`,
    );
  } catch {
    // Logging must never break a request.
  }
}

/** Wraps a loader/action: logs the request, the status, and any error. */
export function withDebug<A extends { request: Request }>(
  name: string,
  handler: (args: A) => Promise<Response> | Response,
) {
  return async (args: A): Promise<Response> => {
    const { request } = args;
    const url = new URL(request.url);
    const base = {
      method: request.method,
      path: url.pathname + url.search,
      origin: request.headers.get("origin"),
      hasAuth: !!request.headers.get("authorization"),
    };
    try {
      const res = await handler(args);
      debugLog(name, { ...base, status: res.status });
      return res;
    } catch (error) {
      if (error instanceof Response) {
        let body = "";
        try {
          body = (await error.clone().text()).slice(0, 300);
        } catch {
          /* ignore */
        }
        debugLog(name, { ...base, status: error.status, body });
      } else {
        debugLog(name, { ...base, error: String((error as Error)?.stack || error).slice(0, 800) });
      }
      throw error;
    }
  };
}
