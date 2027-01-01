import { prisma } from "../../../lib/prisma";
import { syncMarketPrices } from "../../admin/market-data/market-data.price-sync.service";

const WATCHLIST_TABLE = '"UserMarketWatchlist"';
import { USER_VISIBLE_MARKETS, type UserMarket, supportsPairs, marketDisplay } from "./market-types";

/**
 * User discovery is intentionally limited to instruments created/configured by Admin.
 * Users can search and save these instruments, but cannot create provider symbols or
 * bypass Admin provider/instrument enablement.
 */
export async function searchUserMarketInstruments(input: { q?: string; market?: UserMarket; limit?: number }) {
  const q = input.q?.trim();
  const instruments = await prisma.marketInstrument.findMany({
    where: {
      enabled: true,
      market: input.market ? input.market : { in: [...USER_VISIBLE_MARKETS] },
      provider: { is: { enabled: true, category: { in: ["PRICES", "MULTI"] } } },
      ...(q ? {
        OR: [
          { symbol: { contains: q, mode: "insensitive" } },
          { name: { contains: q, mode: "insensitive" } },
          { baseCurrency: { contains: q, mode: "insensitive" } },
          { quoteCurrency: { contains: q, mode: "insensitive" } }
        ]
      } : {})
    },
    orderBy: [{ market: "asc" }, { symbol: "asc" }],
    take: Math.min(Math.max(input.limit ?? 50, 1), 100),
    select: {
      id: true, symbol: true, name: true, market: true, baseCurrency: true,
      quoteCurrency: true, lastPrice: true, bid: true, ask: true,
      priceDecimals: true, priceUpdatedAt: true, refreshSeconds: true,
      provider: { select: { name: true, vendor: true, refreshSeconds: true } }
    }
  });
  const now = Date.now();
  return instruments.map((item) => {
    const updatedAt = item.priceUpdatedAt?.getTime() ?? null;
    const freshnessWindow = Math.max(30, item.refreshSeconds || item.provider?.refreshSeconds || 60) * 2_000;
    const freshness = item.lastPrice == null ? "NO_DATA" : item.provider?.vendor !== "EIA_DAILY" && updatedAt !== null && now - updatedAt <= freshnessWindow ? "FRESH" : "STALE";
    return { ...item, ...marketDisplay(item), freshness };
  });
}


export async function getUserMarketOverview() {
  const [instruments, news, calendar] = await Promise.all([
    prisma.marketInstrument.findMany({
      where: {
        enabled: true,
        market: { in: [...USER_VISIBLE_MARKETS] },
        provider: { is: { enabled: true, category: { in: ["PRICES", "MULTI"] } } }
      },
      orderBy: [{ market: "asc" }, { symbol: "asc" }],
      select: {
        id: true, symbol: true, name: true, market: true, baseCurrency: true, quoteCurrency: true,
        lastPrice: true, bid: true, ask: true, priceDecimals: true, priceUpdatedAt: true, refreshSeconds: true,
        provider: { select: { name: true, vendor: true, refreshSeconds: true } }
      }
    }),
    prisma.marketNewsArticle.findMany({
      orderBy: [{ publishedAt: "desc" }, { fetchedAt: "desc" }], take: 12,
      select: { id: true, category: true, title: true, description: true, snippet: true, url: true, imageUrl: true, language: true, publishedAt: true, sourceDomain: true, sentimentScore: true, fetchedAt: true }
    }),
    prisma.marketCalendarEvent.findMany({
      where: { eventAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
      orderBy: { eventAt: "asc" }, take: 20,
      select: { id: true, currency: true, impact: true, title: true, eventAt: true, forecast: true, previous: true, actual: true, status: true, period: true, fetchedAt: true }
    })
  ]);

  const now = Date.now();
  const mappedInstruments = instruments.map((item) => {
    const refreshedAt = item.priceUpdatedAt?.getTime() ?? null;
    const freshnessWindow = Math.max(30, item.refreshSeconds || item.provider?.refreshSeconds || 60) * 2_000;
    const freshness = item.lastPrice == null ? "NO_DATA" : item.provider?.vendor !== "EIA_DAILY" && refreshedAt !== null && now - refreshedAt <= freshnessWindow ? "FRESH" : "STALE";
    return { ...item, ...marketDisplay(item), freshness };
  });
  const timestamps = instruments.map((item) => item.priceUpdatedAt).filter((value): value is Date => value instanceof Date);
  const latestPriceUpdate = timestamps.length ? new Date(Math.max(...timestamps.map((value) => value.getTime()))) : null;

  return {
    instruments: mappedInstruments,
    news,
    calendar,
    meta: {
      instrumentsCount: mappedInstruments.length,
      pricedInstrumentsCount: mappedInstruments.filter((item) => item.lastPrice !== null).length,
      latestPriceUpdate,
      source: "DATABASE_SYNC",
      generatedAt: new Date()
    }
  };
}

export async function getUserWatchlist(userId: string) {
  const rows = await prisma.userMarketWatchlist.findMany({
    where: {
      userId,
      instrument: {
        enabled: true,
        market: { in: [...USER_VISIBLE_MARKETS] },
        provider: { is: { enabled: true, category: { in: ["PRICES", "MULTI"] } } }
      }
    },
    orderBy: { createdAt: "desc" },
    select: {
      instrument: {
        select: {
          id: true, symbol: true, name: true, market: true, baseCurrency: true,
          quoteCurrency: true, lastPrice: true, bid: true, ask: true,
          priceDecimals: true, priceUpdatedAt: true
        }
      }
    }
  });
  const adminItems = rows.map((row) => ({ ...row.instrument, ...marketDisplay(row.instrument), isCustom: false }));
  const customItems = await getUserCustomInstruments(userId);
  return [...adminItems, ...customItems];
}

export async function addUserWatchlist(userId: string, instrumentId: string) {
  const instrument = await prisma.marketInstrument.findFirst({
    where: {
      id: instrumentId,
      enabled: true,
      market: { in: [...USER_VISIBLE_MARKETS] },
      provider: { is: { enabled: true, category: { in: ["PRICES", "MULTI"] } } }
    },
    select: { id: true }
  });
  if (!instrument) throw Object.assign(new Error("This market instrument is not available."), { status: 404 });
  await prisma.userMarketWatchlist.upsert({
    where: { userId_instrumentId: { userId, instrumentId } },
    create: { userId, instrumentId },
    update: {}
  });
  return getUserWatchlist(userId);
}

export async function removeUserWatchlist(userId: string, instrumentId: string) {
  await prisma.userMarketWatchlist.deleteMany({ where: { userId, instrumentId } });
}


export async function getInstrumentPriceHistory(instrumentId: string, range: string) {
  const hours = range === "7d" ? 168 : range === "30d" ? 720 : 24;
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);
  const rows = await prisma.marketPriceHistory.findMany({
    where: { instrumentId, sampledAt: { gte: since } },
    orderBy: { sampledAt: "asc" },
    select: { price: true, sampledAt: true }
  });
  if (!rows.length) return { points: [], change24h: null, percentChange24h: null, sampleCount: 0 };
  const now = Date.now();
  const cutoff24h = now - 24 * 60 * 60 * 1000;
  const baseline = rows.find((row) => row.sampledAt.getTime() <= cutoff24h);
  const latest = rows[rows.length - 1];
  const change24h = baseline ? latest.price - baseline.price : null;
  const percentChange24h = baseline && baseline.price !== 0 ? (change24h! / baseline.price) * 100 : null;
  const bucketMs = range === "30d" ? 60 * 60 * 1000 : range === "7d" ? 15 * 60 * 1000 : 5 * 60 * 1000;
  const buckets = new Map<number, { time: Date; open: number; high: number; low: number; close: number }>();
  for (const row of rows) {
    const key = Math.floor(row.sampledAt.getTime() / bucketMs) * bucketMs;
    const existing = buckets.get(key);
    if (!existing) buckets.set(key, { time: new Date(key), open: row.price, high: row.price, low: row.price, close: row.price });
    else { existing.high = Math.max(existing.high, row.price); existing.low = Math.min(existing.low, row.price); existing.close = row.price; }
  }
  return { points: [...buckets.values()], change24h, percentChange24h, sampleCount: rows.length };
}


