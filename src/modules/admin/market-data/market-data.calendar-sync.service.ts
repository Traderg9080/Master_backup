import type { MarketCalendarSource, MarketDataProvider } from "@prisma/client";
import { prisma } from "../../../lib/prisma";

type CalendarSourceWithProvider = MarketCalendarSource & { provider: MarketDataProvider | null };
type ShowMyTradesEvent = {
  id?: unknown;
  ts?: unknown;
  time?: unknown;
  currency?: unknown;
  impact?: unknown;
  title?: unknown;
  forecast?: unknown;
  previous?: unknown;
  actual?: unknown;
  status?: unknown;
  moved_from?: unknown;
  period?: unknown;
  confidence?: unknown;
};
type ShowMyTradesResponse = {
  events?: unknown;
  server_time?: unknown;
  count?: unknown;
};
type CalendarSourceResult = {
  sourceId: string;
  sourceName: string;
  fetched: number;
  stored: number;
  ok: boolean;
  message: string;
};

export type MarketCalendarSyncResult = {
  success: boolean;
  message: string;
  sourcesProcessed: number;
  eventsFetched: number;
  eventsStored: number;
  results: CalendarSourceResult[];
};

const ALLOWED_CURRENCIES = new Set(["USD", "EUR", "GBP", "JPY", "AUD", "NZD", "CAD", "CHF", "CNY"]);
const CURRENCY_ALIASES: Record<string, string> = {
  US: "USD", USA: "USD", UNITEDSTATES: "USD",
  GB: "GBP", UK: "GBP", UNITEDKINGDOM: "GBP",
  EU: "EUR", EUROZONE: "EUR", EUROAREA: "EUR",
  JP: "JPY", JAPAN: "JPY", AU: "AUD", AUSTRALIA: "AUD",
  NZ: "NZD", NEWZEALAND: "NZD", CA: "CAD", CANADA: "CAD",
  CH: "CHF", SWITZERLAND: "CHF", CN: "CNY", CHINA: "CNY"
};

function normalizedVendor(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function currencyCodes(source: MarketCalendarSource): string[] {
  if (!source.countries.length) return [...ALLOWED_CURRENCIES];
  const values = source.countries.map((entry) => {
    const key = entry.toUpperCase().replace(/[^A-Z]/g, "");
    return ALLOWED_CURRENCIES.has(key) ? key : CURRENCY_ALIASES[key] ?? "";
  }).filter(Boolean);
  const unique = [...new Set(values)];
  if (!unique.length) {
    throw new Error(`Calendar source "${source.name}" has no supported currency codes. Use USD, EUR, GBP, JPY, AUD, NZD, CAD, CHF or CNY.`);
  }
  return unique;
}

function impactLevels(source: MarketCalendarSource): string[] {
  const allowed = new Set(["high", "medium", "low", "holiday"]);
  const values = source.impactLevels.map((item) => item.toLowerCase()).filter((item) => allowed.has(item));
  return [...new Set(values.length ? values : ["high", "medium"] )];
}

function eventDate(event: ShowMyTradesEvent): Date | null {
  if (typeof event.time === "string" && event.time.trim()) {
    const value = new Date(event.time);
    if (!Number.isNaN(value.getTime())) return value;
  }
  const seconds = typeof event.ts === "number" ? event.ts : typeof event.ts === "string" ? Number(event.ts) : NaN;
  if (Number.isFinite(seconds) && seconds > 0) {
    const value = new Date(seconds * 1000);
    if (!Number.isNaN(value.getTime())) return value;
  }
  return null;
}

function safeProviderUrl(provider: MarketDataProvider): URL {
  let url: URL;
  try {
    url = new URL(provider.baseUrl);
  } catch {
    throw new Error(`${provider.name}: the calendar API URL is invalid.`);
  }
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== "showmytrades.com" ||
    url.pathname.replace(/\/+$/, "") !== "/api/public/calendar/v1" ||
    url.username || url.password || url.search || url.hash
  ) {
    throw new Error(`${provider.name}: use https://showmytrades.com/api/public/calendar/v1 as the REST URL.`);
  }
  return url;
}

