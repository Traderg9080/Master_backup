import { commodityCatalog, commodityVendor } from "./market-data.commodities";
import type { MarketDataProvider } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { decryptMarketApiKey } from "./market-data.crypto.service";

import { commodityFields } from "./market-data.symbol";

export type AssetMarket = "FOREX" | "CRYPTO" | "STOCKS" | "INDICES" | "COMMODITIES" | "FUTURES";
export type AssetSearchMode = "single" | "base" | "quote";

type CatalogEntry = {
  symbol: string; // BASE/QUOTE for pairs, ticker for stocks/indices
  name: string;
  base: string;
  quote: string;
};

export type AssetSearchItem = {
  /** Value to store as the instrument symbol (single mode) or the asset code (base/quote mode). */
  symbol: string;
  name: string;
  market: AssetMarket;
  baseCurrency: string;
  quoteCurrency: string;
};

type JsonRecord = Record<string, unknown>;

const CATALOG_TTL_MS = 60 * 60 * 1000;
const catalogCache = new Map<string, { at: number; entries: CatalogEntry[] }>();

const COIN_NAMES: Record<string, string> = {
  BTC: "Bitcoin", ETH: "Ethereum", USDT: "Tether", USDC: "USD Coin", BNB: "BNB", SOL: "Solana",
  XRP: "XRP", ADA: "Cardano", DOGE: "Dogecoin", TRX: "TRON", DOT: "Polkadot", MATIC: "Polygon",
  POL: "Polygon", LTC: "Litecoin", AVAX: "Avalanche", LINK: "Chainlink", SHIB: "Shiba Inu",
  TON: "Toncoin", BCH: "Bitcoin Cash", XLM: "Stellar", ATOM: "Cosmos", UNI: "Uniswap",
  ETC: "Ethereum Classic", NEAR: "NEAR Protocol", APT: "Aptos", ARB: "Arbitrum", OP: "Optimism",
  FIL: "Filecoin", INJ: "Injective", SUI: "Sui", PEPE: "Pepe", FDUSD: "First Digital USD",
  BUSD: "Binance USD", DAI: "Dai", EUR: "Euro", TRY: "Turkish Lira", BRL: "Brazilian Real"
};

let currencyNames: Intl.DisplayNames | null = null;
function currencyName(code: string): string {
  try {
    currencyNames ??= new Intl.DisplayNames(["en"], { type: "currency" });
    const label = currencyNames.of(code);
    if (label && label !== code) return label;
  } catch {
    /* not an ISO currency code */
  }
  return COIN_NAMES[code] ?? code;
}

function assetName(code: string, market: AssetMarket): string {
  if (market === "FOREX") return currencyName(code);
  return COIN_NAMES[code] ?? code;
}

function apiError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function vendorOf(provider: MarketDataProvider): string {
  return provider.vendor.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function httpsBase(provider: MarketDataProvider, allowedHosts: string[]): URL {
  let url: URL;
  try {
    url = new URL(provider.baseUrl);
  } catch {
    throw apiError(`${provider.name}: the configured REST URL is invalid.`, 400);
  }
  if (url.protocol !== "https:" || !allowedHosts.includes(url.hostname.toLowerCase())) {
    throw apiError(`${provider.name}: use the official HTTPS API host for this provider.`, 400);
  }
  return url;
}

async function fetchJson(url: URL, timeoutMs = 20_000): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "TraderWorldAI/1.0" },
      signal: controller.signal,
      redirect: "manual"
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw apiError("Provider redirected the request. Use its canonical API base URL.", 502);
    }
    const text = await response.text();
    let payload: unknown = null;
    try {
      payload = text ? JSON.parse(text) as unknown : null;
    } catch {
      throw apiError("Provider returned a non-JSON response.", 502);
    }
    if (response.status === 429) throw apiError("Provider rate limit reached. Try again shortly.", 429);
    if (!response.ok) throw apiError(`Provider returned HTTP ${response.status}.`, 502);
    const record = asRecord(payload);
    if (record && record.status === "error") {
      throw apiError(str(record.message) || "Provider rejected the request.", 502);
    }
    return payload;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw apiError("Provider request timed out.", 504);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function twelveKey(provider: MarketDataProvider): string {
  if (!provider.apiKeyCiphertext) throw apiError(`${provider.name}: save the Twelve Data API key in Data Providers first.`, 400);
  try {
    return decryptMarketApiKey(provider.apiKeyCiphertext);
  } catch {
    throw apiError(`${provider.name}: could not decrypt the saved API key. Check MARKET_DATA_ENCRYPTION_KEY.`, 500);
  }
}