/**
 * User-owned instruments are deliberately separate from MarketInstrument.
 * They never enter the Admin catalogue and are visible only to their owner.
 */
import { decryptMarketApiKey } from "../../admin/market-data/market-data.crypto.service";

function cleanCustomSymbol(value: string, market: "FOREX" | "CRYPTO") {
  const raw = value.trim().toUpperCase().replace(/\s+/g, "");
  if (market === "FOREX") {
    const compact = raw.replace(/[^A-Z]/g, "");
    if (!/^[A-Z]{6}$/.test(compact)) throw Object.assign(new Error("Enter a valid six-letter Forex pair, for example EURUSD."), { status: 400 });
    return { symbol: `${compact.slice(0,3)}/${compact.slice(3)}`, baseCurrency: compact.slice(0,3), quoteCurrency: compact.slice(3) };
  }
  const compact = raw.replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z0-9]{2,20}$/.test(compact)) throw Object.assign(new Error("Enter a valid crypto symbol, for example BTCUSDT or BTC."), { status: 400 });
  return { symbol: compact, baseCurrency: compact.replace(/USDT$|USD$|BTC$/,""), quoteCurrency: compact.endsWith("USDT") ? "USDT" : compact.endsWith("USD") ? "USD" : "" };
}

async function getCustomProvider(market: "FOREX" | "CRYPTO") {
  const providers = await prisma.marketDataProvider.findMany({
    where: { enabled: true, category: { in: ["PRICES", "MULTI"] } },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }]
  });
  const provider = providers.find((p) => {
    const vendor = p.vendor.toLowerCase().replace(/[^a-z0-9]/g, "");
    return market === "CRYPTO" ? vendor.includes("binance") : vendor.includes("twelvedata");
  });
  if (!provider) throw Object.assign(new Error(market === "CRYPTO" ? "No enabled Binance price provider is configured by Admin." : "No enabled Twelve Data price provider is configured by Admin."), { status: 503 });
  return provider;
}

async function fetchCustomPrice(provider: any, market: "FOREX" | "CRYPTO", symbol: string): Promise<number> {
  let url: URL;
  if (market === "CRYPTO") {
    url = new URL("https://data-api.binance.vision/api/v3/ticker/price");
    const normalized = symbol.replace(/[^A-Z0-9]/g, "");
    const quoteSymbol = /(?:USDT|BUSD|USDC|USD|BTC|ETH)$/.test(normalized) ? normalized : `${normalized}USDT`;
    url.searchParams.set("symbol", quoteSymbol);
  } else {
    if (!provider.apiKeyCiphertext) throw Object.assign(new Error("Twelve Data API key is not configured."), { status: 503 });
    const key = decryptMarketApiKey(provider.apiKeyCiphertext);
    url = new URL("https://api.twelvedata.com/price");
    url.searchParams.set("symbol", symbol.replace("-", "/"));
    url.searchParams.set("apikey", key);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    const payload = await response.json() as Record<string, unknown>;
    if (!response.ok || payload.status === "error" || payload.code) {
      throw Object.assign(new Error(String(payload.message ?? payload.msg ?? "Provider does not support this symbol.")), { status: 422 });
    }
    const price = Number(payload.price);
    if (!Number.isFinite(price) || price <= 0) throw Object.assign(new Error("Provider did not return a valid price for this symbol."), { status: 422 });
    return price;
  } finally { clearTimeout(timer); }
}

export async function addUserCustomInstrument(userId: string, input: { symbol: string; market: "FOREX" | "CRYPTO" }) {
  const normalized = cleanCustomSymbol(input.symbol, input.market);
  const provider = await getCustomProvider(input.market);
  const price = await fetchCustomPrice(provider, input.market, normalized.symbol);
  const symbol = normalized.symbol;
  const name = input.market === "FOREX" ? `${normalized.baseCurrency} / ${normalized.quoteCurrency}` : normalized.baseCurrency || symbol;
  const existing = await prisma.userCustomMarketInstrument.findUnique({
    where: { userId_symbol_market: { userId, symbol, market: input.market } }
  });
  if (existing) {
    await prisma.userCustomMarketInstrument.update({ where: { id: existing.id }, data: { lastPrice: price, priceUpdatedAt: new Date(), providerId: provider.id } });
    await prisma.userCustomMarketPriceHistory.create({ data: { instrumentId: existing.id, price } });
    return { ...(await prisma.userCustomMarketInstrument.findUnique({ where: { id: existing.id } })), freshness: "FRESH", isCustom: true };
  }
  const created = await prisma.userCustomMarketInstrument.create({
    data: {
      userId, symbol, name, market: input.market, baseCurrency: normalized.baseCurrency,
      quoteCurrency: normalized.quoteCurrency, providerId: provider.id, lastPrice: price, priceUpdatedAt: new Date(),
      priceHistory: { create: { price } }
    }
  });
  return { ...created, freshness: "FRESH", isCustom: true };
}

export async function getUserCustomInstruments(userId: string) {
  const rows = await prisma.userCustomMarketInstrument.findMany({ where: { userId }, include: { provider: true }, orderBy: { createdAt: "desc" } });
  for (const row of rows) {
    if (!row.provider?.enabled) continue;
    try {
      const latest = await fetchCustomPrice(row.provider, row.market as "FOREX" | "CRYPTO", row.symbol);
      await prisma.$transaction([
        prisma.userCustomMarketInstrument.update({ where: { id: row.id }, data: { lastPrice: latest, priceUpdatedAt: new Date() } }),
        prisma.userCustomMarketPriceHistory.create({ data: { instrumentId: row.id, price: latest } })
      ]);
      row.lastPrice = latest;
      row.priceUpdatedAt = new Date();
    } catch { /* Preserve the last verified quote and expose its stale status. */ }
  }
  const now = Date.now();
  return rows.map((row) => ({
    ...row, isCustom: true,
    freshness: row.lastPrice == null ? "NO_DATA" : row.priceUpdatedAt && now - row.priceUpdatedAt.getTime() < 120000 ? "FRESH" : "STALE"
  }));
}

export async function removeUserCustomInstrument(userId: string, id: string) {
  await prisma.userCustomMarketInstrument.deleteMany({ where: { id, userId } });
}

export async function getUserCustomInstrumentHistory(userId: string, id: string, range: string) {
  const hours = range === "7d" ? 168 : range === "30d" ? 720 : 24;
  const rows = await prisma.userCustomMarketPriceHistory.findMany({
    where: { instrumentId: id, instrument: { userId } , sampledAt: { gte: new Date(Date.now() - hours * 3600000) } },
    orderBy: { sampledAt: "asc" }, select: { price: true, sampledAt: true }
  });
  return { points: rows.map((r) => ({ time: r.sampledAt, open: r.price, high: r.price, low: r.price, close: r.price })), sampleCount: rows.length, change24h: null, percentChange24h: null };
}


/* ------------------------------------------------------------------ */
/* Live ticker: every Admin-listed instrument (single OR pair) + the    */
/* user's private additions, with live price, 24h change and sparkline. */
/* ------------------------------------------------------------------ */
const LIVE_REFRESH_MIN_MS = 15_000; // protects provider rate limits (Twelve Data / Binance)
let lastLiveRefreshAt = 0;
let liveRefreshRunning = false;
const customRefreshAt = new Map<string, number>();

/** Runs the provider sync in the background so the ticker response never waits on a slow provider. */
function kickLiveRefresh(): Promise<void> | null {
  const now = Date.now();
  if (liveRefreshRunning || now - lastLiveRefreshAt < LIVE_REFRESH_MIN_MS) return null;
  lastLiveRefreshAt = now; liveRefreshRunning = true;
  return syncMarketPrices().then(() => undefined, () => undefined).finally(() => { liveRefreshRunning = false; });
}

