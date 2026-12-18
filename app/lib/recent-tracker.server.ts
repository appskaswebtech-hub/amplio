import type { unauthenticated } from "../shopify.server";

type Admin = Awaited<ReturnType<typeof unauthenticated.admin>>["admin"];

/** The Recently Viewed Tracker app embed (extensions/recently-viewed/blocks/recently-viewed.liquid). */
export const TRACKER_HANDLE = "recently-viewed";

/**
 * Whether the Recently Viewed Tracker app embed is switched on in the live
 * theme (it saves the viewed products on each order). Reads the theme's
 * settings (read_themes). null = couldn't tell (permission not approved yet,
 * or Shopify didn't answer).
 */
export async function recentTrackerOn(admin: Admin): Promise<boolean | null> {
  try {
    const res = await admin.graphql(
      `#graphql
      query RecentTrackerStatus {
        themes(first: 1, roles: [MAIN]) {
          nodes {
            id
            files(filenames: ["config/settings_data.json"], first: 1) {
              nodes { body { ... on OnlineStoreThemeFileBodyText { content } } }
            }
          }
        }
      }`,
    );
    const json = await res.json();
    if ((json as { errors?: unknown }).errors) return null;
    const theme = json.data?.themes?.nodes[0];
    if (!theme) return false;
    const body = theme.files?.nodes[0]?.body as { content?: string } | undefined;
    const content = body?.content;
    if (!content) return false;
    // The file starts with a /* … */ note from Shopify.
    const data = JSON.parse(content.replace(/\/\*[\s\S]*?\*\//g, "")) as {
      current?: unknown;
      presets?: Record<string, unknown>;
    };
    // `current` is the settings, or the name of a preset holding them.
    const current =
      typeof data.current === "string" ? data.presets?.[data.current] : data.current;
    const blocks = (current as { blocks?: Record<string, { type?: string; disabled?: boolean }> } | undefined)
      ?.blocks;
    return Object.values(blocks ?? {}).some(
      (b) =>
        typeof b?.type === "string" &&
        b.type.includes(`/blocks/${TRACKER_HANDLE}/`) &&
        b.disabled !== true,
    );
  } catch {
    return null;
  }
}