async function binanceCatalog(provider: MarketDataProvider): Promise<CatalogEntry[]> {
  const base = httpsBase(provider, ["data-api.binance.vision", "api.binance.com"]);
  const url = new URL("/api/v3/exchangeInfo", base.origin);
  url.searchParams.set("permissions", "SPOT");
  const payload = asRecord(await fetchJson(url, 30_000));
  const symbols = Array.isArray(payload?.symbols) ? payload.symbols : [];
  const entries: CatalogEntry[] = [];
  for (const item of symbols) {
    const row = asRecord(item);
    if (!row || row.status !== "TRADING") continue;
    const baseAsset = str(row.baseAsset).toUpperCase();
    const quoteAsset = str(row.quoteAsset).toUpperCase();
    if (!baseAsset || !quoteAsset) continue;
    entries.push({
      symbol: `${baseAsset}/${quoteAsset}`,
      name: `${assetName(baseAsset, "CRYPTO")} / ${assetName(quoteAsset, "CRYPTO")}`,
      base: baseAsset,
      quote: quoteAsset
    });
  }
  return entries;
}

async function twelveDataList(
  provider: MarketDataProvider,
  path: string,
  params: Record<string, string> = {}
): Promise<JsonRecord[]> {
  const base = httpsBase(provider, ["api.twelvedata.com"]);
  const url = new URL(path, base.origin);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set("apikey", twelveKey(provider));
  const payload = asRecord(await fetchJson(url, 30_000));
  const data = Array.isArray(payload?.data) ? payload.data : [];
  return data.map(asRecord).filter((row): row is JsonRecord => row !== null);
}

async function twelveDataCatalog(provider: MarketDataProvider, market: AssetMarket, query: string): Promise<CatalogEntry[]> {
  if (market === "FOREX" || market === "CRYPTO") {
    const rows = await twelveDataList(provider, market === "FOREX" ? "/forex_pairs" : "/cryptocurrencies");
    const entries: CatalogEntry[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const symbol = str(row.symbol).toUpperCase();
      let baseAsset = str(row.currency_base).toUpperCase();
      let quoteAsset = str(row.currency_quote).toUpperCase();
      if (symbol.includes("/")) [baseAsset, quoteAsset] = symbol.split("/");
      if (!symbol || !/^[A-Z0-9]{1,16}$/.test(baseAsset) || !/^[A-Z0-9]{1,16}$/.test(quoteAsset) || seen.has(symbol)) continue;
      seen.add(symbol);
      entries.push({
        symbol,
        name: `${assetName(baseAsset, market)} / ${assetName(quoteAsset, market)}`,
        base: baseAsset,
        quote: quoteAsset
      });
    }
    return entries;
  }

  const path = market === "STOCKS" ? "/stocks" : market === "INDICES" ? "/indices" : market === "COMMODITIES" ? "/commodities" : "/symbol_search";
  const rows = market === "FUTURES"
    ? (await twelveDataList(provider, path, {symbol: query, outputsize: "50"}))
        .filter(row => /\bfutures?\b/i.test(str(row.instrument_type) || str(row.type)))
    : await twelveDataList(provider, path);
  if (market === "FUTURES" && !rows.length) return [];
  if (!rows.length) throw apiError("No " + market + " catalog returned. Check provider support and plan access.", 422);
  const entries: CatalogEntry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const ticker = str(row.symbol).toUpperCase();
    const exchange = str(row.exchange).trim();
    const symbol = market === "STOCKS" && /^[A-Z0-9._-]+$/i.test(exchange) && !ticker.includes(":")
      ? ticker + ":" + exchange.toUpperCase() : ticker;
    if (!ticker || seen.has(symbol) || !/^[A-Z0-9._:^/=-]{1,80}$/.test(symbol)) continue;
    seen.add(symbol);
    entries.push({
      symbol,
      name: `${str(row.name) || str(row.instrument_name) || symbol}${exchange ? ` · ${exchange}` : ""}`,
      base: ticker,
      quote: str(row.currency).toUpperCase()
    });
  }
  return entries;
}