function kickCustomRefresh(userId: string): void {
  const now = Date.now();
  if (now - (customRefreshAt.get(userId) ?? 0) < LIVE_REFRESH_MIN_MS) return;
  customRefreshAt.set(userId, now);
  void getUserCustomInstruments(userId).catch(() => undefined); // fetches live + stores price & history
}

function downsample(values: number[], max = 32): number[] {
  if (values.length <= max) return values;
  const step = (values.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => values[Math.round(i * step)]);
}

/* ---------- Direct provider access (real API data, not only stored samples) ---------- */
async function httpJson(url: URL, timeoutMs = 8_000): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    const payload: any = await response.json();
    const isErr = payload && typeof payload === "object" && !Array.isArray(payload) && (payload.status === "error" || payload.code);
    if (!response.ok || isErr) {
      const providerMessage = String(payload?.message ?? payload?.msg ?? `Provider HTTP ${response.status}`);
      const rateLimited = response.status === 429 || response.status === 418 || /too many requests|too much request|rate.?limit|request limit|api credits?.*(?:used|exceed|exhaust)|(?:used|exceeded|exhausted).*api credits?/i.test(providerMessage);
      const retryAfterHeader = Number(response.headers.get("retry-after"));
      const retryAfterMs = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
        ? Math.min(retryAfterHeader * 1000, 15 * 60_000)
        : 60_000;
      throw Object.assign(
        new Error(rateLimited ? "Market data provider rate limit reached." : providerMessage),
        { status: response.status, code: rateLimited ? "MARKET_PROVIDER_RATE_LIMIT" : "MARKET_PROVIDER_ERROR", retryAfterMs }
      );
    }
    return payload;
  } finally { clearTimeout(timer); }
}

/** Binance symbol for an instrument. Single asset BTC -> BTCUSDT, pair ETH/USDT -> ETHUSDT, USDT -> fixed 1. */
function binanceSymbol(item: { symbol: string; quoteCurrency?: string | null }): string {
  const code = String(item.symbol).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const single = !String(item.symbol).includes("/") && !item.quoteCurrency;
  if (!single) return code;
  return code === "USDT" ? "USDT_REF" : `${code}USDT`;
}

type Stat = { price: number; pct: number; open: number };
const binanceStatCache = new Map<string, { at: number; v: Stat }>();
async function fetchBinanceStats(symbols: string[]): Promise<Map<string, Stat>> {
  const out = new Map<string, Stat>();
  const now = Date.now();
  const need = [...new Set(symbols)].filter((sym) => {
    const c = binanceStatCache.get(sym);
    if (c && now - c.at < 4_000) { out.set(sym, c.v); return false; }
    return true;
  });
  if (!need.length) return out;
  const apply = (rows: any[]) => {
    for (const r of rows) {
      const price = Number(r.lastPrice); const pct = Number(r.priceChangePercent); const open = Number(r.openPrice);
      if (r.symbol && Number.isFinite(price) && price > 0) {
        const v = { price, pct: Number.isFinite(pct) ? pct : 0, open: Number.isFinite(open) && open > 0 ? open : price };
        binanceStatCache.set(r.symbol, { at: Date.now(), v }); out.set(r.symbol, v);
      }
    }
  };
  try {
    const url = new URL("https://data-api.binance.vision/api/v3/ticker/24hr");
    url.searchParams.set("symbols", JSON.stringify(need));
    apply(await httpJson(url));
  } catch {
    // One bad symbol rejects the whole batch, so retry each one alone.
    await Promise.allSettled(need.map(async (sym) => {
      const url = new URL("https://data-api.binance.vision/api/v3/ticker/24hr");
      url.searchParams.set("symbol", sym); apply([await httpJson(url)]);
    }));
  }
  return out;
}

/** USDT in USD, derived from the live USDC/USDT market (USDC is a USD stablecoin): 1 / (USDT per USDC). */
async function usdtUsdStat(): Promise<Stat | null> {
  const map = await fetchBinanceStats(["USDCUSDT"]).catch(() => new Map<string, Stat>());
  const st = map.get("USDCUSDT");
  if (!st || st.price <= 0) return null;
  const last = 1 / st.price; const open = 1 / st.open;
  return { price: last, open, pct: open ? ((last - open) / open) * 100 : 0 };
}

const sparkCache = new Map<string, { at: number; v: number[] }>();
async function fetchBinanceSpark(sym: string): Promise<number[]> {
  const c = sparkCache.get(sym);
  if (c && Date.now() - c.at < 60_000) return c.v;
  const invert = sym === "USDT_REF";
  const url = new URL("https://data-api.binance.vision/api/v3/klines");
  url.searchParams.set("symbol", invert ? "USDCUSDT" : sym); url.searchParams.set("interval", "1h"); url.searchParams.set("limit", "24");
  const rows: any[] = await httpJson(url);
  const v = rows.map((r) => Number(r[4])).filter((n) => Number.isFinite(n) && n > 0).map((n) => invert ? 1 / n : n);
  sparkCache.set(sym, { at: Date.now(), v });
  return v;
}

type Candle = { time: Date; open: number; high: number; low: number; close: number };
const RANGE_CFG: Record<string, { binance: string; twelve: string; count: number; hours: number }> = {
  "24h": { binance: "5m", twelve: "5min", count: 288, hours: 24 },
  "7d": { binance: "30m", twelve: "30min", count: 336, hours: 168 },
  "30d": { binance: "2h", twelve: "2h", count: 360, hours: 720 }
};

/** Exact provider intervals for AI signal analysis; never relabel a fallback interval as the requested one. */
const SIGNAL_TIMEFRAME_CFG: Record<string, { binance: string; twelve: string; yahooRange: string; yahooInterval: string; count: number; cacheMs: number }> = {
  "1m":  { binance: "1m",  twelve: "1min",  yahooRange: "1d",  yahooInterval: "1m",   count: 400, cacheMs: 12_000 },
  "5m":  { binance: "5m",  twelve: "5min",  yahooRange: "1d",  yahooInterval: "5m",   count: 288, cacheMs: 20_000 },
  "15m": { binance: "15m", twelve: "15min", yahooRange: "5d",  yahooInterval: "15m",  count: 300, cacheMs: 45_000 },
  "30m": { binance: "30m", twelve: "30min", yahooRange: "5d",  yahooInterval: "30m",  count: 300, cacheMs: 60_000 },
  "1H":  { binance: "1h",  twelve: "1h",    yahooRange: "1mo", yahooInterval: "60m",  count: 300, cacheMs: 90_000 },
  "4H":  { binance: "4h",  twelve: "4h",    yahooRange: "3mo", yahooInterval: "60m",  count: 300, cacheMs: 180_000 },
  "1D":  { binance: "1d",  twelve: "1day",  yahooRange: "1y",  yahooInterval: "1d",   count: 250, cacheMs: 300_000 },
  "1W":  { binance: "1w",  twelve: "1week", yahooRange: "5y",  yahooInterval: "1wk",  count: 260, cacheMs: 900_000 }
};

