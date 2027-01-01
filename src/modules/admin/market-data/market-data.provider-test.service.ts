import { commodityQuote, commodityVendor } from "./market-data.commodities";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { MarketDataProvider } from "@prisma/client";
import { decryptMarketApiKey } from "./market-data.crypto.service";

type ProviderProbe = {
  path: string;
  authentication: "none" | "bearer" | "twelvedata-query" | "coingecko-header" | "alphavantage-query" | "marketaux-query" | "showmytrades-query";
  requiresKey?: boolean;
};

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113);
}

function isPrivateAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  if (isIP(normalized) === 4) return isPrivateIpv4(normalized);
  if (isIP(normalized) === 6) {
    if (normalized === "::" || normalized === "::1") return true;
    if (/^(fc|fd|fe[89ab])/i.test(normalized)) return true;
    if (normalized.startsWith("::ffff:")) {
      const mapped = normalized.slice(7);
      if (isIP(mapped) === 4) return isPrivateIpv4(mapped);
    }
  }
  return false;
}

async function assertPublicHttpTarget(url: URL): Promise<void> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("Local/private provider hosts are not allowed for connection tests.");
  }

  const literal = isIP(hostname);
  const addresses = literal
    ? [{ address: hostname, family: literal }]
    : await lookup(hostname, { all: true, verbatim: true });

  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error("Provider host resolves to a private or reserved network address and cannot be tested.");
  }
}

function providerProbe(vendor: string): ProviderProbe {
  const normalized = vendor.toLowerCase().replace(/[^a-z0-9]/g, "");

  if (normalized.includes("binance")) {
    return { path: "api/v3/ping", authentication: "none" };
  }
  if (normalized.includes("twelvedata")) {
    return { path: "time_series?symbol=EUR%2FUSD&interval=1min&outputsize=1", authentication: "twelvedata-query", requiresKey: true };
  }
  if (normalized.includes("coingecko")) {
    return { path: "ping", authentication: "coingecko-header", requiresKey: true };
  }
  if (normalized.includes("frankfurter")) {
    return { path: "rates?base=USD&quotes=INR", authentication: "none" };
  }
  if (normalized.includes("oanda")) {
    return { path: "v3/accounts", authentication: "bearer", requiresKey: true };
  }
  if (normalized.includes("alphavantage")) {
    return { path: "query?function=CURRENCY_EXCHANGE_RATE&from_currency=USD&to_currency=INR", authentication: "alphavantage-query", requiresKey: true };
  }
  if (normalized.includes("marketaux")) {
    return { path: "", authentication: "marketaux-query", requiresKey: true };
  }
  if (normalized.includes("showmytrades")) {
    return { path: "", authentication: "showmytrades-query" };
  }
  if (normalized.includes("kraken")) {
    return { path: "0/public/SystemStatus", authentication: "none" };
  }
  if (normalized.includes("coinbase")) {
    return { path: "time", authentication: "none" };
  }

  return { path: "", authentication: "bearer" };
}

function buildProbeUrl(baseUrl: URL, probe: ProviderProbe, apiKey: string): URL {
  const base = new URL(baseUrl.toString());
  base.search = "";
  base.hash = "";

  // Marketaux providers are configured with the full /v1/news/all endpoint,
  // so preserve that path rather than appending a trailing slash.
  if (probe.authentication === "marketaux-query") {
    const target = new URL(base.toString());
    target.pathname = target.pathname.replace(/\/+$/, "");
    target.searchParams.set("api_token", apiKey);
    target.searchParams.set("limit", "1");
    target.searchParams.set("language", "en");
    return target;
  }

  if (probe.authentication === "showmytrades-query") {
    const target = new URL(base.toString());
    target.pathname = target.pathname.replace(/\/+$/, "");
    target.searchParams.set("currency", "USD,EUR");
    target.searchParams.set("impact", "high");
    target.searchParams.set("days", "1");
    target.searchParams.set("format", "json");
    return target;
  }

  if (!base.pathname.endsWith("/")) base.pathname += "/";
  const target = probe.path ? new URL(probe.path, base) : new URL(base);
  if (probe.authentication === "twelvedata-query" || probe.authentication === "alphavantage-query") {
    target.searchParams.set("apikey", apiKey);
  }
  return target;
}

