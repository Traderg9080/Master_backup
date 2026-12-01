import { Prisma, type MarketDataProvider, type MarketNewsSource } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { decryptMarketApiKey } from "./market-data.crypto.service";

type MarketauxEntity = {
  sentiment_score?: unknown;
};

type MarketauxArticle = {
  uuid?: unknown;
  title?: unknown;
  description?: unknown;
  snippet?: unknown;
  url?: unknown;
  image_url?: unknown;
  language?: unknown;
  published_at?: unknown;
  source?: unknown;
  entities?: unknown;
};

type MarketauxResponse = {
  meta?: { found?: unknown; returned?: unknown; limit?: unknown; page?: unknown };
  data?: unknown;
  error?: { code?: unknown; message?: unknown };
};

type NewsCategory = "FOREX" | "CRYPTO";
type SourceResult = {
  sourceId: string;
  sourceName: string;
  category: NewsCategory;
  fetched: number;
  stored: number;
  ok: boolean;
  message: string;
};

export type MarketauxSyncResult = {
  success: boolean;
  message: string;
  sourcesProcessed: number;
  articlesFetched: number;
  articlesStored: number;
  results: SourceResult[];
};

const MARKETaux_HOST = "api.marketaux.com";
const MARKETaux_PATH = "/v1/news/all";
const FREE_PLAN_ARTICLE_LIMIT = 3;

function asText(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function classifyNewsSource(source: MarketNewsSource): NewsCategory | null {
  const value = `${source.category} ${source.name}`.toLowerCase();
  if (value.includes("crypto") || value.includes("cryptocurrency")) return "CRYPTO";
  if (value.includes("forex") || value.includes("foreign exchange") || value.includes("currency")) return "FOREX";
  return null;
}

function createMarketauxUrl(
  source: MarketNewsSource,
  provider: MarketDataProvider,
  apiToken: string,
  category: NewsCategory
): URL {
  const rawUrl = source.feedUrl.trim() || provider.baseUrl.trim() || `https://${MARKETaux_HOST}${MARKETaux_PATH}`;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`News source "${source.name}" has an invalid feed URL.`);
  }

  // Only call the documented Marketaux news endpoint. This prevents a saved feed URL
  // from turning the backend sync button into an arbitrary server-side URL fetch.
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== MARKETaux_HOST ||
    url.pathname.replace(/\/+$/, "") !== MARKETaux_PATH ||
    url.username ||
    url.password
  ) {
    throw new Error(`News source "${source.name}" must use https://${MARKETaux_HOST}${MARKETaux_PATH}.`);
  }

  // The credential is always sourced from the encrypted provider record, never from
  // the source URL or browser payload.
  url.searchParams.delete("api_token");
  url.searchParams.set("api_token", apiToken);
  url.searchParams.set("language", source.language || "en");
  url.searchParams.set("limit", String(FREE_PLAN_ARTICLE_LIMIT));
  url.searchParams.set("filter_entities", "true");
  url.searchParams.set("must_have_entities", "true");
  url.searchParams.set("group_similar", "true");

  if (!url.searchParams.has("entity_types")) {
    url.searchParams.set("entity_types", category === "FOREX" ? "currency" : "cryptocurrency");
  }
  if (!url.searchParams.has("search")) {
    url.searchParams.set(
      "search",
      category === "FOREX"
        ? "forex|foreign exchange|FX market|currency trading|central bank"
        : "cryptocurrency|crypto trading|bitcoin|ethereum|altcoin"
    );
  }

  return url;
}