function aggregateCandlePoints(points: Candle[], intervalMs: number): Candle[] {
  const buckets = new Map<number, Candle>();
  for (const point of points) {
    const key = Math.floor(point.time.getTime() / intervalMs) * intervalMs;
    const existing = buckets.get(key);
    if (!existing) buckets.set(key, { ...point, time: new Date(key) });
    else {
      existing.high = Math.max(existing.high, point.high);
      existing.low = Math.min(existing.low, point.low);
      existing.close = point.close;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time.getTime() - b.time.getTime());
}

function flatCandles(value: number, hours: number): Candle[] {
  const end = Date.now();
  return Array.from({ length: 24 }, (_, i) => ({ time: new Date(end - (23 - i) * (hours * 3600_000 / 23)), open: value, high: value, low: value, close: value }));
}


/* ---------- Yahoo Finance (no API key): real intraday FX candles, used when Twelve Data is missing / rate-limited ---------- */
const YAHOO_CFG: Record<string, { range: string; interval: string }> = {
  "24h": { range: "1d", interval: "5m" },
  "7d": { range: "5d", interval: "30m" },
  "30d": { range: "1mo", interval: "60m" }
};
async function fetchYahooFxCandles(base: string, quote: string, range: string, timeframe?: string): Promise<Candle[]> {
  const b = base.toUpperCase(), q = quote.toUpperCase();
  const ticker = b === "USD" ? `${q}=X` : `${b}${q}=X`;
  const signalCfg = timeframe ? SIGNAL_TIMEFRAME_CFG[timeframe] : undefined;
  const cfg = signalCfg ? { range: signalCfg.yahooRange, interval: signalCfg.yahooInterval } : (YAHOO_CFG[range] ?? YAHOO_CFG["24h"]);
  let lastError: unknown = null;
  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9_000);
    try {
      const url = new URL(`https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}`);
      url.searchParams.set("range", cfg.range); url.searchParams.set("interval", cfg.interval);
      const response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; TraderWorldAI/1.0)" } });
      const payload: any = await response.json();
      const result = payload?.chart?.result?.[0];
      const ts: number[] = result?.timestamp ?? [];
      const quoteData = result?.indicators?.quote?.[0];
      if (!ts.length || !quoteData) throw new Error("Yahoo returned no candles");
      const out: Candle[] = [];
      ts.forEach((t, i) => {
        const o = Number(quoteData.open?.[i]), h = Number(quoteData.high?.[i]), l = Number(quoteData.low?.[i]), c = Number(quoteData.close?.[i]);
        if (Number.isFinite(c) && c > 0) out.push({ time: new Date(t * 1000), open: Number.isFinite(o) && o > 0 ? o : c, high: Number.isFinite(h) && h > 0 ? h : c, low: Number.isFinite(l) && l > 0 ? l : c, close: c });
      });
      const normalized = timeframe === "4H" ? aggregateCandlePoints(out, 4 * 60 * 60_000) : out;
      if (normalized.length > 1) return normalized;
      throw new Error("Yahoo returned too few candles");
    } catch (error) { lastError = error; } finally { clearTimeout(timer); }
  }
  throw lastError instanceof Error ? lastError : new Error("Yahoo unavailable");
}

function twelveCrypto(item: any): boolean {
  return item?.market === "CRYPTO" && String(item.provider?.vendor ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").includes("twelvedata");
}

async function fetchProviderCandles(item: any, range: string, timeframe?: string): Promise<{ points: Candle[]; source: string } | null> {
  const rangeCfg = RANGE_CFG[range] ?? RANGE_CFG["24h"];
  const signalCfg = timeframe ? SIGNAL_TIMEFRAME_CFG[timeframe] : undefined;
  const cfg = signalCfg ? { ...rangeCfg, binance: signalCfg.binance, twelve: signalCfg.twelve, count: signalCfg.count } : rangeCfg;
  if (item.market === "CRYPTO" && !twelveCrypto(item)) {
    const sym = binanceSymbol(item);
    const invert = sym === "USDT_REF";
    const url = new URL("https://data-api.binance.vision/api/v3/klines");
    url.searchParams.set("symbol", invert ? "USDCUSDT" : sym); url.searchParams.set("interval", cfg.binance); url.searchParams.set("limit", String(cfg.count));
    try {
      const rows: any[] = await httpJson(url);
      const inv = (n: number) => invert ? 1 / n : n;
      return { points: rows.map((r) => ({ time: new Date(Number(r[0])), open: inv(Number(r[1])), high: inv(Number(invert ? r[3] : r[2])), low: inv(Number(invert ? r[2] : r[3])), close: inv(Number(r[4])) })), source: invert ? "BINANCE_DERIVED" : "BINANCE" };
    } catch (error) {
      if (invert) return { points: flatCandles(1, cfg.hours), source: "FIXED" };
      throw error;
    }
  }
  const exactTicker = !supportsPairs(item.market);
  const code = String(item.symbol).toUpperCase().replace(/\s+/g, "").replace(/-/g, "/");
  const single = !code.includes("/") && !item.quoteCurrency;
  if (!exactTicker && single && code.replace(/[^A-Z]/g, "") === "USD") return { points: flatCandles(1, cfg.hours), source: "FIXED" };
  const pair = exactTicker ? String(item.symbol) : single ? `${code}/USD` : code.includes("/") ? code : `${item.baseCurrency}/${item.quoteCurrency}`;
  const provider = item.provider;
  const [yBase, yQuote] = pair.split("/");
  const viaYahoo = async () => ({ points: await fetchYahooFxCandles(yBase, yQuote, range, timeframe), source: "YAHOO" });
  const hasTwelve = provider?.apiKeyCiphertext && String(provider.vendor).toLowerCase().replace(/[^a-z0-9]/g, "").includes("twelvedata");
  if (item.market !== "FOREX" && !hasTwelve) return null;
  if (!hasTwelve) { try { return await viaYahoo(); } catch { return null; } }
  try {
    const url = new URL("https://api.twelvedata.com/time_series");
    url.searchParams.set("symbol", pair); url.searchParams.set("interval", cfg.twelve); url.searchParams.set("outputsize", String(cfg.count));
    // Normalize provider candle timestamps to UTC so cadence and freshness checks are timezone-stable.
    url.searchParams.set("timezone", "UTC");
    url.searchParams.set("apikey", decryptMarketApiKey(provider.apiKeyCiphertext));
    const payload = await httpJson(url);
    if (signalCfg && ((payload?.meta?.interval && payload.meta.interval !== cfg.twelve) ||
        (payload?.meta?.symbol && String(payload.meta.symbol).toUpperCase() !== pair.toUpperCase().split(":")[0]))) {
      throw new Error("Provider symbol or interval mismatch.");
    }
    const values: any[] = Array.isArray(payload?.values) ? payload.values : [];
    const points = values.reverse().map((v) => ({
      time: new Date(String(v.datetime).replace(" ", "T") + (String(v.datetime).length === 10 ? "T00:00:00Z" : "Z")),
      open: Number(v.open), high: Number(v.high), low: Number(v.low), close: Number(v.close)
    })).filter((c) => Number.isFinite(c.time.getTime()) && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0 && c.high >= c.low);
    if (points.length >= (signalCfg ? 1 : 2)) return { points, source: "TWELVEDATA" };
    throw new Error("Twelve Data returned no candles");
  } catch (error) {
    if (item.market !== "FOREX") throw error;
    try { return await viaYahoo(); } catch { throw error; }
  }
}


/* ---------- FX history + currency conversion for charts ---------- */
const STABLE_CODES = new Set(["USDT", "USDC", "BUSD", "FDUSD", "TUSD", "DAI", "USDP"]);
function normCode(value: string): string {
  const code = String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return STABLE_CODES.has(code) ? "USD" : code;
}
function validTarget(value: unknown): string | null {
  const code = typeof value === "string" ? value.toUpperCase().trim() : "";
  return /^[A-Z]{3}$/.test(code) ? code : null;
}
async function twelveProviderFx() {
  const providers = await prisma.marketDataProvider.findMany({
    where: { enabled: true, category: { in: ["PRICES", "MULTI"] } },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }]
  });
  return providers.find((p) => p.vendor.toLowerCase().replace(/[^a-z0-9]/g, "").includes("twelvedata") && p.apiKeyCiphertext) ?? null;
}
type RatePoint = { t: number; c: number };
const fxSeriesCache = new Map<string, { at: number; v: RatePoint[] }>();

