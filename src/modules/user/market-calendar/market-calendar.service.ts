import { prisma } from "../../../lib/prisma";
import { syncShowMyTradesCalendar } from "../../admin/market-data/market-data.calendar-sync.service";

export type CalendarImpact = "HIGH" | "MEDIUM" | "LOW" | "HOLIDAY";
export type CalendarEvent = {
  id: string; currency: string; impact: CalendarImpact; title: string; eventAt: string;
  forecast: string; previous: string; actual: string; period: string;
  status: "RELEASED" | "UPCOMING" | "AWAITING"; origin: "PROVIDER" | "LIVE_FEED";
};
export type CalendarResult = {
  events: CalendarEvent[]; total: number; generatedAt: string;
  currencies: string[]; counts: { high: number; medium: number; low: number; holiday: number };
  nextHighImpact: CalendarEvent | null;
  source: { origin: "PROVIDER" | "LIVE_FEED" | "NONE"; providerEvents: number; liveFeedOk: boolean; providerSyncedAt: string | null };
};

const impactOf = (value: string): CalendarImpact => {
  const v = value.toLowerCase();
  if (v.includes("hol")) return "HOLIDAY";
  if (v.includes("high") || v.includes("red") || v === "3") return "HIGH";
  if (v.includes("med") || v.includes("orange") || v === "2") return "MEDIUM";
  return "LOW";
};
const statusOf = (eventAt: Date, actual: string): CalendarEvent["status"] =>
  actual.trim() ? "RELEASED" : eventAt.getTime() > Date.now() ? "UPCOMING" : "AWAITING";

/* -------- keyless live feed: Forex Factory weekly JSON (this week + next week) -------- */
type FeedRow = { title?: string; country?: string; date?: string; impact?: string; forecast?: string; previous?: string };
let feedCache: { at: number; rows: CalendarEvent[]; ok: boolean } | null = null;
let feedInflight: Promise<void> | null = null;
async function fetchWeek(url: string): Promise<CalendarEvent[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9_000);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; TraderWorldAI/1.0)", Accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = (await res.json()) as FeedRow[];
    if (!Array.isArray(rows)) throw new Error("Unexpected calendar payload");
    return rows.flatMap((r, i) => {
      const at = new Date(String(r.date ?? ""));
      const currency = String(r.country ?? "").toUpperCase().trim();
      if (Number.isNaN(at.getTime()) || !r.title || !currency) return [];
      return [{
        id: `ff:${url.includes("next") ? "n" : "t"}:${i}:${at.getTime()}`, currency, impact: impactOf(String(r.impact ?? "")), title: String(r.title).trim(),
        eventAt: at.toISOString(), forecast: String(r.forecast ?? "").trim(), previous: String(r.previous ?? "").trim(), actual: "", period: "",
        status: statusOf(at, ""), origin: "LIVE_FEED" as const
      }];
    });
  } finally { clearTimeout(timer); }
}
async function loadFeed(): Promise<{ rows: CalendarEvent[]; ok: boolean }> {
  if (feedCache && Date.now() - feedCache.at < 15 * 60_000) return feedCache;
  if (!feedInflight) {
    feedInflight = (async () => {
      const settled = await Promise.allSettled([
        fetchWeek("https://nfs.faireconomy.media/ff_calendar_thisweek.json"),
        fetchWeek("https://nfs.faireconomy.media/ff_calendar_nextweek.json")
      ]);
      const rows = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
      if (rows.length) feedCache = { at: Date.now(), rows, ok: true };
      else feedCache = { at: Date.now() - 12 * 60_000, rows: feedCache?.rows ?? [], ok: false }; // retry in ~3 min, keep last good rows
    })().finally(() => { feedInflight = null; });
  }
  await Promise.race([feedInflight, new Promise((r) => setTimeout(r, 10_000))]);
  return feedCache ?? { rows: [], ok: false };
}

/* ---------------- provider (ShowMyTrades) background refresh ---------------- */
let lastKick = 0; let running = false;
function kickProviderSync(latestFetch: Date | null) {
  const now = Date.now();
  const stale = !latestFetch || now - latestFetch.getTime() > 30 * 60_000;
  if (!stale || running || now - lastKick < 10 * 60_000) return;
  lastKick = now; running = true;
  void syncShowMyTradesCalendar().catch(() => undefined).finally(() => { running = false; });
}

export async function getCalendar(input: { from: Date; to: Date; impact?: CalendarImpact; currency?: string }): Promise<CalendarResult> {
  const rows = await prisma.marketCalendarEvent.findMany({
    where: { eventAt: { gte: input.from, lte: input.to } },
    orderBy: { eventAt: "asc" }, take: 600,
    select: { id: true, currency: true, impact: true, title: true, eventAt: true, forecast: true, previous: true, actual: true, period: true, fetchedAt: true }
  });
  const latest = await prisma.marketCalendarEvent.findFirst({ orderBy: { fetchedAt: "desc" }, select: { fetchedAt: true } });
  kickProviderSync(latest?.fetchedAt ?? null);

  const provider: CalendarEvent[] = rows.map((r) => ({
    id: r.id, currency: r.currency.toUpperCase(), impact: impactOf(r.impact), title: r.title, eventAt: r.eventAt.toISOString(),
    forecast: r.forecast, previous: r.previous, actual: r.actual, period: r.period, status: statusOf(r.eventAt, r.actual), origin: "PROVIDER" as const
  }));

  let all = provider; let origin: CalendarResult["source"]["origin"] = provider.length ? "PROVIDER" : "NONE";
  let feedOk = true;
  if (!provider.length) {
    const feed = await loadFeed(); feedOk = feed.ok;
    all = feed.rows.filter((e) => { const t = Date.parse(e.eventAt); return t >= input.from.getTime() && t <= input.to.getTime(); });
    if (all.length) origin = "LIVE_FEED";
  }
  const cur = input.currency?.toUpperCase();
  const events = all.filter((e) => (!input.impact || e.impact === input.impact) && (!cur || e.currency === cur))
    .sort((a, b) => Date.parse(a.eventAt) - Date.parse(b.eventAt)).slice(0, 400);
  const counts = {
    high: all.filter((e) => e.impact === "HIGH").length, medium: all.filter((e) => e.impact === "MEDIUM").length,
    low: all.filter((e) => e.impact === "LOW").length, holiday: all.filter((e) => e.impact === "HOLIDAY").length
  };
  const nextHighImpact = all.filter((e) => e.impact === "HIGH" && Date.parse(e.eventAt) > Date.now())[0] ?? null;
  return {
    events, total: events.length, generatedAt: new Date().toISOString(),
    currencies: [...new Set(all.map((e) => e.currency))].sort(), counts, nextHighImpact,
    source: { origin, providerEvents: provider.length, liveFeedOk: feedOk, providerSyncedAt: latest?.fetchedAt.toISOString() ?? null }
  };
}
