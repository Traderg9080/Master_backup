import type { MarketDataProvider, MarketInstrument } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { decryptMarketApiKey } from "./market-data.crypto.service";
import { commodityVendor, commodityQuote } from "./market-data.commodities";
import { isSingleCandidate, resolveSingleAssetCode } from "./market-data.symbol";

type PriceResult = {
  instrumentId: string;
  symbol: string;
  ok: boolean;
  price?: number;
  message: string;
};
type ProviderPriceGroupResult = {
  providerId: string;
  providerName: string;
  updated: number;
  failed: number;
  results: PriceResult[];
};

export type MarketPriceSyncResult = {
  success: boolean;
  message: string;
  providersProcessed: number;
  instrumentsProcessed: number;
  instrumentsUpdated: number;
  instrumentsFailed: number;
  results: PriceResult[];
};

type JsonRecord = Record<string, unknown>;

function normalizedVendor(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizeSymbol(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function assertHttpsProviderUrl(provider: MarketDataProvider, allowedHosts: string[]): URL {
  let url: URL;
  try {
    url = new URL(provider.baseUrl);
  } catch {
    throw new Error(`${provider.name}: the configured REST URL is invalid.`);
  }
  if (url.protocol !== "https:" || !allowedHosts.includes(url.hostname.toLowerCase())) {
    throw new Error(`${provider.name}: use the official HTTPS API host for this provider.`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`${provider.name}: the REST base URL must not contain credentials or query parameters.`);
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
      throw new Error("Provider redirected the request. Use its canonical API base URL.");
    }
    const bodyText = await response.text();
    let payload: unknown = null;
    try {
      payload = bodyText ? JSON.parse(bodyText) as unknown : null;
    } catch {
      throw new Error("Provider returned a non-JSON response.");
    }
    if (response.status === 429) {
      const retryAfter = response.headers.get("retry-after");
      throw new Error(`Provider rate limit reached${retryAfter ? `; retry after ${retryAfter} seconds` : ""}.`);
    }
    if (!response.ok) {
      const detail = payload && typeof payload === "object"
        ? String((payload as JsonRecord).message ?? (payload as JsonRecord).msg ?? "")
        : "";
      throw new Error(`Provider returned HTTP ${response.status}${detail ? `: ${detail.slice(0, 180)}` : ""}.`);
    }
    if (payload && typeof payload === "object") {
      const value = payload as JsonRecord;
      if (value.status === "error" || value.code === -1121 || value.code === -1100) {
        throw new Error(String(value.message ?? value.msg ?? "Provider rejected the symbol or request."));
      }
      if (Array.isArray(value.error) && value.error.length) {
        throw new Error("Provider returned an API error.");
      }
    }
    return payload;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Market data request timed out.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function updateInstrumentPrice(
  instrument: MarketInstrument,
  values: { lastPrice: number; bid?: number | null; ask?: number | null },
  sampledAt = new Date()
): Promise<void> {
  await prisma.$transaction([
    prisma.marketInstrument.update({
      where: { id: instrument.id },
      data: {
        lastPrice: values.lastPrice,
        ...(values.bid !== undefined ? { bid: values.bid } : {}),
        ...(values.ask !== undefined ? { ask: values.ask } : {}),
        priceUpdatedAt: sampledAt
      }
    }),
    prisma.marketPriceHistory.create({
      data: {
        instrumentId: instrument.id,
        price: values.lastPrice,
        bid: values.bid ?? null,
        ask: values.ask ?? null,
        sampledAt
      }
    })
  ]);
}

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
}

/**
 * A "single" instrument is one asset (BTC, USDT, EUR) saved without a quote currency.
 * Providers only price pairs, so a single crypto asset is priced against USDT (Binance)
 * or USD (Twelve Data), and a single forex currency is priced against USD.
 * The reference asset itself (USDT on Binance, USD on Twelve Data) is fixed at 1.
 */
function isSingleAsset(instrument: MarketInstrument): boolean {
  return (instrument.market === "CRYPTO" || instrument.market === "FOREX")
    && !instrument.symbol.includes("/")
    && !instrument.quoteCurrency;
}

type PriceTarget = { kind: "fixed"; value: number; note: string } | { kind: "symbol"; symbol: string; note: string };

function binanceTarget(instrument: MarketInstrument): PriceTarget {
  const code = normalizeSymbol(instrument.symbol);
  if (!isSingleAsset(instrument)) return { kind: "symbol", symbol: code, note: "Price updated from Binance Spot." };
  if (code === "USDT") return { kind: "fixed", value: 1, note: "Reference asset: USDT is priced as 1 USDT." };
  return { kind: "symbol", symbol: `${code}USDT`, note: `Price updated from Binance Spot (${code} vs USDT).` };
}

function twelveTarget(instrument: MarketInstrument): PriceTarget {
  if (instrument.market !== "CRYPTO" && instrument.market !== "FOREX") {
    return { kind: "symbol", symbol: instrument.symbol.trim().toUpperCase(), note: "Instrument price updated from Twelve Data." };
  }
  const configured = instrument.symbol.replace(/-/g, "/").replace(/\s+/g, "");
  if (isSingleAsset(instrument)) {
    const code = normalizeSymbol(instrument.symbol);
    if (code === "USD") return { kind: "fixed", value: 1, note: "Reference asset: USD is priced as 1 USD." };
    return { kind: "symbol", symbol: `${code}/USD`, note: `Price updated from Twelve Data (${code} vs USD).` };
  }
  if (configured.includes("/")) return { kind: "symbol", symbol: configured, note: "Price updated from Twelve Data." };
  if (instrument.baseCurrency && instrument.quoteCurrency) {
    return { kind: "symbol", symbol: `${instrument.baseCurrency}/${instrument.quoteCurrency}`, note: "Price updated from Twelve Data." };
  }
  return { kind: "symbol", symbol: configured, note: "Price updated from Twelve Data." };
}

async function applyFixedPrice(
  instrument: MarketInstrument,
  target: Extract<PriceTarget, { kind: "fixed" }>,
  result: ProviderPriceGroupResult
): Promise<void> {
  await updateInstrumentPrice(instrument, { lastPrice: target.value, bid: target.value, ask: target.value });
  result.updated += 1;
  result.results.push({ instrumentId: instrument.id, symbol: instrument.symbol, ok: true, price: target.value, message: target.note });
}

async function syncBinance(provider: MarketDataProvider, instruments: MarketInstrument[]): Promise<ProviderPriceGroupResult> {
  const base = assertHttpsProviderUrl(provider, ["data-api.binance.vision", "api.binance.com"]);
  const result: ProviderPriceGroupResult = {
    providerId: provider.id,
    providerName: provider.name,
    updated: 0,
    failed: 0,
    results: []
  };

  const items = instruments.map((instrument) => ({ instrument, target: binanceTarget(instrument) }));
  for (const item of items) {
    if (item.target.kind === "fixed") await applyFixedPrice(item.instrument, item.target, result);
  }
  const priced = items.filter((item): item is { instrument: MarketInstrument; target: Extract<PriceTarget, { kind: "symbol" }> } => item.target.kind === "symbol");

  // Binance's symbols parameter accepts a JSON array. Keep each request to a
  // conservative 20-symbol batch and use the public market-data endpoint.
  for (let offset = 0; offset < priced.length; offset += 20) {
    const batch = priced.slice(offset, offset + 20);
    const url = new URL("/api/v3/ticker/24hr", base.origin);
    if (batch.length === 1) {
      url.searchParams.set("symbol", batch[0].target.symbol);
    } else {
      url.searchParams.set("symbols", JSON.stringify([...new Set(batch.map((item) => item.target.symbol))]));
    }

    let payload: unknown;
    try {
      payload = await fetchJson(url);
    } catch (error) {
      // One unknown symbol makes Binance reject the whole batch. Retry one by one so valid symbols still update.
      const reason = error instanceof Error ? error.message : "Binance request failed.";
      if (!/invalid symbol|unknown symbol|-1121/i.test(reason)) {
        for (const item of batch) {
          result.failed++;
          result.results.push({instrumentId:item.instrument.id, symbol:item.instrument.symbol, ok:false, message:reason});
        }
        continue;
      }
      if (batch.length === 1) {
        result.failed += 1;
        result.results.push({ instrumentId: batch[0].instrument.id, symbol: batch[0].instrument.symbol, ok: false, message: `Binance has no Spot pair ${batch[0].target.symbol}. Check the symbol.` });
        continue;
      }
      for (const item of batch) {
        const single = new URL("/api/v3/ticker/24hr", base.origin);
        single.searchParams.set("symbol", item.target.symbol);
        try {
          const row = asRecord(await fetchJson(single));
          const lastPrice = numeric(row?.lastPrice ?? row?.price);
          if (!row || lastPrice === null || lastPrice <= 0) throw new Error("no price");
          await updateInstrumentPrice(item.instrument, { lastPrice, bid: numeric(row.bidPrice), ask: numeric(row.askPrice) });
          result.updated += 1;
          result.results.push({ instrumentId: item.instrument.id, symbol: item.instrument.symbol, ok: true, price: lastPrice, message: item.target.note });
        } catch {
          result.failed += 1;
          result.results.push({ instrumentId: item.instrument.id, symbol: item.instrument.symbol, ok: false, message: `Binance has no Spot pair ${item.target.symbol}. Check the symbol.` });
        }
      }
      void error;
      continue;
    }

    const entries = Array.isArray(payload) ? payload : [payload];
    const bySymbol = new Map<string, JsonRecord>();
    for (const entry of entries) {
      const row = asRecord(entry);
      if (!row || typeof row.symbol !== "string") continue;
      bySymbol.set(normalizeSymbol(row.symbol), row);
    }

    for (const item of batch) {
      const row = bySymbol.get(item.target.symbol);
      const lastPrice = numeric(row?.lastPrice ?? row?.price);
      if (!row || lastPrice === null || lastPrice <= 0) {
        result.failed += 1;
        result.results.push({ instrumentId: item.instrument.id, symbol: item.instrument.symbol, ok: false, message: `Binance did not return a valid price for ${item.target.symbol}. Check that the Spot pair exists.` });
        continue;
      }
      await updateInstrumentPrice(item.instrument, { lastPrice, bid: numeric(row.bidPrice), ask: numeric(row.askPrice) });
      result.updated += 1;
      result.results.push({ instrumentId: item.instrument.id, symbol: item.instrument.symbol, ok: true, price: lastPrice, message: item.target.note });
    }
  }

  return result;
}

function priceKey(symbol: string) {
  return symbol.trim().toUpperCase().replace(/\s/g, "");
}

function collectTwelveDataPrices(payload: unknown, requested: string[], errors: Map<string, string>): Map<string, number> {
  const result = new Map<string, number>();
  const root = asRecord(payload);
  if (!root) return result;

  if (root.status === "error") {
    throw new Error(String(root.message ?? "Twelve Data returned an API error."));
  }

  const add = (symbol: string, value: unknown) => {
    const row = asRecord(value);
    const exact = requested.find(s => priceKey(s) === priceKey(symbol));
    const matches = exact ? [exact] : requested.filter(s => priceKey(s).replace("/", "") === priceKey(symbol).replace("/", "") || priceKey(s).split(":")[0] === priceKey(symbol));
    if (matches.length !== 1) return;
    symbol = matches[0];
    if (row && (row.status === "error" || (row.message && row.price == null))) {
      errors.set(priceKey(symbol), String(row.message || row.code || "Provider rejected this symbol."));
      return;
    }
    const price = numeric(row?.price ?? value);
    if (price !== null && price > 0) result.set(priceKey(symbol), price);
  };

  if (root.price !== undefined && requested.length === 1) {
    add(requested[0], root.price);
    return result;
  }

  const nested = asRecord(root.data);
  const source = nested ?? root;
  for (const [key, value] of Object.entries(source)) {
    if (["status", "meta", "message", "code"].includes(key.toLowerCase())) continue;
    add(key, value);
  }
  if (Array.isArray(root.data)) {
    for (const item of root.data) {
      const row = asRecord(item);
      if (row && typeof row.symbol === "string") add(row.symbol, row);
    }
  }
  return result;
}

async function syncTwelveData(provider: MarketDataProvider, instruments: MarketInstrument[]): Promise<ProviderPriceGroupResult> {
  const base = assertHttpsProviderUrl(provider, ["api.twelvedata.com"]);
  if (!provider.apiKeyCiphertext) throw new Error(`${provider.name}: save the Twelve Data API key in Data Providers first.`);
  let apiKey: string;
  try {
    apiKey = decryptMarketApiKey(provider.apiKeyCiphertext);
  } catch {
    throw new Error(`${provider.name}: could not decrypt the saved API key. Check MARKET_DATA_ENCRYPTION_KEY.`);
  }

  const result: ProviderPriceGroupResult = {
    providerId: provider.id,
    providerName: provider.name,
    updated: 0,
    failed: 0,
    results: []
  };

  const items = instruments.map((instrument) => ({ instrument, target: twelveTarget(instrument) }));
  for (const item of items) {
    if (item.target.kind === "fixed") await applyFixedPrice(item.instrument, item.target, result);
  }
  const priced = items.filter((item): item is { instrument: MarketInstrument; target: Extract<PriceTarget, { kind: "symbol" }> } => item.target.kind === "symbol");

  const batchSize = Math.max(1, Math.min(100, provider.rateLimitPerMinute || 8));
  const batches: typeof priced[] = [];
  for (let offset = 0; offset < priced.length; offset += batchSize) {
    batches.push(priced.slice(offset, offset + batchSize));
  }

  for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
    if (batchIndex > 0) {
      // Twelve Data's limit is credit based: each symbol in a batch consumes one credit.
      // Wait for the next minute before spending another configured credit budget.
      await new Promise((resolve) => setTimeout(resolve, 60_000));
    }
    const batch = batches[batchIndex];
    const symbols = [...new Set(batch.map((item) => item.target.symbol))];
    const errors = new Map<string, string>();
    const safeMessage = (message: string) => message.split(apiKey).join("[redacted]").replace(/apikey=[^&\s]+/gi, "apikey=[redacted]").slice(0, 240);
    const url = new URL("/price", base.origin);
    url.searchParams.set("symbol", symbols.join(","));
    url.searchParams.set("apikey", apiKey);

    let prices: Map<string, number>;
    try {
      const payload = await fetchJson(url, 25_000);
      prices = collectTwelveDataPrices(payload, symbols, errors);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Twelve Data request failed.";
      for (const item of batch) {
        result.failed += 1;
        result.results.push({ instrumentId: item.instrument.id, symbol: item.instrument.symbol, ok: false, message: `${item.target.symbol}: ${safeMessage(message)}` });
      }
      continue;
    }

    // Retry one silently omitted symbol only within the configured batch budget.
    // Never retry explicit errors, throttles or whole-batch failures.
    const missing = symbols.filter(symbol => !prices.has(priceKey(symbol)) && !errors.has(priceKey(symbol)));
    if (symbols.length > 1 && symbols.length < batchSize && prices.size && missing.length === 1 && !errors.size) {
      const symbol = missing[0];
      url.searchParams.set("symbol", symbol);
      try {
        const retry = collectTwelveDataPrices(await fetchJson(url, 10_000), [symbol], errors);
        const key = priceKey(symbol);
        const price = retry.get(key);
        if (price !== undefined) prices.set(key, price);
      } catch (error) {
        errors.set(priceKey(symbol), error instanceof Error ? error.message : "No price on retry.");
      }
    }
    for (const item of batch) {
      const price = prices.get(priceKey(item.target.symbol));
      if (price === undefined) {
        result.failed += 1;
        result.results.push({ instrumentId: item.instrument.id, symbol: item.instrument.symbol, ok: false, message: `${item.target.symbol} — ${safeMessage(errors.get(priceKey(item.target.symbol)) || "No price returned. Check the listed symbol, plan access and credits.")}` });
        continue;
      }
      await updateInstrumentPrice(item.instrument, { lastPrice: price });
      result.updated += 1;
      result.results.push({ instrumentId: item.instrument.id, symbol: item.instrument.symbol, ok: true, price, message: item.target.note });
    }
  }

  return result;
}

async function syncCommodity(provider:MarketDataProvider, item:MarketInstrument):Promise<PriceResult> {
  const info={instrumentId:item.id,symbol:item.symbol};
  try {
    if (item.market!=="COMMODITIES") throw new Error("This provider only supports Commodities.");
    const q=await commodityQuote(provider,item.symbol);
    const latest=item.priceUpdatedAt?.getTime() ?? 0;
    if (latest>q.at.getTime()) throw new Error(q.source+" returned an older observation. Last price retained.");
    if(latest!==q.at.getTime() || item.lastPrice!==q.price)
      await updateInstrumentPrice(item,{lastPrice:q.price,bid:null,ask:null},q.at);
    return {...info,ok:true,price:q.price,message:q.source+" · "+q.at.toISOString()};
  } catch(e) { return {...info,ok:false,message:e instanceof Error?e.message:"Price unavailable."}; }
}

async function syncProviderGroup(provider: MarketDataProvider, instruments: MarketInstrument[]): Promise<ProviderPriceGroupResult> {
  const vendor = normalizedVendor(provider.vendor);
  if (commodityVendor(provider)) {
    const results:PriceResult[]=[];
    for (const item of instruments) results.push(await syncCommodity(provider,item));
    const updated=results.filter(r=>r.ok).length;
    return {providerId:provider.id,providerName:provider.name,updated,failed:results.length-updated,results};
  }
  if (vendor.includes("binance")) {
    const valid = instruments.filter(i => i.market === "CRYPTO");
    const group = await syncBinance(provider, valid);
    for (const item of instruments.filter(i => i.market !== "CRYPTO")) {
      group.failed++;
      group.results.push({instrumentId:item.id, symbol:item.symbol, ok:false, message:"Binance Spot only supports Crypto. Change the price provider."});
    }
    return group;
  }
  if (vendor.includes("twelvedata")) {
    const result=await syncTwelveData(provider,instruments);
    const candidates=result.results.filter(r=>!r.ok && ["XAG/USD","XAU/USD"].includes(r.symbol)
      && /not available with your plan|not included in your plan/i.test(r.message)
      && instruments.some(i=>i.id===r.instrumentId && i.market==="COMMODITIES"));
    if(candidates.length) {
      const backup=await prisma.marketDataProvider.findFirst({
        where:{enabled:true,category:"PRICES",vendor:"GOLD_API"},orderBy:{priority:"asc"}
      }).catch(()=>null);
      if(backup) for(const r of candidates) {
        const item=instruments.find(i=>i.id===r.instrumentId)!;
        const alt=await syncCommodity(backup,item);
        if(alt.ok) {
          Object.assign(r,alt,{message:"Gold API fallback · "+alt.message});
          result.failed--;result.updated++;
        } else r.message+=" Gold API fallback failed. "+alt.message;
      }
    }
    return result;
  }
  throw new Error(`${provider.vendor} does not have a price-sync adapter yet. Configure Binance Spot for Crypto or Twelve Data for Forex.`);
}

/** Repairs older single rows saved with a name instead of a code (e.g. "US DOLLAR" -> "USD"). */
async function healSingleSymbols<T extends MarketInstrument>(instruments: T[]): Promise<T[]> {
  const healed: T[] = [];
  for (const instrument of instruments) {
    if (!isSingleCandidate(instrument.market, instrument.symbol, instrument.quoteCurrency)) {
      healed.push(instrument);
      continue;
    }
    const code = resolveSingleAssetCode(instrument.symbol, instrument.market);
    if (!code || code === instrument.symbol) {
      healed.push(instrument);
      continue;
    }
    try {
      const updated = await prisma.marketInstrument.update({
        where: { id: instrument.id },
        data: { symbol: code, baseCurrency: instrument.baseCurrency || code }
      });
      healed.push({ ...instrument, ...updated });
    } catch {
      // Another row already uses this code; still price this one correctly without renaming it.
      healed.push({ ...instrument, symbol: code, baseCurrency: instrument.baseCurrency || code });
    }
  }
  return healed;
}

async function runPriceSync(): Promise<MarketPriceSyncResult> {
  const configured = await prisma.marketInstrument.findMany({
    where: { enabled: true },
    include: { provider: true },
    orderBy: [{ market: "asc" }, { symbol: "asc" }]
  });
  const eligible = configured.filter((item) => {
    const provider = item.provider;
    return Boolean(provider && provider.enabled && (provider.category === "PRICES" || provider.category === "MULTI"));
  });
  const instruments = await healSingleSymbols(eligible);

  if (!instruments.length) {
    return {
      success: false,
      message: "No enabled instruments with an enabled PRICES/MULTI provider were found. Enable Binance/Twelve Data and the associated instruments first.",
      providersProcessed: 0,
      instrumentsProcessed: 0,
      instrumentsUpdated: 0,
      instrumentsFailed: 0,
      results: []
    };
  }

  const groups = new Map<string, { provider: MarketDataProvider; instruments: MarketInstrument[] }>();
  for (const instrument of instruments) {
    const provider = instrument.provider as MarketDataProvider;
    const current = groups.get(provider.id) ?? { provider, instruments: [] };
    current.instruments.push(instrument);
    groups.set(provider.id, current);
  }

  const allResults: PriceResult[] = [];
  const providerMessages: string[] = [];
  let updated = 0;
  let failed = 0;

  for (const { provider, instruments: providerInstruments } of groups.values()) {
    try {
      const group = await syncProviderGroup(provider, providerInstruments);
      allResults.push(...group.results);
      updated += group.updated;
      failed += group.failed;
      const providerError = group.failed ? group.results.filter((item) => !item.ok).map((item) => item.message).slice(0, 3).join("; ") : null;
      await prisma.marketDataProvider.update({
        where: { id: provider.id },
        data: { lastSyncAt: group.updated ? new Date() : undefined, lastError: providerError }
      });
      const fallback=group.results.filter(r=>r.ok && r.message.startsWith("Gold API fallback")).map(r=>r.symbol);
      providerMessages.push(`${provider.name}: ${group.updated} updated, ${group.failed} failed`+(fallback.length?" · Gold API fallback "+fallback.join(", "):""));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown provider sync error.";
      failed += providerInstruments.length;
      for (const instrument of providerInstruments) {
        allResults.push({ instrumentId: instrument.id, symbol: instrument.symbol, ok: false, message });
      }
      await prisma.marketDataProvider.update({ where: { id: provider.id }, data: { lastError: message.slice(0, 500) } });
      providerMessages.push(`${provider.name}: ${message}`);
    }
  }

  const success = updated > 0 && failed === 0;
  const partial = updated > 0 && failed > 0;
  return {
    success,
    message: `${partial ? "Price sync partially completed" : success ? "Price sync completed" : "Price sync failed"}: ${updated}/${instruments.length} instruments updated; ${failed} failed. ${providerMessages.join(" | ")}`,
    providersProcessed: groups.size,
    instrumentsProcessed: instruments.length,
    instrumentsUpdated: updated,
    instrumentsFailed: failed,
    results: allResults
  };
}

let inFlightPriceSync: Promise<MarketPriceSyncResult> | null = null;

export async function syncMarketPrices(): Promise<MarketPriceSyncResult> {
  if (inFlightPriceSync) return inFlightPriceSync;
  const task = runPriceSync();
  inFlightPriceSync = task;
  try {
    return await task;
  } finally {
    if (inFlightPriceSync === task) inFlightPriceSync = null;
  }
}