/** Units of <code> per 1 USD over time (e.g. INR -> ~92.8). Real Twelve Data candles; flat latest rate as fallback. */
async function fxSeries(code: string, range: string): Promise<RatePoint[]> {
  if (code === "USD") return [];
  const key = `${code}:${range}`;
  const hit = fxSeriesCache.get(key);
  if (hit && Date.now() - hit.at < (range === "24h" ? 60_000 : 300_000)) return hit.v;
  const cfg = RANGE_CFG[range] ?? RANGE_CFG["24h"];
  let series: RatePoint[] = [];

  // Prefer genuine historical FX candles from Twelve Data.
  try {
    const provider = await twelveProviderFx();
    if (provider?.apiKeyCiphertext) {
      const apiKey = decryptMarketApiKey(provider.apiKeyCiphertext);
      const load = async (symbol: string, invert: boolean) => {
        const url = new URL("https://api.twelvedata.com/time_series");
        url.searchParams.set("symbol", symbol);
        url.searchParams.set("interval", cfg.twelve);
        url.searchParams.set("outputsize", String(cfg.count));
        url.searchParams.set("apikey", apiKey);
        const payload = await httpJson(url);
        const values: any[] = Array.isArray(payload?.values) ? payload.values : [];
        return values.reverse()
          .map((v) => ({
            t: new Date(String(v.datetime).replace(" ", "T") + "Z").getTime(),
            c: invert ? 1 / Number(v.close) : Number(v.close)
          }))
          .filter((x) => Number.isFinite(x.t) && Number.isFinite(x.c) && x.c > 0);
      };
      try {
        series = await load(`USD/${code}`, false);
      } catch {
        series = await load(`${code}/USD`, true);
      }
    }
  } catch {
    series = [];
  }

  // Keyless live source: Yahoo Finance intraday FX (USD/<code>).
  if (series.length < 2) {
    try {
      const candles = await fetchYahooFxCandles("USD", code, range);
      series = candles.map((c) => ({ t: c.time.getTime(), c: c.close }));
    } catch { /* continue to stored history */ }
  }

  // If Twelve Data history is unavailable, reuse the Admin-synced FX pair history.
  // This is important for single-currency instruments such as USD: the USD base
  // price is fixed at 1, but its INR/EUR/etc. display chart must still move with FX.
  if (series.length < 2) {
    try {
      const since = new Date(Date.now() - cfg.hours * 60 * 60 * 1000);
      const instruments = await prisma.marketInstrument.findMany({
        where: {
          enabled: true,
          market: "FOREX",
          OR: [
            { baseCurrency: "USD", quoteCurrency: code },
            { baseCurrency: code, quoteCurrency: "USD" },
            { symbol: { in: [`USD/${code}`, `USD${code}`, `${code}/USD`, `${code}USD`] } }
          ]
        },
        select: { id: true, symbol: true, baseCurrency: true, quoteCurrency: true },
        orderBy: [{ symbol: "asc" }]
      });

      const direct = instruments.filter((item) =>
        (String(item.baseCurrency ?? "").toUpperCase() === "USD" &&
          String(item.quoteCurrency ?? "").toUpperCase() === code) ||
        String(item.symbol).toUpperCase().replace(/[^A-Z]/g, "") === `USD${code}`
      );
      const inverse = instruments.filter((item => !direct.includes(item)));

      for (const item of [...direct, ...inverse]) {
        const rows = await prisma.marketPriceHistory.findMany({
          where: { instrumentId: item.id, sampledAt: { gte: since } },
          orderBy: { sampledAt: "asc" },
          select: { price: true, sampledAt: true }
        });
        if (rows.length < 2) continue;
        const isInverse =
          (String(item.baseCurrency ?? "").toUpperCase() === code &&
            String(item.quoteCurrency ?? "").toUpperCase() === "USD") ||
          String(item.symbol).toUpperCase().replace(/[^A-Z]/g, "") === `${code}USD`;
        const history = rows
          .map((row) => {
            const value = Number(row.price);
            return { t: row.sampledAt.getTime(), c: isInverse ? 1 / value : value };
          })
          .filter((point) => Number.isFinite(point.t) && Number.isFinite(point.c) && point.c > 0);
        if (history.length > 1 && history[history.length - 1].t - history[0].t >= cfg.hours * 3600_000 * 0.6) {
          series = history;
          break;
        }
      }
    } catch {
      // Keep the latest FX quote fallback below if stored history is unavailable.
    }
  }

  // Last resort: latest FX rate. This is a flat fallback, not historical live data.
  if (series.length < 2) {
    try {
      const fx = await getFxRates();
      const rate = fx.rates[code];
      series = rate ? [{ t: 0, c: rate }] : [];
    } catch {
      series = [];
    }
  }

  fxSeriesCache.set(key, { at: Date.now(), v: series });
  return series;
}
function rateAt(series: RatePoint[], t: number): number {
  if (!series.length) return 1;
  let lo = 0, hi = series.length - 1, best = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (series[mid].t <= t) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return series[best].c;
}
/** Re-prices candles from one currency into another using the live FX history at every candle time. */
async function convertCandles(points: Candle[], fromValue: string, toValue: string, range: string): Promise<{ points: Candle[]; converted: boolean }> {
  const from = normCode(fromValue), to = normCode(toValue);
  if (!to || from === to || !points.length) return { points, converted: false };
  const [sf, st] = await Promise.all([fxSeries(from, range), fxSeries(to, range)]);
  if ((from !== "USD" && !sf.length) || (to !== "USD" && !st.length)) return { points, converted: false };
  // Never extrapolate a short FX history backwards (that created the flat-then-jump chart): drop candles before the data starts.
  const starts = [sf, st].filter((x) => x.length > 1).map((x) => x[0].t);
  const earliest = starts.length ? Math.max(...starts) - 10 * 60_000 : 0;
  const usable = earliest ? points.filter((p) => p.time.getTime() >= earliest) : points;
  const base = usable.length > 1 ? usable : points;
  const out = base.map((p) => {
    const t = p.time.getTime();
    const f = rateAt(st, t) / rateAt(sf, t);
    return { time: p.time, open: p.open * f, high: p.high * f, low: p.low * f, close: p.close * f };
  });
  return { points: out, converted: true };
}

const chartCache = new Map<string, { at: number; ttl: number; data: any }>();
const chartInFlight = new Map<string, Promise<any>>();
const providerCooldownUntil = new Map<string, number>();
/** Longer shared cache windows avoid repeating paid/limited provider calls from each dashboard surface. */
const candleTtl = (market: string, range: string) => market === "CRYPTO" ? 45_000 : range === "24h" ? 120_000 : 300_000;

function isProviderRateLimit(error: unknown): error is { code?: string; retryAfterMs?: number; message?: string } {
  const value = error as { code?: string; message?: string } | null;
  return Boolean(value && (value.code === "MARKET_PROVIDER_RATE_LIMIT" || /too many requests|rate.?limit/i.test(value.message ?? "")));
}