async function fetchCalendar(source: MarketCalendarSource, provider: MarketDataProvider): Promise<ShowMyTradesEvent[]> {
  if (!normalizedVendor(provider.vendor).includes("showmytrades")) {
    throw new Error(`${provider.vendor} does not have an economic-calendar sync adapter. Use ShowMyTrades Calendar.`);
  }
  const url = safeProviderUrl(provider);
  url.searchParams.set("currency", currencyCodes(source).join(","));
  url.searchParams.set("impact", impactLevels(source).join(","));
  url.searchParams.set("days", "30");
  url.searchParams.set("format", "json");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "TraderWorldAI/1.0" },
      signal: controller.signal,
      redirect: "manual"
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new Error("ShowMyTrades redirected the request. Check the canonical API URL.");
    }
    const bodyText = await response.text();
    let payload: ShowMyTradesResponse | null = null;
    try {
      payload = bodyText ? JSON.parse(bodyText) as ShowMyTradesResponse : null;
    } catch {
      throw new Error("ShowMyTrades returned a non-JSON response.");
    }
    if (response.status === 429) {
      const retryAfter = response.headers.get("retry-after");
      throw new Error(`ShowMyTrades rate limit reached${retryAfter ? `; retry after ${retryAfter} seconds` : ""}.`);
    }
    if (!response.ok) {
      throw new Error(`ShowMyTrades returned HTTP ${response.status}.`);
    }
    if (!payload || !Array.isArray(payload.events)) {
      throw new Error("ShowMyTrades response did not contain a valid events array.");
    }
    return payload.events as ShowMyTradesEvent[];
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("ShowMyTrades calendar request timed out after 20 seconds.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function storeEvents(
  events: ShowMyTradesEvent[],
  source: MarketCalendarSource
): Promise<number> {
  let stored = 0;
  const fetchedAt = new Date();
  for (const event of events) {
    const externalId = text(event.id);
    const title = text(event.title);
    const currency = text(event.currency).toUpperCase();
    const impact = text(event.impact).toUpperCase();
    const eventAt = eventDate(event);
    if (!externalId || !title || !currency || !impact || !eventAt) continue;

    await prisma.marketCalendarEvent.upsert({
      where: {
        calendarSourceId_externalId: {
          calendarSourceId: source.id,
          externalId
        }
      },
      create: {
        externalId,
        calendarSourceId: source.id,
        currency,
        impact,
        title: title.slice(0, 1000),
        eventAt,
        forecast: text(event.forecast).slice(0, 200),
        previous: text(event.previous).slice(0, 200),
        actual: text(event.actual).slice(0, 200),
        status: text(event.status, "scheduled").slice(0, 40),
        movedFrom: text(event.moved_from).slice(0, 80),
        period: text(event.period).slice(0, 120),
        confidence: text(event.confidence).slice(0, 80),
        fetchedAt
      },
      update: {
        currency,
        impact,
        title: title.slice(0, 1000),
        eventAt,
        forecast: text(event.forecast).slice(0, 200),
        previous: text(event.previous).slice(0, 200),
        actual: text(event.actual).slice(0, 200),
        status: text(event.status, "scheduled").slice(0, 40),
        movedFrom: text(event.moved_from).slice(0, 80),
        period: text(event.period).slice(0, 120),
        confidence: text(event.confidence).slice(0, 80),
        fetchedAt
      }
    });
    stored += 1;
  }
  return stored;
}

