import { Prisma, type InstrumentMarket, type MarketProviderCategory } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import type {
  CalendarSourceInput,
  InstrumentInput,
  MarketKind,
  NewsSourceInput,
  ProviderInput,
  SyncKind
} from "./market-data.validation";
import { encryptMarketApiKey } from "./market-data.crypto.service";
import { listedCommodity, listedInstrument } from "./market-data.asset-search.service";
import { commodityFields } from "./market-data.symbol";
import { testMarketProvider } from "./market-data.provider-test.service";
import { syncMarketauxNews } from "./market-data.news-sync.service";
import { syncMarketPrices } from "./market-data.price-sync.service";
import { syncShowMyTradesCalendar } from "./market-data.calendar-sync.service";

type MarketProviderView = {
  id: string;
  name: string;
  category: MarketProviderCategory;
  vendor: string;
  baseUrl: string;
  enabled: boolean;
  credentialConfigured: boolean;
  rateLimitPerMinute: number;
  refreshSeconds: number;
  priority: number;
  lastSyncAt: Date | null;
  lastError: string | null;
};

const providerView = (provider: {
  id: string; name: string; category: MarketProviderCategory; vendor: string;
  baseUrl: string; enabled: boolean; apiKeyCiphertext: string | null;
  rateLimitPerMinute: number; refreshSeconds: number; priority: number;
  lastSyncAt: Date | null; lastError: string | null;
}): MarketProviderView => ({
  id: provider.id,
  name: provider.name,
  category: provider.category,
  vendor: provider.vendor,
  baseUrl: provider.baseUrl,
  enabled: provider.enabled,
  credentialConfigured: Boolean(provider.apiKeyCiphertext),
  rateLimitPerMinute: provider.rateLimitPerMinute,
  refreshSeconds: provider.refreshSeconds,
  priority: provider.priority,
  lastSyncAt: provider.lastSyncAt,
  lastError: provider.lastError
});

function apiError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

async function audit(
  tx: Prisma.TransactionClient,
  adminId: string,
  action: string,
  recordKey: string,
  metadata?: Prisma.InputJsonValue
): Promise<void> {
  await tx.adminAuditLog.create({
    data: {
      adminId,
      action,
      module: "MARKET_DATA",
      recordKey,
      ...(metadata ? { metadata } : {})
    }
  });
}

async function assertProviderCategory(
  providerId: string,
  required: "PRICES" | "NEWS" | "CALENDAR"
): Promise<void> {
  const provider = await prisma.marketDataProvider.findUnique({
    where: { id: providerId },
    select: { id: true, category: true }
  });
  if (!provider) throw apiError("Selected market data provider was not found.", 400);
  if (provider.category !== required && provider.category !== "MULTI") {
    throw apiError(`Selected provider does not support ${required.toLowerCase()} feeds.`, 400);
  }
}

export async function getMarketDataConfig() {
  const [providersRaw, instrumentsRaw, newsSourcesRaw, calendarSourcesRaw] = await Promise.all([
    prisma.marketDataProvider.findMany({ orderBy: [{ priority: "asc" }, { name: "asc" }] }),
    prisma.marketInstrument.findMany({ orderBy: [{ market: "asc" }, { symbol: "asc" }] }),
    prisma.marketNewsSource.findMany({ orderBy: [{ category: "asc" }, { name: "asc" }] }),
    prisma.marketCalendarSource.findMany({ orderBy: [{ name: "asc" }] })
  ]);

  const providers = providersRaw.map(providerView);
  const instruments = instrumentsRaw.map((entry) => ({ ...entry, providerId: entry.providerId ?? "" }));
  const newsSources = newsSourcesRaw.map((entry) => ({ ...entry, providerId: entry.providerId ?? "" }));
  const calendarSources = calendarSourcesRaw.map((entry) => ({ ...entry, providerId: entry.providerId ?? "" }));

  const syncDates = [
    ...providersRaw.map((entry) => entry.lastSyncAt),
    ...newsSourcesRaw.map((entry) => entry.lastFetchedAt),
    ...calendarSourcesRaw.map((entry) => entry.lastFetchedAt),
    ...instrumentsRaw.map((entry) => entry.priceUpdatedAt)
  ].filter((value): value is Date => value instanceof Date);

  const lastSyncAt = syncDates.length
    ? new Date(Math.max(...syncDates.map((date) => date.getTime())))
    : null;

  return {
    providers,
    instruments,
    newsSources,
    calendarSources,
    overview: {
      // This count means enabled/configured providers; it does not imply live feed health.
      providersOnline: providersRaw.filter((provider) => provider.enabled).length,
      instrumentsTracked: instrumentsRaw.filter((instrument) => instrument.enabled).length,
      newsSourcesActive: newsSourcesRaw.filter((source) => source.enabled).length,
      calendarSourcesActive: calendarSourcesRaw.filter((source) => source.enabled).length,
      lastSyncAt
    }
  };
}