/** Real candles straight from the provider API (Binance / Twelve Data); stored samples are only a fallback. */
export async function getLiveChart(userId: string, instrumentId: string, range: string, currency?: string, timeframe?: string) {
  const r = RANGE_CFG[range] ? range : "24h";
  const requestedTimeframe = timeframe && SIGNAL_TIMEFRAME_CFG[timeframe] ? timeframe : undefined;
  const storedTimeframe = r === "24h" ? "5m" : r === "7d" ? "15m" : "1H";
  const target = validTarget(currency);

  // Resolve instrument ownership before looking in cache. Admin catalogue instruments
  // share one server cache across users; private user instruments remain owner-scoped.
  let item: any = await prisma.marketInstrument.findFirst({
    where: { id: instrumentId, enabled: true, market: { in: [...USER_VISIBLE_MARKETS] }, provider: { is: { enabled: true, category: { in: ["PRICES", "MULTI"] } } } },
    include: { provider: true }
  });
  let isCustom = false;
  if (!item) {
    item = await prisma.userCustomMarketInstrument.findFirst({ where: { id: instrumentId, userId }, include: { provider: true } });
    isCustom = true;
  }
  if (!item) throw Object.assign(new Error("Instrument not found."), { status: 404 });

  const metal = item.provider?.vendor === "GOLD_API" && /^(XAU|XAG)\/USD$/.test(item.symbol);
  // An enabled quote provider does not necessarily have candle history.
  const historyProvider = metal && requestedTimeframe ? await twelveProviderFx() : item.provider;
  const key = `${item.market}:${item.symbol}:${item.provider?.id}:${historyProvider?.id}:${isCustom ? `user:${userId}` : "shared"}:${instrumentId}:${r}:${requestedTimeframe ?? "range-default"}:${target ?? "native"}`;
  const cached = chartCache.get(key);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.data;
  const pending = chartInFlight.get(key);
  if (pending) return pending;

  const task = (async () => {
    let candles: { points: Candle[]; source: string } | null = null;
    let providerError = "";
    const providerKey = String(historyProvider?.id ?? item.provider?.vendor ?? item.market);
    const cooldownUntil = providerCooldownUntil.get(providerKey) ?? 0;
    if (item.provider?.vendor==="EIA_DAILY" || (item.provider?.vendor==="GOLD_API" && (!historyProvider || historyProvider.vendor==="GOLD_API"))) {
      providerError=item.provider.vendor==="EIA_DAILY" ? "EIA daily spot observations only. No intraday candles." : "Gold API quotes only. Enable Twelve Data with a key for candle history.";
    } else if (Date.now() < cooldownUntil) {
      providerError = "The market-data provider is cooling down after a rate limit. Showing the last available history where possible.";
    } else {
      try {
        candles = await fetchProviderCandles({ ...item, provider: historyProvider }, r, requestedTimeframe);
        if (!candles) providerError = "No live-candle provider (API key) is configured for this instrument.";
      } catch (error) {
        if (isProviderRateLimit(error)) {
          const retryAfterMs = Math.max(30_000, Math.min(error.retryAfterMs ?? 60_000, 15 * 60_000));
          providerCooldownUntil.set(providerKey, Date.now() + retryAfterMs);
          providerError = `Market-data provider rate limited this request. Reusing cached data and retrying after cooldown.`;
        } else {
          providerError = error instanceof Error ? error.message : "Provider unavailable.";
        }
      }
    }
    const ok = Boolean(candles && candles.points.length >= (requestedTimeframe ? 1 : 2));
    let data: any;
    if (ok && candles) {
      const unit = priceUnitOf(item);
      let outPoints = candles.points; let outCurrency = unit; let outSource = candles.source;
      if (target) {
        try {
          const conv = await convertCandles(candles.points, unit, target, r);
          if (conv.converted) { outPoints = conv.points; outCurrency = target; if (outSource === "FIXED") outSource = "FX_DERIVED"; }
        } catch { /* the client converts with the latest rate instead */ }
      }
      data = {
        points: outPoints, source: outSource, sampleCount: outPoints.length, currency: outCurrency, stale: false,
        instrumentId, instrumentSymbol: item.symbol, instrumentName: item.name, market: item.market,
        requestedTimeframe: requestedTimeframe ?? storedTimeframe,
        actualTimeframe: requestedTimeframe ?? storedTimeframe,
        fetchedAt: new Date().toISOString()
      };
    } else if (cached && cached.data.source !== "STORED" && Date.now() - cached.at <= 30 * 60_000) {
      data = { ...cached.data, stale: true, providerError };
    } else {
      const stored = isCustom ? await getUserCustomInstrumentHistory(userId, instrumentId, r) : await getInstrumentPriceHistory(instrumentId, r);
      data = {
        ...stored, source: "STORED", providerError, currency: priceUnitOf(item), stale: true,
        instrumentId, instrumentSymbol: item.symbol, instrumentName: item.name, market: item.market,
        requestedTimeframe: requestedTimeframe ?? storedTimeframe,
        actualTimeframe: item.provider?.vendor==="EIA_DAILY" ? "1D" : storedTimeframe,
        fetchedAt: new Date().toISOString()
      };
    }
    const cooldownActive = Date.now() < (providerCooldownUntil.get(providerKey) ?? 0);
    const fallbackTtl = cooldownActive ? 60_000 : 30_000;
    const successTtl = requestedTimeframe ? SIGNAL_TIMEFRAME_CFG[requestedTimeframe].cacheMs : candleTtl(String(item.market), r);
    chartCache.set(key, { at: Date.now(), ttl: ok ? successTtl : fallbackTtl, data });
    return data;
  })();

  chartInFlight.set(key, task);
  try { return await task; }
  finally { if (chartInFlight.get(key) === task) chartInFlight.delete(key); }
}

/** What the price is quoted in: pair ETH/USDT -> USDT; single crypto -> USDT (about 1 USD); single forex -> USD. */
function priceUnitOf(item: any): string {
  const sym = String(item.symbol).toUpperCase().replace(/\s+/g, "");
  if (sym.includes("/") && (supportsPairs(item.market) || item.market === "COMMODITIES")) return sym.split("/")[1];
  if (item.quoteCurrency) return String(item.quoteCurrency).toUpperCase();
  return item.market === "CRYPTO" && !twelveCrypto(item) ? "USDT" : "USD";
}

/** Splits an instrument into its asset codes: ETH/USDT -> [ETH, USDT]; EUR -> [EUR]. */
function splitAssets(item: any): string[] {
  const sym = String(item.symbol).toUpperCase().replace(/\s+/g, "");
  if (sym.includes("/")) return sym.split("/").filter(Boolean).slice(0, 2);
  if (item.baseCurrency && item.quoteCurrency) return [String(item.baseCurrency).toUpperCase(), String(item.quoteCurrency).toUpperCase()];
  const compact = sym.replace(/[^A-Z0-9]/g, "");
  const quote = ["USDT", "USDC", "BUSD", "FDUSD", "TUSD", "USD", "BTC", "ETH", "BNB", "EUR", "TRY"].find((c) => compact.endsWith(c) && compact.length > c.length);
  return quote ? [compact.slice(0, -quote.length), quote] : [compact];
}

const breakdownCache = new Map<string, { at: number; ttl: number; data: any }>();