function safeMarketauxError(status: number, payload: MarketauxResponse | null): string {
  const code = asText(payload?.error?.code);
  const message = asText(payload?.error?.message);

  if (status === 401 || code === "invalid_api_token") {
    return "Marketaux rejected the API token. Re-save the API key in Data Providers and test the provider.";
  }
  if (status === 402 || code === "usage_limit_reached") {
    return "Marketaux daily request allowance has been reached. Wait for the quota to reset or upgrade the Marketaux plan.";
  }
  if (status === 429 || code === "rate_limit_reached") {
    return "Marketaux rate limit reached. Wait before syncing again.";
  }
  if (status === 403 || code === "endpoint_access_restricted") {
    return "Marketaux does not allow this endpoint on the current subscription plan.";
  }
  if (status === 503 || code === "maintenance_mode") {
    return "Marketaux is temporarily in maintenance mode. Try again later.";
  }
  if (message) return `Marketaux returned an error: ${message.slice(0, 240)}`;
  return `Marketaux request failed with HTTP ${status}.`;
}

function parsePublishedAt(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function averageSentiment(entities: unknown): number | null {
  if (!Array.isArray(entities)) return null;
  const values = entities
    .map((entity) => (entity && typeof entity === "object" ? (entity as MarketauxEntity).sentiment_score : undefined))
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

async function fetchMarketauxArticles(
  source: MarketNewsSource,
  provider: MarketDataProvider,
  category: NewsCategory,
  apiToken: string
): Promise<MarketauxArticle[]> {
  const url = createMarketauxUrl(source, provider, apiToken, category);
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
      throw new Error("Marketaux redirected the request. Check the configured canonical API URL.");
    }

    const bodyText = await response.text();
    let payload: MarketauxResponse | null = null;
    try {
      payload = bodyText ? (JSON.parse(bodyText) as MarketauxResponse) : null;
    } catch {
      throw new Error("Marketaux returned a non-JSON response.");
    }

    if (!response.ok) throw new Error(safeMarketauxError(response.status, payload));
    if (payload?.error) throw new Error(safeMarketauxError(response.status, payload));
    if (!Array.isArray(payload?.data)) {
      throw new Error("Marketaux response did not contain a valid data array.");
    }

    return payload.data as MarketauxArticle[];
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Marketaux request timed out after 20 seconds.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function saveArticles(
  articles: MarketauxArticle[],
  source: MarketNewsSource,
  provider: MarketDataProvider,
  category: NewsCategory
): Promise<number> {
  let stored = 0;
  const fetchedAt = new Date();

  for (const article of articles) {
    const externalId = asText(article.uuid);
    const title = asText(article.title);
    const articleUrl = asText(article.url);
    if (!externalId || !title || !articleUrl) continue;

    const entities = Array.isArray(article.entities)
      ? (JSON.parse(JSON.stringify(article.entities)) as Prisma.InputJsonValue)
      : Prisma.JsonNull;

    const data = {
      providerId: provider.id,
      newsSourceId: source.id,
      category,
      title: title.slice(0, 1000),
      description: asText(article.description).slice(0, 10_000),
      snippet: asText(article.snippet).slice(0, 10_000),
      url: articleUrl,
      imageUrl: asText(article.image_url),
      language: asText(article.language, source.language || "en"),
      publishedAt: parsePublishedAt(article.published_at),
      sourceDomain: asText(article.source),
      sentimentScore: averageSentiment(article.entities),
      entities,
      fetchedAt
    };

    await prisma.marketNewsArticle.upsert({
      where: { newsSourceId_externalId: { newsSourceId: source.id, externalId } },
      create: { externalId, ...data },
      update: data
    });
    stored += 1;
  }

  return stored;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runMarketauxNewsSync(): Promise<MarketauxSyncResult> {
  const configuredSources = await prisma.marketNewsSource.findMany({
    where: { enabled: true },
    include: { provider: true },
    orderBy: [{ category: "asc" }, { name: "asc" }]
  });

  const sources = configuredSources.filter((entry) => {
    const provider = entry.provider;
    return Boolean(provider && provider.enabled && (provider.category === "NEWS" || provider.category === "MULTI"));
  });

  if (!sources.length) {
    return {
      success: false,
      message: "No enabled news sources with an enabled NEWS/MULTI provider were found. Enable Marketaux and both news sources first.",
      sourcesProcessed: 0,
      articlesFetched: 0,
      articlesStored: 0,
      results: []
    };
  }

  const results: SourceResult[] = [];
  const lastRequestByProvider = new Map<string, number>();
  let articlesFetched = 0;
  let articlesStored = 0;
  const providerErrors = new Map<string, string>();
  const providerIds = new Set<string>();

  for (const source of sources) {
    const provider = source.provider as MarketDataProvider;
    providerIds.add(provider.id);
    const category = classifyNewsSource(source);
    const baseResult: SourceResult = {
      sourceId: source.id,
      sourceName: source.name,
      category: category ?? "FOREX",
      fetched: 0,
      stored: 0,
      ok: false,
      message: ""
    };

    if (!provider.vendor.toLowerCase().replace(/[^a-z0-9]/g, "").includes("marketaux")) {
      baseResult.message = `Provider ${provider.vendor} has no news sync adapter yet.`;
      results.push(baseResult);
      continue;
    }
    if (!category) {
      baseResult.message = "Source category/name must identify FOREX or CRYPTO.";
      results.push(baseResult);
      continue;
    }
    if (!provider.apiKeyCiphertext) {
      baseResult.message = "Marketaux API key is missing. Save the key in Data Providers.";
      results.push(baseResult);
      continue;
    }

    let apiToken: string;
    try {
      apiToken = decryptMarketApiKey(provider.apiKeyCiphertext);
    } catch {
      baseResult.message = "Could not decrypt the Marketaux API key. Check MARKET_DATA_ENCRYPTION_KEY.";
      results.push(baseResult);
      continue;
    }

    try {
      const previousRequestAt = lastRequestByProvider.get(provider.id);
      if (previousRequestAt !== undefined) {
        const minimumInterval = Math.max(5_000, Math.ceil(60_000 / Math.max(1, provider.rateLimitPerMinute)));
        const elapsed = Date.now() - previousRequestAt;
        if (elapsed < minimumInterval) await wait(minimumInterval - elapsed);
      }

      lastRequestByProvider.set(provider.id, Date.now());
      const articles = await fetchMarketauxArticles(source, provider, category, apiToken);
      const stored = await saveArticles(articles, source, provider, category);

      baseResult.fetched = articles.length;
      baseResult.stored = stored;
      baseResult.ok = true;
      baseResult.message = `${articles.length} articles fetched; ${stored} stored/updated.`;

      await prisma.marketNewsSource.update({ where: { id: source.id }, data: { lastFetchedAt: new Date() } });
      await prisma.marketDataProvider.update({
        where: { id: provider.id },
        data: { lastSyncAt: new Date() }
      });
      articlesFetched += articles.length;
      articlesStored += stored;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown Marketaux sync error.";
      baseResult.message = message;
      providerErrors.set(provider.id, message.slice(0, 500));
    }

    results.push(baseResult);
  }

  for (const providerId of providerIds) {
    const error = providerErrors.get(providerId) ?? null;
    await prisma.marketDataProvider.update({
      where: { id: providerId },
      data: { lastError: error }
    });
  }

  const failures = results.filter((result) => !result.ok);
  const successful = results.filter((result) => result.ok);
  const success = successful.length > 0 && failures.length === 0;
  const partial = successful.length > 0 && failures.length > 0;
  const summary = `${articlesFetched} articles fetched and ${articlesStored} stored/updated across ${successful.length}/${results.length} news sources.`;
  const failureText = failures.length ? ` Issues: ${failures.map((item) => `${item.sourceName}: ${item.message}`).join("; ")}` : "";

  return {
    success,
    message: `${partial ? "News sync partially completed. " : success ? "Marketaux news sync completed. " : "News sync failed. "}${summary}${failureText}`,
    sourcesProcessed: results.length,
    articlesFetched,
    articlesStored,
    results
  };
}

let inFlightSync: Promise<MarketauxSyncResult> | null = null;

export async function syncMarketauxNews(): Promise<MarketauxSyncResult> {
  if (inFlightSync) return inFlightSync;
  const task = runMarketauxNewsSync();
  inFlightSync = task;
  try {
    return await task;
  } finally {
    if (inFlightSync === task) inFlightSync = null;
  }
}