async function loadCatalog(provider: MarketDataProvider, market: AssetMarket, query = ""): Promise<CatalogEntry[]> {
  if (market === "FUTURES" && !query.trim()) return [];
  const cacheKey = `${provider.id}:${vendorOf(provider)}:${provider.baseUrl}:${market}:${market === "FUTURES" ? query.trim().toUpperCase() : ""}`;
  const cached = catalogCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.entries;

  const vendor = vendorOf(provider);
  let entries: CatalogEntry[];
  if (commodityVendor(provider)) {
    if (market!=="COMMODITIES") throw apiError("Select Commodities for this provider.",400);
    entries=commodityCatalog(vendor);
  } else if (vendor.includes("binance")) {
    if (market !== "CRYPTO") throw apiError("Binance Spot only supplies Crypto pairs. Set Asset market to CRYPTO.", 400);
    entries = await binanceCatalog(provider);
  } else if (vendor.includes("twelvedata")) {
    entries = await twelveDataCatalog(provider, market, query);
  } else {
    throw apiError(`${provider.vendor} does not support asset search yet. Use Binance Spot or Twelve Data.`, 400);
  }

  if (catalogCache.size >= 100) catalogCache.delete(catalogCache.keys().next().value!);
  catalogCache.set(cacheKey, { at: Date.now(), entries });
  return entries;
}

function matchScore(entry: CatalogEntry, needle: string): number {
  if (!needle) return 1;
  const sym = entry.symbol.toLowerCase();
  const base = entry.base.toLowerCase();
  const name = entry.name.toLowerCase();
  if (sym === needle || base === needle) return 100;
  if (sym.startsWith(needle) || base.startsWith(needle)) return 80;
  if (name.startsWith(needle)) return 60;
  if (sym.includes(needle) || name.includes(needle)) return 40;
  return 0;
}

const POPULAR_QUOTES = ["USDT", "USD", "USDC", "BTC", "ETH", "EUR", "GBP", "JPY", "INR"];

export async function searchMarketAssets(input: {
  providerId: string;
  market: AssetMarket;
  mode: AssetSearchMode;
  q: string;
  base: string;
  limit: number;
}): Promise<{ items: AssetSearchItem[]; total: number }> {
  const provider = await prisma.marketDataProvider.findUnique({ where: { id: input.providerId } });
  if (!provider) throw apiError("Selected market data provider was not found.", 400);
  if (provider.category !== "PRICES" && provider.category !== "MULTI") {
    throw apiError("Selected provider does not supply prices.", 400);
  }

  const catalog = await loadCatalog(provider, input.market, input.q);
  const needle = input.q.trim().toLowerCase();
  const hasPairs = input.market === "FOREX" || input.market === "CRYPTO";

  if (input.mode === "single") {
    if (hasPairs) {
      // Single = one asset (BTC, USDT, EUR), never a pair like USDT/ARS.
      const reference = vendorOf(provider).includes("binance") ? "USDT" : "USD";
      const assets = new Map<string, number>([[reference, 1]]);
      for (const entry of catalog) {
        if (entry.quote !== reference) continue;
        assets.set(entry.base, (assets.get(entry.base) ?? 0) + 1);

      }
      const rows = [...assets.entries()]
        .map(([code, pairCount]) => {
          const name = assetName(code, input.market);
          const lower = code.toLowerCase();
          let score = 0;
          if (!needle) score = 1;
          else if (lower === needle) score = 100;
          else if (lower.startsWith(needle)) score = 80;
          else if (name.toLowerCase().startsWith(needle)) score = 60;
          else if (lower.includes(needle) || name.toLowerCase().includes(needle)) score = 40;
          return { code, name, score, pairCount };
        })
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score || b.pairCount - a.pairCount || a.code.localeCompare(b.code));
      return {
        total: rows.length,
        items: rows.slice(0, input.limit).map((row) => ({
          symbol: row.code,
          name: row.name,
          market: input.market,
          baseCurrency: row.code,
          quoteCurrency: ""
        }))
      };
    }

    const scored = catalog
      .map((entry) => ({ entry, score: matchScore(entry, needle) }))
      .filter((row) => row.score > 0)
      .sort((a, b) => b.score - a.score || a.entry.symbol.localeCompare(b.entry.symbol));
    return {
      total: scored.length,
      items: scored.slice(0, input.limit).map(({ entry }) => ({
        symbol: entry.symbol,
        name: entry.name,
        market: input.market,
        ...(input.market === "COMMODITIES" ? commodityFields(entry.symbol, entry.quote) : { baseCurrency: "", quoteCurrency: entry.quote })
      }))
    };
  }

  if (!hasPairs) throw apiError("Pairs are only available for Forex and Crypto markets.", 400);

  const side = input.mode; // "base" | "quote"
  const baseFilter = input.base.trim().toUpperCase();

  const codes = new Map<string, number>();
  for (const entry of catalog) {
    if (side === "quote" && baseFilter && entry.base !== baseFilter) continue;
    const code = side === "base" ? entry.base : entry.quote;
    codes.set(code, (codes.get(code) ?? 0) + 1);
  }

  const rows = [...codes.entries()]
    .map(([code, pairCount]) => {
      const name = assetName(code, input.market);
      const lower = code.toLowerCase();
      let score = 0;
      if (!needle) score = 1;
      else if (lower === needle) score = 100;
      else if (lower.startsWith(needle)) score = 80;
      else if (name.toLowerCase().startsWith(needle)) score = 60;
      else if (lower.includes(needle) || name.toLowerCase().includes(needle)) score = 40;
      const popular = side === "quote" ? POPULAR_QUOTES.indexOf(code) : -1;
      return { code, name, score, pairCount, popular };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (side === "quote") {
        const pa = a.popular === -1 ? 999 : a.popular;
        const pb = b.popular === -1 ? 999 : b.popular;
        if (pa !== pb) return pa - pb;
      }
      return b.pairCount - a.pairCount || a.code.localeCompare(b.code);
    });

  return {
    total: rows.length,
    items: rows.slice(0, input.limit).map((row) => ({
      symbol: row.code,
      name: row.name,
      market: input.market,
      baseCurrency: side === "base" ? row.code : baseFilter,
      quoteCurrency: side === "quote" ? row.code : ""
    }))
  };
}