/** Pair breakdown: ETH/USDT -> one real chart for ETH and one for USDT (each priced in USD / USDT). */
export async function getPairBreakdown(userId: string, instrumentId: string, range: string, currency?: string) {
  const r = RANGE_CFG[range] ? range : "24h";
  const target = validTarget(currency);
  const key = `${userId}:${instrumentId}:${r}:${target ?? "native"}`;
  const cached = breakdownCache.get(key);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.data;

  let item: any = await prisma.marketInstrument.findFirst({
    where: { id: instrumentId, enabled: true, market: { in: [...USER_VISIBLE_MARKETS] }, provider: { is: { enabled: true, category: { in: ["PRICES", "MULTI"] } } } },
    include: { provider: true }
  });
  if (!item) item = await prisma.userCustomMarketInstrument.findFirst({ where: { id: instrumentId, userId }, include: { provider: true } });
  if (!item) throw Object.assign(new Error("Instrument not found."), { status: 404 });

  const cfg = RANGE_CFG[r];
  const assets = supportsPairs(item.market) ? splitAssets(item) : [item.symbol];
  const pairParts = String(item.symbol).toUpperCase().replace(/\s+/g, "").split("/");
  const invertCandles = (pts: Candle[]): Candle[] => pts.map((c) => ({ time: c.time, open: 1 / c.open, high: 1 / c.low, low: 1 / c.high, close: 1 / c.close }));

  /** Price history of one side of the pair in USD (or USDT for crypto), trying every real source before giving up. */
  const legCandles = async (asset: string): Promise<{ points: Candle[]; source: string; error: string }> => {
    let error = "";
    if (normCode(asset) === "USD" && (item.market === "FOREX" || asset === "USD")) return { points: flatCandles(1, cfg.hours), source: "FIXED", error };
    try {
      const direct = await fetchProviderCandles({ market: item.market, symbol: asset, quoteCurrency: null, baseCurrency: asset, provider: item.provider }, r);
      if (direct && direct.points.length > 1) return { ...direct, error };
      if (!direct) error = "No live-candle provider (API key) configured.";
    } catch (e) { error = e instanceof Error ? e.message : "Provider unavailable."; }
    if (item.market === "FOREX") {
      // Some currencies are only listed as USD/<code>: fetch that and invert it.
      try {
        const reverse = await fetchProviderCandles({ market: "FOREX", symbol: `USD/${asset}`, quoteCurrency: asset, baseCurrency: "USD", provider: item.provider }, r);
        if (reverse && reverse.points.length > 1) return { points: invertCandles(reverse.points), source: "TWELVEDATA", error: "" };
      } catch { /* continue */ }
      // Use the pair's own stored history / latest rate (USD/XXX) so the chart is never empty.
      if (pairParts.length === 2 && pairParts[0] === "USD" && pairParts[1] === asset) {
        try {
          const stored = item.id ? await getInstrumentPriceHistory(item.id, r) : null;
          if (stored && stored.points.length > 1) return { points: invertCandles(stored.points as Candle[]), source: "STORED", error: "" };
        } catch { /* continue */ }
        const last = item.lastPrice == null ? null : Number(item.lastPrice);
        if (last && last > 0) return { points: flatCandles(1 / last, cfg.hours), source: "DERIVED_LATEST", error: "" };
      }
    }
    return { points: [], source: "NONE", error };
  };

  const legs = await Promise.all(assets.map(async (asset, index) => {
    const found = await legCandles(asset);
    const previous = cached?.data?.legs?.find((l: any) => l.asset === asset);
    if (!(found.points.length > 1) && previous?.points?.length > 1) return { ...previous, stale: true, error: found.error };
    let points = found.points; let source = found.source;
    let unit = !supportsPairs(item.market) ? priceUnitOf(item) : item.market === "CRYPTO" && !twelveCrypto(item) && asset !== "USDT" && asset !== "USD" ? "USDT" : "USD";
    if (target && points.length > 1 && normCode(unit) !== target) {
      try {
        const conv = await convertCandles(points, unit, target, r);
        if (conv.converted) { points = conv.points; unit = target; if (source === "FIXED") source = "FX_DERIVED"; }
      } catch { /* client falls back to the latest rate */ }
    }
    const closes = points.map((p) => p.close);
    const price = closes.length ? closes[closes.length - 1] : null;
    const pct = closes.length > 1 && closes[0] ? ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100 : null;
    return { asset, role: index === 0 ? "BASE" : "QUOTE", unit, price, percentChange: pct, points: downsample(closes, 120), source, error: found.error };
  }));
  const data = { pair: item.symbol, currency: target, legs };
  const allOk = legs.every((l: any) => l.points.length > 1);
  breakdownCache.set(key, { at: Date.now(), ttl: allOk ? candleTtl(String(item.market), r) : 30_000, data });
  return data;
}

/* ---------- Live ticker ---------- */
let adminTickerCache: { at: number; admin: any[]; series: Map<string, number[]> } | null = null;

async function loadAdminTicker() {
  if (adminTickerCache && Date.now() - adminTickerCache.at < 8_000) return adminTickerCache;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const admin = await prisma.marketInstrument.findMany({
    where: { enabled: true, market: { in: [...USER_VISIBLE_MARKETS] }, provider: { is: { enabled: true, category: { in: ["PRICES", "MULTI"] } } } },
    orderBy: [{ market: "asc" }, { symbol: "asc" }],
    select: { id: true, symbol: true, name: true, market: true, baseCurrency: true, quoteCurrency: true, lastPrice: true, priceUpdatedAt: true, refreshSeconds: true, provider: { select: { refreshSeconds: true, vendor: true } } }
  });
  const rows = admin.length ? await prisma.marketPriceHistory.findMany({
    where: { instrumentId: { in: admin.map((i) => i.id) }, sampledAt: { gte: since } },
    orderBy: { sampledAt: "asc" }, select: { instrumentId: true, price: true }
  }) : [];
  const series = new Map<string, number[]>();
  for (const r of rows) { const a = series.get(r.instrumentId) ?? []; a.push(r.price); series.set(r.instrumentId, a); }
  adminTickerCache = { at: Date.now(), admin, series };
  return adminTickerCache;
}


/* ---------- Live sparklines in the selected display currency (real candles, converted with real FX history) ---------- */
const liveSparkCache = new Map<string, { at: number; v: number[] }>();
const liveSparkInflight = new Map<string, Promise<number[] | null>>();

async function binanceHourlyCandles(sym: string): Promise<Candle[]> {
  const invert = sym === "USDT_REF";
  const url = new URL("https://data-api.binance.vision/api/v3/klines");
  url.searchParams.set("symbol", invert ? "USDCUSDT" : sym); url.searchParams.set("interval", "30m"); url.searchParams.set("limit", "48");
  const rows: any[] = await httpJson(url);
  const inv = (n: number) => (invert ? 1 / n : n);
  return rows.map((r) => ({ time: new Date(Number(r[0])), open: inv(Number(r[1])), high: inv(Number(r[2])), low: inv(Number(r[3])), close: inv(Number(r[4])) })).filter((c) => Number.isFinite(c.close) && c.close > 0);
}

async function computeLiveSpark(item: any, target: string | null): Promise<number[] | null> {
  const unit = priceUnitOf(item);
  let candles: Candle[] = [];
  if (item.market === "CRYPTO") {
    candles = await binanceHourlyCandles(binanceSymbol(item));
  } else {
    const code = String(item.symbol).toUpperCase().replace(/\s+/g, "").replace(/-/g, "/");
    const single = !code.includes("/") && !item.quoteCurrency;
    const clean = code.replace(/[^A-Z]/g, "");
    if (single && clean === "USD") {
      candles = flatCandles(1, 24);
    } else {
      const pair = single ? `${code}/USD` : code.includes("/") ? code : `${item.baseCurrency}/${item.quoteCurrency}`;
      const [b, q] = pair.split("/");
      try { candles = await fetchYahooFxCandles(b, q, "24h"); }
      catch {
        const last = item.lastPrice == null ? null : Number(item.lastPrice);
        if (last && last > 0) candles = flatCandles(last, 24); // pegged / unsupported pair: native price is constant, display-currency FX still moves
      }
    }
  }
  if (candles.length < 2) return null;
  if (target && normCode(unit) !== target) {
    try {
      const conv = await convertCandles(candles, unit, target, "24h");
      if (conv.converted) candles = conv.points;
    } catch { /* keep native */ }
  }
  return downsample(candles.map((c) => c.close), 40);
}

function liveSpark(item: any, target: string | null): Promise<number[] | null> {
  const key = `${item.id}:${target ?? "native"}`;
  const hit = liveSparkCache.get(key);
  const ttl = item.market === "CRYPTO" ? 30_000 : 120_000;
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.v);
  const running = liveSparkInflight.get(key);
  if (running) return running;
  const job = computeLiveSpark(item, target)
    .then((v) => { if (v) liveSparkCache.set(key, { at: Date.now(), v }); return v ?? hit?.v ?? null; })
    .catch(() => hit?.v ?? null)
    .finally(() => { liveSparkInflight.delete(key); });
  liveSparkInflight.set(key, job);
  return job;
}