function providerPayloadError(vendor: string, body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  const normalized = vendor.toLowerCase().replace(/[^a-z0-9]/g, "");

  if (normalized.includes("twelvedata") && value.status === "error") {
    return typeof value.message === "string" ? value.message : "Twelve Data returned an API error.";
  }
  if (normalized.includes("alphavantage")) {
    const message = value["Error Message"] ?? value.Note ?? value.Information;
    if (typeof message === "string") return message;
  }
  if (normalized.includes("marketaux") && value.error && typeof value.error === "object") {
    const message = (value.error as Record<string, unknown>).message;
    return typeof message === "string" ? message : "Marketaux returned an API error.";
  }
  if (normalized.includes("showmytrades") && !Array.isArray(value.events)) {
    return "ShowMyTrades response did not contain a valid events array.";
  }
  if (normalized.includes("oanda") && typeof value.errorMessage === "string") {
    return value.errorMessage;
  }
  if (normalized.includes("kraken") && Array.isArray(value.error) && value.error.length > 0) {
    return "Kraken returned an API error.";
  }
  return null;
}

export async function testMarketProvider(provider: MarketDataProvider): Promise<{
  ok: boolean;
  message: string;
  latencyMs?: number;
}> {
  const started = Date.now();
  const feed=commodityVendor(provider);
  if(feed) {
    try {
      const symbol=feed==="eiadaily"?"WTI/USD":"XAG/USD";
      const q=await commodityQuote(provider,symbol,true);
      return {ok:true,message:q.source+" · "+symbol+" · "+q.price+" · "+q.at.toISOString(),latencyMs:Date.now()-started};
    } catch(e) {
      return {ok:false,message:e instanceof Error?e.message:"Provider test failed.",latencyMs:Date.now()-started};
    }
  }

  if (!provider.baseUrl.trim()) {
    return { ok: false, message: "Set a base API URL before testing this provider." };
  }

  let baseUrl: URL;
  try {
    baseUrl = new URL(provider.baseUrl);
  } catch {
    return { ok: false, message: "Provider base URL is invalid." };
  }

  if (!["https:", "http:"].includes(baseUrl.protocol)) {
    return { ok: false, message: "Only HTTP and HTTPS provider URLs are supported." };
  }
  if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    return { ok: false, message: "Base URL must not contain credentials, query parameters or a fragment." };
  }
  if (process.env.NODE_ENV === "production" && baseUrl.protocol !== "https:") {
    return { ok: false, message: "HTTPS is required for provider tests in production." };
  }

  let apiKey = "";
  if (provider.apiKeyCiphertext) {
    try {
      apiKey = decryptMarketApiKey(provider.apiKeyCiphertext);
    } catch {
      return { ok: false, message: "Could not decrypt provider key. Check MARKET_DATA_ENCRYPTION_KEY." };
    }
  }

  const probe = providerProbe(provider.vendor);
  if (probe.requiresKey && !apiKey) {
    return { ok: false, message: `${provider.vendor} requires an API key. Save the key before testing.` };
  }

  let target: URL;
  try {
    target = buildProbeUrl(baseUrl, probe, apiKey);
    await assertPublicHttpTarget(target);
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Provider host was rejected.",
      latencyMs: Date.now() - started
    };
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (probe.authentication === "bearer" && apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (probe.authentication === "coingecko-header" && apiKey) headers["x-cg-demo-api-key"] = apiKey;

  const controller = new AbortController();
  const timeoutMs = probe.authentication === "marketaux-query" ? 30000 : 10000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(target, {
      method: "GET",
      headers,
      signal: controller.signal,
      redirect: "manual"
    });

    const latencyMs = Date.now() - started;

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      return { ok: false, message: "Provider redirected the request. Use its canonical API base URL; redirects are not followed for security.", latencyMs };
    }

    const responseText = await response.text();
    let payload: unknown = null;
    if (responseText) {
      try { payload = JSON.parse(responseText) as unknown; } catch { payload = null; }
    }

    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: `Provider rejected the credentials (HTTP ${response.status}). Check the API key and account permissions.`, latencyMs };
    }

    if (response.status < 200 || response.status >= 300) {
      return {
        ok: false,
        message: `Provider test endpoint returned HTTP ${response.status}. Check the selected vendor preset and base URL.`,
        latencyMs
      };
    }

    const payloadError = providerPayloadError(provider.vendor, payload);
    if (payloadError) {
      return { ok: false, message: `Provider responded but rejected the request: ${payloadError}`, latencyMs };
    }

    return {
      ok: true,
      message: `${provider.vendor} connection test succeeded (HTTP ${response.status}). This verifies the test endpoint and credentials; it does not start a live feed worker.`,
      latencyMs
    };
  } catch (error) {
    const timeoutError = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      message: timeoutError ? `Provider connection timed out after ${Math.round(timeoutMs / 1000)} seconds.` : "Could not reach provider. Verify the URL and outbound network access.",
      latencyMs: Date.now() - started
    };
  } finally {
    clearTimeout(timeout);
  }
}