/** Resolve the exact provider pair for a chosen base + quote (returns null when not listed). */
export async function resolveMarketPair(input: {
  providerId: string;
  market: AssetMarket;
  base: string;
  quote: string;
}): Promise<AssetSearchItem | null> {
  const provider = await prisma.marketDataProvider.findUnique({ where: { id: input.providerId } });
  if (!provider) throw apiError("Selected market data provider was not found.", 400);
  const catalog = await loadCatalog(provider, input.market);
  const base = input.base.toUpperCase();
  const quote = input.quote.toUpperCase();
  if (!["FOREX", "CRYPTO"].includes(input.market)) return null;
  const hit = catalog.find((entry) => entry.base === base && entry.quote === quote);
  if (!hit) return null;
  return { symbol: hit.symbol, name: hit.name, market: input.market, baseCurrency: hit.base, quoteCurrency: hit.quote };
}

export async function listedCommodity(providerId: string, symbol: string) {
  const provider = await prisma.marketDataProvider.findUnique({ where: { id: providerId } });
  if (!provider) throw apiError("Price provider not found.", 400);
  const catalog = await loadCatalog(provider, "COMMODITIES");
  const match = catalog.find(entry => entry.symbol === symbol);
  if (!match) throw apiError("Select a complete commodity symbol listed by this provider.", 400);
  return commodityFields(match.symbol, match.quote);
}

export async function listedInstrument(providerId: string, market: AssetMarket, symbol: string) {
  const provider = await prisma.marketDataProvider.findUnique({ where: { id: providerId } });
  if (!provider) throw apiError("Price provider not found.", 400);
  const entries = await loadCatalog(provider, market, symbol);
  if (market === "FOREX" || market === "CRYPTO") {
    const reference = vendorOf(provider).includes("binance") ? "USDT" : "USD";
    if (!symbol.includes("/")) {
      if (symbol !== reference && !entries.some(e => e.base === symbol && e.quote === reference))
        throw apiError("No direct " + symbol + "/" + reference + " quote. Select a listed pair instead.", 400);
      return { baseCurrency: symbol, quoteCurrency: "" };
    }
    const pair = entries.find(e => e.symbol === symbol);
    if (!pair) throw apiError("Select a listed base and quote pair.", 400);
    return { baseCurrency: pair.base, quoteCurrency: pair.quote };
  }
  const match = entries.find(e => e.symbol === symbol);
  if (!match) throw apiError("Select an instrument from this provider's catalog.", 400);
  return { baseCurrency: "", quoteCurrency: match.quote };
}