async function runCalendarSync(): Promise<MarketCalendarSyncResult> {
  const configured = await prisma.marketCalendarSource.findMany({
    where: { enabled: true },
    include: { provider: true },
    orderBy: [{ name: "asc" }]
  });
  const sources = configured.filter((item) => {
    const provider = item.provider;
    return Boolean(provider && provider.enabled && (provider.category === "CALENDAR" || provider.category === "MULTI"));
  });

  if (!sources.length) {
    return {
      success: false,
      message: "No enabled calendar sources with an enabled CALENDAR/MULTI provider were found. Enable ShowMyTrades and the calendar source first.",
      sourcesProcessed: 0,
      eventsFetched: 0,
      eventsStored: 0,
      results: []
    };
  }

  const results: CalendarSourceResult[] = [];
  const providerErrors = new Map<string, string>();
  const providerIds = new Set<string>();
  let eventsFetched = 0;
  let eventsStored = 0;

  // Sources share a process-level request queue so multiple calendar sources do not
  // accidentally hit the no-key upstream feed at the same instant.
  for (const source of sources) {
    const provider = source.provider as MarketDataProvider;
    providerIds.add(provider.id);
    const result: CalendarSourceResult = {
      sourceId: source.id,
      sourceName: source.name,
      fetched: 0,
      stored: 0,
      ok: false,
      message: ""
    };

    try {
      const refreshMs = Math.max(1, source.refreshMinutes) * 60_000;
      const elapsedMs = source.lastFetchedAt ? Date.now() - source.lastFetchedAt.getTime() : Number.POSITIVE_INFINITY;
      if (source.lastFetchedAt && elapsedMs < refreshMs) {
        const waitMinutes = Math.ceil((refreshMs - elapsedMs) / 60_000);
        result.ok = true;
        result.message = `Skipped to respect the ${source.refreshMinutes}-minute refresh interval. Try again in about ${waitMinutes} minute(s).`;
        results.push(result);
        continue;
      }

      const events = await fetchCalendar(source, provider);
      const stored = await storeEvents(events, source);
      const fetchedAt = new Date();
      await prisma.marketCalendarSource.update({ where: { id: source.id }, data: { lastFetchedAt: fetchedAt } });
      await prisma.marketDataProvider.update({ where: { id: provider.id }, data: { lastSyncAt: fetchedAt, lastError: null } });
      result.fetched = events.length;
      result.stored = stored;
      result.ok = true;
      result.message = `${events.length} events fetched; ${stored} stored/updated.`;
      eventsFetched += events.length;
      eventsStored += stored;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown calendar sync error.";
      result.message = message;
      providerErrors.set(provider.id, message.slice(0, 500));
    }
    results.push(result);
  }

  for (const providerId of providerIds) {
    const error = providerErrors.get(providerId);
    if (error) {
      await prisma.marketDataProvider.update({ where: { id: providerId }, data: { lastError: error } });
    }
  }

  const successful = results.filter((item) => item.ok);
  const failures = results.filter((item) => !item.ok);
  const success = successful.length > 0 && failures.length === 0;
  const partial = successful.length > 0 && failures.length > 0;
  const summary = `${eventsFetched} events fetched and ${eventsStored} stored/updated across ${successful.length}/${results.length} calendar sources.`;
  const errorSummary = failures.length ? ` Issues: ${failures.map((item) => `${item.sourceName}: ${item.message}`).join("; ")}` : "";

  return {
    success,
    message: `${partial ? "Calendar sync partially completed. " : success ? "Economic calendar sync completed. " : "Calendar sync failed. "}${summary}${errorSummary}`,
    sourcesProcessed: results.length,
    eventsFetched,
    eventsStored,
    results
  };
}

let inFlightCalendarSync: Promise<MarketCalendarSyncResult> | null = null;

export async function syncShowMyTradesCalendar(): Promise<MarketCalendarSyncResult> {
  if (inFlightCalendarSync) return inFlightCalendarSync;
  const task = runCalendarSync();
  inFlightCalendarSync = task;
  try {
    return await task;
  } finally {
    if (inFlightCalendarSync === task) inFlightCalendarSync = null;
  }
}