export async function getUserLiveTicker(userId: string, currency?: string) {
  const target = validTarget(currency);
  const firstRun = lastLiveRefreshAt === 0;
  const pending = kickLiveRefresh();
  if (pending && firstRun) await Promise.race([pending, new Promise((r) => setTimeout(r, 6_000))]);
  kickCustomRefresh(userId);

  const { admin, series: adminSeries } = await loadAdminTicker();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const custom = await prisma.userCustomMarketInstrument.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
  const customRows = custom.length ? await prisma.userCustomMarketPriceHistory.findMany({
    where: { instrumentId: { in: custom.map((i) => i.id) }, sampledAt: { gte: since } },
    orderBy: { sampledAt: "asc" }, select: { instrumentId: true, price: true }
  }) : [];
  const customSeries = new Map<string, number[]>();
  for (const r of customRows) { const a = customSeries.get(r.instrumentId) ?? []; a.push(r.price); customSeries.set(r.instrumentId, a); }
  const now = Date.now();

  const build = (item: any, series: Map<string, number[]>, isCustom: boolean) => {
    const pts = series.get(item.id) ?? [];
    const last = item.lastPrice == null ? null : Number(item.lastPrice);
    const first = pts.length ? pts[0] : null;
    const percentChange = last != null && first != null && first !== 0 && pts.length > 1 ? ((last - first) / first) * 100 : null;
    const windowMs = Math.max(30, item.refreshSeconds || item.provider?.refreshSeconds || 60) * 2_000;
    const updated = item.priceUpdatedAt ? new Date(item.priceUpdatedAt).getTime() : null;
    const freshness: "FRESH" | "STALE" | "NO_DATA" = last == null ? "NO_DATA" : item.provider?.vendor !== "EIA_DAILY" && updated !== null && now - updated <= (isCustom ? 120_000 : windowMs) ? "FRESH" : "STALE";
    const display = marketDisplay(item);
    return {
      id: item.id as string, symbol: item.symbol as string, name: item.name as string, market: item.market as UserMarket,
      baseCurrency: display.baseCurrency ?? null, quoteCurrency: display.quoteCurrency ?? null,
      kind: display.kind, selectionMode: display.selectionMode, isCustom, priceUnit: priceUnitOf(item),
      lastPrice: last as number | null, priceUpdatedAt: (item.priceUpdatedAt ?? null) as Date | null, freshness,
      percentChange24h: percentChange as number | null, spark: downsample(pts)
    };
  };
  const items = [
    ...admin.map((i) => build(i, adminSeries, false)),
    ...custom.map((i) => build(i, customSeries, true))
  ];

  const twelveIds = new Set(admin.filter(twelveCrypto).map(row => row.id));
  // Only Binance instruments should receive Binance prices.
  const cryptoSyms = items.filter((i) => i.market === "CRYPTO" && !twelveIds.has(i.id)).map((i) => binanceSymbol(i)).filter((x) => x !== "FIXED" && x !== "USDT_REF");
  const stats = cryptoSyms.length ? await fetchBinanceStats(cryptoSyms).catch(() => new Map<string, Stat>()) : new Map<string, Stat>();
  for (const it of items.filter((i) => i.market === "CRYPTO" && !twelveIds.has(i.id))) {
    const sym = binanceSymbol(it);
    if (sym === "USDT_REF") {
      const st = await usdtUsdStat();
      it.lastPrice = st?.price ?? 1; it.percentChange24h = st?.pct ?? 0; it.freshness = "FRESH"; it.priceUpdatedAt = new Date();
    } else {
      const st = stats.get(sym);
      if (st) { it.lastPrice = st.price; it.percentChange24h = st.pct; it.freshness = "FRESH"; it.priceUpdatedAt = new Date(); }
    }
  }

  // Every card (single or pair, crypto or forex) gets a real live sparkline in the selected display currency.
  const byId = new Map<string, any>([...admin, ...custom].map((i: any) => [i.id, i]));
  const all = Promise.all(items.map(async (it) => {
    const raw = byId.get(it.id);
    if (!raw || !supportsPairs(it.market) || twelveCrypto(raw)) return; // Keep the instrument’s own stored price series.
    const spark = await liveSpark(raw, target);
    if (spark && spark.length > 1) {
      it.spark = spark;
      const nativeUnit = normCode(it.priceUnit);
      if (target && nativeUnit !== target && spark[0]) it.percentChange24h = ((spark[spark.length - 1] - spark[0]) / spark[0]) * 100;
      else if (it.percentChange24h == null && spark[0]) it.percentChange24h = ((spark[spark.length - 1] - spark[0]) / spark[0]) * 100;
    }
  }));
  await Promise.race([all, new Promise((r) => setTimeout(r, 6_000))]);

  return { items, meta: { generatedAt: new Date(), refreshEveryMs: LIVE_REFRESH_MIN_MS, source: "LIVE_PROVIDER_API" } };
}


/* ------------------------------------------------------------------ */
/* FX rates for the dashboard "display currency" selector.             */
/* Returns units of each currency per 1 USD, e.g. { INR: 92.89 }.      */
/* 1) full table from open.er-api.com (all ISO codes, no key)          */
/* 2) overlaid with live Twelve Data quotes for major pairs when the   */
/*    Admin has configured a Twelve Data provider key.                  */
/* ------------------------------------------------------------------ */
const FX_TTL_MS = 5 * 60_000;
const FX_LIVE_CODES = ["INR", "EUR", "GBP", "AED", "JPY", "CAD", "AUD", "CHF"];
let fxCache: { at: number; data: { base: "USD"; rates: Record<string, number>; source: string; updatedAt: string } } | null = null;

async function fetchTwelveDataFx(): Promise<Record<string, number>> {
  const providers = await prisma.marketDataProvider.findMany({
    where: { enabled: true, category: { in: ["PRICES", "MULTI"] } },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }]
  });
  const provider = providers.find((p) => p.vendor.toLowerCase().replace(/[^a-z0-9]/g, "").includes("twelvedata") && p.apiKeyCiphertext);
  if (!provider?.apiKeyCiphertext) return {};
  const url = new URL("https://api.twelvedata.com/price");
  url.searchParams.set("symbol", FX_LIVE_CODES.map((c) => `USD/${c}`).join(","));
  url.searchParams.set("apikey", decryptMarketApiKey(provider.apiKeyCiphertext));
  const payload: any = await httpJson(url, 10_000);
  const out: Record<string, number> = {};
  for (const code of FX_LIVE_CODES) {
    const entry = payload?.[`USD/${code}`] ?? (FX_LIVE_CODES.length === 1 ? payload : null);
    const price = Number(entry?.price);
    if (Number.isFinite(price) && price > 0) out[code] = price;
  }
  return out;
}

export async function getFxRates() {
  if (fxCache && Date.now() - fxCache.at < FX_TTL_MS) return fxCache.data;
  const rates: Record<string, number> = { USD: 1 };
  const sources: string[] = [];
  try {
    const payload: any = await httpJson(new URL("https://open.er-api.com/v6/latest/USD"), 10_000);
    for (const [code, value] of Object.entries(payload?.rates ?? {})) {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) rates[code.toUpperCase()] = n;
    }
    sources.push("open.er-api.com");
  } catch { /* fall through to other sources */ }
  try {
    const live = await fetchTwelveDataFx();
    if (Object.keys(live).length) { Object.assign(rates, live); sources.push("Twelve Data"); }
  } catch { /* keep er-api values */ }

  // Last resort: derive USD/<code> from Admin-stored forex instruments.
  if (Object.keys(rates).length <= 1) {
    const rows = await prisma.marketInstrument.findMany({ where: { enabled: true, market: "FOREX", lastPrice: { not: null } }, select: { symbol: true, lastPrice: true } });
    for (const row of rows) {
      const m = /^([A-Z]{3})\/?([A-Z]{3})$/.exec(String(row.symbol).toUpperCase().replace(/\s+/g, ""));
      if (!m || row.lastPrice == null) continue;
      if (m[1] === "USD") rates[m[2]] = Number(row.lastPrice);
      else if (m[2] === "USD") rates[m[1]] = 1 / Number(row.lastPrice);
    }
    if (Object.keys(rates).length > 1) sources.push("stored instruments");
  }
  if (Object.keys(rates).length <= 1) {
    if (fxCache) return fxCache.data; // serve last known rates rather than failing
    throw Object.assign(new Error("Currency conversion rates are unavailable right now."), { status: 503 });
  }
  const data = { base: "USD" as const, rates, source: sources.join(" + "), updatedAt: new Date().toISOString() };
  fxCache = { at: Date.now(), data };
  return data;
}
