import type { ShopSettings } from "@prisma/client";
import db from "../db.server";

export type { ShopSettings };

/** Returns the shop's settings, creating the default row on first use. */
export async function getSettings(shop: string): Promise<ShopSettings> {
  return db.shopSettings.upsert({
    where: { shop },
    update: {},
    create: { shop },
  });
}

type Editable = Omit<ShopSettings, "id" | "shop" | "createdAt" | "updatedAt">;

export async function updateSettings(shop: string, data: Partial<Editable>) {
  return db.shopSettings.upsert({
    where: { shop },
    update: data,
    create: { shop, ...data },
  });
}

export function parseJsonArray(value: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/** Helpers for reading typed values out of a submitted form. */
export const form = {
  bool: (fd: FormData, key: string) => fd.get(key) === "true" || fd.get(key) === "on",
  str: (fd: FormData, key: string, fallback = "") =>
    String(fd.get(key) ?? fallback).trim(),
  int: (fd: FormData, key: string, fallback = 0) => {
    const n = parseInt(String(fd.get(key) ?? ""), 10);
    return Number.isFinite(n) ? n : fallback;
  },
  float: (fd: FormData, key: string, fallback = 0) => {
    const n = parseFloat(String(fd.get(key) ?? ""));
    return Number.isFinite(n) ? n : fallback;
  },
};

/** Remembers that a checkout block loaded (at most one write per hour). */
export async function markBlockSeen(
  settings: { shop: string; thankYouSeenAt: Date | null; orderStatusSeenAt: Date | null },
  block: "thankYou" | "orderStatus",
) {
  const field = block === "thankYou" ? "thankYouSeenAt" : "orderStatusSeenAt";
  const last = settings[field];
  if (last && Date.now() - last.getTime() < 3_600_000) return;
  await db.shopSettings
    .update({ where: { shop: settings.shop }, data: { [field]: new Date() } })
    .catch(() => null);
}