export async function saveProvider(input: ProviderInput, id: string | undefined, adminId: string) {
  const apiKey = input.apiKey?.trim();
  if (input.vendor==="EIA_DAILY" && !apiKey && !id) throw apiError("Add your free EIA API key.",400);
  if (input.vendor==="GOLD_API" && apiKey) throw apiError("Gold API uses no API key. Clear this field.",400);
  const encryptedKey = apiKey ? encryptMarketApiKey(apiKey) : undefined;

  return prisma.$transaction(async (tx) => {
    const common = {
      name: input.name,
      category: input.category,
      vendor: input.vendor,
      baseUrl: input.baseUrl,
      enabled: input.enabled,
      rateLimitPerMinute: input.rateLimitPerMinute,
      refreshSeconds: input.refreshSeconds,
      priority: input.priority
    };

    const provider = id
      ? await tx.marketDataProvider.update({
          where: { id },
          data: { ...common, ...(encryptedKey ? { apiKeyCiphertext: encryptedKey } : {}) }
        })
      : await tx.marketDataProvider.create({
          data: { ...common, apiKeyCiphertext: encryptedKey ?? null }
        });

    await audit(tx, adminId, id ? "UPDATE_PROVIDER" : "CREATE_PROVIDER", provider.id, {
      category: provider.category,
      vendor: provider.vendor,
      enabled: provider.enabled,
      credentialConfigured: Boolean(provider.apiKeyCiphertext)
    });

    return providerView(provider);
  });
}

export async function saveInstrument(input: InstrumentInput, id: string | undefined, adminId: string) {
  await assertProviderCategory(input.providerId, "PRICES");

  const previous = id ? await prisma.marketInstrument.findUnique({ where: { id } }) : null;
  const unchanged = previous && previous.market === input.market && previous.symbol === input.symbol && previous.providerId === input.providerId;
  if (!unchanged) {
    if (!/^[A-Z0-9._:^/=-]{1,80}$/.test(input.symbol)) throw apiError("Choose a listed market symbol.", 400);
    const fields = input.market === "COMMODITIES"
      ? await listedCommodity(input.providerId, input.symbol)
      : await listedInstrument(input.providerId, input.market, input.symbol);
    input = { ...input, ...fields };
  } else if (input.market === "COMMODITIES") {
    input = { ...input, ...commodityFields(input.symbol, previous.quoteCurrency) };
  } else if (["FOREX", "CRYPTO"].includes(input.market) && input.symbol.includes("/")) {
    const [baseCurrency, quoteCurrency] = input.symbol.split("/");
    input = { ...input, baseCurrency, quoteCurrency };
  }
  const duplicate = await prisma.marketInstrument.findFirst({
    where: { market: input.market, symbol: input.symbol, ...(id ? { id: { not: id } } : {}) }, select: { id: true }
  });
  if (duplicate) throw apiError(input.symbol + " already exists in " + input.market + ". Edit the existing instrument.", 409);

  return prisma.$transaction(async (tx) => {
    const data = {
      symbol: input.symbol,
      name: input.name,
      market: input.market as InstrumentMarket,
      baseCurrency: input.baseCurrency,
      quoteCurrency: input.quoteCurrency,
      providerId: input.providerId,
      enabled: input.enabled,
      priceDecimals: input.priceDecimals,
      refreshSeconds: input.refreshSeconds,
      ...(previous && !unchanged && input.market==="COMMODITIES"
        ? {lastPrice:null,bid:null,ask:null,priceUpdatedAt:null} : {})
      // Existing prices must not be relabeled when the price source changes.
    };

    const instrument = id
      ? await tx.marketInstrument.update({ where: { id }, data })
      : await tx.marketInstrument.create({ data });

    await audit(tx, adminId, id ? "UPDATE_INSTRUMENT" : "CREATE_INSTRUMENT", instrument.id, {
      symbol: instrument.symbol,
      market: instrument.market,
      providerId: instrument.providerId,
      enabled: instrument.enabled
    });

    return { ...instrument, providerId: instrument.providerId ?? "" };
  });
}

