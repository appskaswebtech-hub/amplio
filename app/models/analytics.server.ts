import db from "../db.server";
import { parseJsonArray } from "./settings.server";
import { labelForAction } from "../lib/shared";
export { labelForAction };

export async function dashboardStats(shop: string, days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const where = { shop, createdAt: { gte: since } };

  const [views, accepts, declines, revenue, surveys, edits, activeOffers] =
    await Promise.all([
      db.offerEvent.count({ where: { ...where, type: "VIEW" } }),
      db.offerEvent.count({ where: { ...where, type: "ACCEPT" } }),
      db.offerEvent.count({ where: { ...where, type: "DECLINE" } }),
      db.offerEvent.aggregate({
        where: { ...where, type: "ACCEPT" },
        _sum: { revenue: true },
      }),
      db.surveyResponse.count({ where }),
      db.orderEditLog.count({ where }),
      db.offer.count({ where: { shop, active: true } }),
    ]);

  return {
    days,
    views,
    accepts,
    declines,
    revenue: revenue._sum.revenue ?? 0,
    conversion: views ? (accepts / views) * 100 : 0,
    surveys,
    edits,
    activeOffers,
  };
}

export async function surveyBreakdown(shop: string, options: string) {
  const rows = await db.surveyResponse.groupBy({
    by: ["answer"],
    where: { shop },
    _count: { _all: true },
  });
  const total = rows.reduce((n, r) => n + r._count._all, 0);
  const known = parseJsonArray(options);
  const counts = new Map(rows.map((r) => [r.answer, r._count._all]));
  const answers = Array.from(new Set([...known, ...counts.keys()]));
  return {
    total,
    rows: answers
      .map((answer) => {
        const count = counts.get(answer) ?? 0;
        return { answer, count, percent: total ? (count / total) * 100 : 0 };
      })
      .sort((a, b) => b.count - a.count),
  };
}

export async function recentActivity(shop: string, take = 8) {
  const [events, edits, surveys] = await Promise.all([
    db.offerEvent.findMany({
      where: { shop, type: "ACCEPT" },
      orderBy: { createdAt: "desc" },
      take,
      include: { offer: { select: { title: true } } },
    }),
    db.orderEditLog.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
      take,
    }),
    db.surveyResponse.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
      take,
    }),
  ]);

  const items = [
    ...events.map((e) => ({
      id: e.id,
      kind: "upsell" as const,
      text: `Upsell accepted: ${e.offer.title}`,
      amount: e.revenue,
      at: e.createdAt,
    })),
    ...edits.map((e) => ({
      id: e.id,
      kind: "edit" as const,
      text: `${e.orderName}: ${labelForAction(e.action)}${e.details ? ` (${e.details})` : ""}`,
      amount: null,
      at: e.createdAt,
    })),
    ...surveys.map((s) => ({
      id: s.id,
      kind: "survey" as const,
      text: `Survey answer: ${s.answer}`,
      amount: null,
      at: s.createdAt,
    })),
  ];
  return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, take);
}