export async function saveNewsSource(input: NewsSourceInput, id: string | undefined, adminId: string) {
  await assertProviderCategory(input.providerId, "NEWS");

  return prisma.$transaction(async (tx) => {
    const data = {
      name: input.name,
      providerId: input.providerId,
      category: input.category,
      language: input.language,
      region: input.region,
      feedUrl: input.feedUrl,
      enabled: input.enabled,
      refreshMinutes: input.refreshMinutes
    };

    const source = id
      ? await tx.marketNewsSource.update({ where: { id }, data })
      : await tx.marketNewsSource.create({ data });

    await audit(tx, adminId, id ? "UPDATE_NEWS_SOURCE" : "CREATE_NEWS_SOURCE", source.id, {
      providerId: source.providerId,
      category: source.category,
      enabled: source.enabled
    });

    return { ...source, providerId: source.providerId ?? "" };
  });
}

export async function saveCalendarSource(input: CalendarSourceInput, id: string | undefined, adminId: string) {
  await assertProviderCategory(input.providerId, "CALENDAR");

  return prisma.$transaction(async (tx) => {
    const data = {
      name: input.name,
      providerId: input.providerId,
      countries: input.countries,
      impactLevels: input.impactLevels,
      timezone: input.timezone,
      enabled: input.enabled,
      refreshMinutes: input.refreshMinutes
    };

    const source = id
      ? await tx.marketCalendarSource.update({ where: { id }, data })
      : await tx.marketCalendarSource.create({ data });

    await audit(tx, adminId, id ? "UPDATE_CALENDAR_SOURCE" : "CREATE_CALENDAR_SOURCE", source.id, {
      providerId: source.providerId,
      countries: source.countries,
      enabled: source.enabled
    });

    return { ...source, providerId: source.providerId ?? "" };
  });
}

export async function deleteMarketRecord(kind: MarketKind, id: string, adminId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (kind === "providers") {
      await tx.marketDataProvider.delete({ where: { id } });
    } else if (kind === "instruments") {
      await tx.marketInstrument.delete({ where: { id } });
    } else if (kind === "news-sources") {
      await tx.marketNewsSource.delete({ where: { id } });
    } else {
      await tx.marketCalendarSource.delete({ where: { id } });
    }

    await audit(tx, adminId, "DELETE", id, { kind });
  });
}

export async function runProviderTest(id: string, adminId: string) {
  const provider = await prisma.marketDataProvider.findUnique({ where: { id } });
  if (!provider) throw apiError("Market data provider not found.", 404);

  const result = await testMarketProvider(provider);

  await prisma.$transaction(async (tx) => {
    await tx.marketDataProvider.update({
      where: { id },
      data: { lastError: result.ok ? null : result.message }
    });
    await audit(tx, adminId, "TEST_PROVIDER", id, {
      ok: result.ok,
      latencyMs: result.latencyMs ?? null
    });
  });

  return result;
}

export async function requestMarketSync(kind: SyncKind, adminId: string) {
  if (kind === "news") {
    const result = await syncMarketauxNews();
    await prisma.adminAuditLog.create({
      data: {
        adminId,
        action: "SYNC_NEWS",
        module: "MARKET_DATA",
        recordKey: "MARKETAUX",
        metadata: {
          success: result.success,
          sourcesProcessed: result.sourcesProcessed,
          articlesFetched: result.articlesFetched,
          articlesStored: result.articlesStored
        }
      }
    });
    return result;
  }

  if (kind === "prices") {
    const result = await syncMarketPrices();
    await prisma.adminAuditLog.create({
      data: {
        adminId,
        action: "SYNC_PRICES",
        module: "MARKET_DATA",
        recordKey: "MARKET_INSTRUMENTS",
        metadata: {
          success: result.success,
          providersProcessed: result.providersProcessed,
          instrumentsProcessed: result.instrumentsProcessed,
          instrumentsUpdated: result.instrumentsUpdated,
          instrumentsFailed: result.instrumentsFailed
        }
      }
    });
    return result;
  }

  const result = await syncShowMyTradesCalendar();
  await prisma.adminAuditLog.create({
    data: {
      adminId,
      action: "SYNC_CALENDAR",
      module: "MARKET_DATA",
      recordKey: "SHOWMYTRADES_CALENDAR",
      metadata: {
        success: result.success,
        sourcesProcessed: result.sourcesProcessed,
        eventsFetched: result.eventsFetched,
        eventsStored: result.eventsStored
      }
    }
  });
  return result;
}
