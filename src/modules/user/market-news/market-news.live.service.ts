import { createHash } from "node:crypto";
import { prisma } from "../../../lib/prisma";
import { syncMarketauxNews } from "../../admin/market-data/market-data.news-sync.service";

export type LiveNewsItem = {
  id: string; category: "FOREX" | "CRYPTO"; title: string; summary: string; url: string; imageUrl: string | null;
  publishedAt: string | null; source: string; origin: "PROVIDER" | "LIVE_FEED";
  sentiment: number | null; tone: "BULLISH" | "BEARISH" | "NEUTRAL"; assets: string[];
};
export type LiveNewsResult = {
  items: LiveNewsItem[]; total: number; generatedAt: string;
  sources: { name: string; count: number }[];
  pulse: { bullish: number; bearish: number; neutral: number; average: number | null };
  topAssets: { asset: string; count: number }[];
  feedStatus: { providerArticles: number; liveFeedArticles: number; liveFeedOk: boolean; providerSyncedAt: string | null };
};

/* ------------------------------ helpers ------------------------------ */
const decodeOnce = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&nbsp;|&#160;|&#xA0;/gi, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&rsquo;|&lsquo;/g, "'").replace(/&ldquo;|&rdquo;/g, '"').replace(/&ndash;|&mdash;/g, "-").replace(/&hellip;/g, "...")
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
const decodeEntities = (s: string) => decodeOnce(decodeOnce(s)); // feeds are often double-escaped (&amp;nbsp;)
const stripHtml = (s: string) => decodeEntities(s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const tag = (block: string, name: string) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return m ? m[1] : "";
};

const attr = (block: string, tagName: string, attrName: string) => {
  const m = new RegExp(`<${tagName}\\b[^>]*\\b${attrName}=["']([^"']+)["']`, "i").exec(block);
  return m ? decodeEntities(m[1]).trim() : "";
};
function imageFrom(block: string): string | null {
  const candidates = [
    attr(block, "media:content", "url"), attr(block, "media:thumbnail", "url"),
    /<enclosure\b[^>]*type=["']image[^"']*["'][^>]*url=["']([^"']+)["']/i.exec(block)?.[1] ?? "",
    /<enclosure\b[^>]*url=["']([^"']+\.(?:jpe?g|png|webp)[^"']*)["']/i.exec(block)?.[1] ?? "",
    /<img\b[^>]*\bsrc=["']([^"']+)["']/i.exec(decodeEntities(tag(block, "description")) + decodeEntities(tag(block, "content:encoded")))?.[1] ?? ""
  ];
  const found = candidates.map((c) => decodeEntities(c).trim()).find((c) => /^https?:\/\//i.test(c) && !/\.(gif|svg)(\?|$)/i.test(c));
  return found ?? null;
}

const normTitle = (t: string) => t.toLowerCase().replace(/\s[-–|]\s[^-–|]{2,40}$/, "").replace(/[^a-z0-9]/g, "").slice(0, 70);

const POSITIVE = ["surge", "surges", "rally", "rallies", "gain", "gains", "rise", "rises", "jumps", "soar", "soars", "record high", "bullish", "upbeat", "strengthens", "rebound", "recovers", "beats", "optimism", "boost", "climb", "climbs", "approval", "inflows", "breakout"];
const NEGATIVE = ["fall", "falls", "drop", "drops", "plunge", "plunges", "slump", "slumps", "tumble", "tumbles", "bearish", "weakens", "selloff", "sell-off", "crash", "fear", "losses", "decline", "declines", "slides", "risk-off", "recession", "outflows", "hack", "lawsuit", "ban", "misses", "warns"];
function headlineScore(text: string): number {
  const t = ` ${text.toLowerCase()} `;
  let score = 0;
  for (const w of POSITIVE) if (t.includes(` ${w} `) || t.includes(` ${w},`)) score += 1;
  for (const w of NEGATIVE) if (t.includes(` ${w} `) || t.includes(` ${w},`)) score -= 1;
  return Math.max(-1, Math.min(1, score / 3));
}
const toneOf = (s: number | null): LiveNewsItem["tone"] => s == null ? "NEUTRAL" : s >= 0.15 ? "BULLISH" : s <= -0.15 ? "BEARISH" : "NEUTRAL";

const ASSETS: [string, RegExp][] = [
  ["USD", /\b(dollar|usd|fed|federal reserve|greenback|dxy)\b/i], ["EUR", /\b(euro|eur|ecb)\b/i], ["GBP", /\b(pound|sterling|gbp|boe|bank of england)\b/i],
  ["JPY", /\b(yen|jpy|boj|bank of japan)\b/i], ["INR", /\b(rupee|inr|rbi)\b/i], ["CHF", /\b(franc|chf|snb)\b/i], ["AUD", /\b(aussie|aud|rba)\b/i],
  ["CAD", /\b(loonie|cad|boc)\b/i], ["GOLD", /\b(gold|xau)\b/i], ["OIL", /\b(oil|crude|brent|wti)\b/i],
  ["BTC", /\b(bitcoin|btc)\b/i], ["ETH", /\b(ethereum|ether|eth)\b/i], ["SOL", /\b(solana|sol)\b/i], ["XRP", /\b(xrp|ripple)\b/i],
  ["USDT", /\b(tether|usdt)\b/i], ["BNB", /\b(bnb|binance coin)\b/i], ["DOGE", /\b(dogecoin|doge)\b/i]
];
const assetsIn = (text: string) => ASSETS.filter(([, re]) => re.test(text)).map(([code]) => code).slice(0, 5);

/* ---------------------------- live RSS feeds ---------------------------- */
type Feed = { url: string; category: "FOREX" | "CRYPTO"; label: string };
const FEEDS: Feed[] = [
  { url: "https://news.google.com/rss/search?q=forex+OR+%22currency+market%22+OR+%22US+dollar%22+when:1d&hl=en-IN&gl=IN&ceid=IN:en", category: "FOREX", label: "Google News · Forex" },
  { url: "https://news.google.com/rss/search?q=bitcoin+OR+ethereum+OR+crypto+when:1d&hl=en-IN&gl=IN&ceid=IN:en", category: "CRYPTO", label: "Google News · Crypto" },
  { url: "https://www.fxstreet.com/rss/news", category: "FOREX", label: "FXStreet" },
  { url: "https://cointelegraph.com/rss", category: "CRYPTO", label: "Cointelegraph" },
  { url: "https://www.coindesk.com/arc/outboundfeeds/rss/", category: "CRYPTO", label: "CoinDesk" }
];
async function fetchFeed(feed: Feed): Promise<LiveNewsItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(feed.url, { signal: controller.signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; TraderWorldAI/1.0)", Accept: "application/rss+xml, application/xml, text/xml" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];
    const out: LiveNewsItem[] = [];
    for (const block of blocks.slice(0, 25)) {
      let title = stripHtml(tag(block, "title"));
      const link = decodeEntities(tag(block, "link")).trim();
      if (!title || !/^https?:\/\//.test(link)) continue;
      const sourceTag = stripHtml(tag(block, "source"));
      let source = sourceTag || feed.label;
      if (sourceTag && title.endsWith(` - ${sourceTag}`)) title = title.slice(0, -(sourceTag.length + 3)).trim();
      const published = new Date(decodeEntities(tag(block, "pubDate")));
      let summary = stripHtml(tag(block, "description"));
      if (summary.length < 25 || summary.toLowerCase().startsWith(title.toLowerCase().slice(0, 40)) ) summary = "";
      summary = summary.slice(0, 280);
      const score = headlineScore(`${title}. ${summary}`);
      out.push({
        id: `feed:${createHash("sha1").update(link).digest("hex").slice(0, 20)}`, category: feed.category, title, summary, url: link, imageUrl: imageFrom(block),
        publishedAt: Number.isNaN(published.getTime()) ? null : published.toISOString(), source, origin: "LIVE_FEED",
        sentiment: score, tone: toneOf(score), assets: assetsIn(`${title} ${summary}`)
      });
    }
    return out;
  } finally { clearTimeout(timer); }
}

let feedCache: { at: number; items: LiveNewsItem[]; ok: boolean } | null = null;
let feedInflight: Promise<void> | null = null;
async function loadFeeds(): Promise<{ items: LiveNewsItem[]; ok: boolean }> {
  if (feedCache && Date.now() - feedCache.at < 90_000) return feedCache;
  if (!feedInflight) {
    feedInflight = (async () => {
      const settled = await Promise.allSettled(FEEDS.map(fetchFeed));
      const items = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
      const ok = items.length > 0;
      if (ok || !feedCache) feedCache = { at: Date.now(), items: ok ? items : feedCache?.items ?? [], ok };
      else feedCache = { ...feedCache, at: Date.now() - 60_000 }; // retry soon, keep last good items
    })().finally(() => { feedInflight = null; });
  }
  await Promise.race([feedInflight, new Promise((r) => setTimeout(r, 9_000))]);
  return feedCache ?? { items: [], ok: false };
}

/* ------------------- provider (Marketaux) background refresh ------------------- */
let lastProviderKick = 0; let providerRunning = false;
function kickProviderSync(newestAt: Date | null) {
  const now = Date.now();
  const stale = !newestAt || now - newestAt.getTime() > 15 * 60_000;
  if (!stale || providerRunning || now - lastProviderKick < 5 * 60_000) return;
  lastProviderKick = now; providerRunning = true;
  void syncMarketauxNews().catch(() => undefined).finally(() => { providerRunning = false; });
}


/* ------------------- og:image enrichment for stories without a picture ------------------- */
const ogCache = new Map<string, { at: number; img: string | null }>();
async function ogImage(url: string): Promise<string | null> {
  const hit = ogCache.get(url);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.img;
  let img: string | null = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_000);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (compatible; TraderWorldAI/1.0)", Accept: "text/html" } });
    const html = (await res.text()).slice(0, 120_000);
    const m = /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/i.exec(html) ?? /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i.exec(html);
    const candidate = m ? decodeEntities(m[1]).trim() : "";
    img = /^https?:\/\//i.test(candidate) ? candidate : null;
  } catch { img = null; } finally { clearTimeout(timer); }
  ogCache.set(url, { at: Date.now(), img });
  return img;
}
async function enrichImages(items: LiveNewsItem[]): Promise<void> {
  const need = items.filter((i) => !i.imageUrl && !/news\.google\./i.test(i.url)).slice(0, 14);
  let cursor = 0;
  const worker = async () => { while (cursor < need.length) { const item = need[cursor++]; const img = await ogImage(item.url); if (img) item.imageUrl = img; } };
  await Promise.race([Promise.all([worker(), worker(), worker(), worker()]), new Promise((r) => setTimeout(r, 5_000))]);
}
const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 3));
function similar(a: string, b: string): boolean {
  const x = words(a), y = words(b);
  if (x.size < 4 || y.size < 4) return false;
  let hit = 0; x.forEach((w) => { if (y.has(w)) hit++; });
  return hit / Math.min(x.size, y.size) >= 0.8;
}

/* --------------------------------- main --------------------------------- */
export async function getLiveNews(input: { category?: "FOREX" | "CRYPTO"; q?: string; limit: number }): Promise<LiveNewsResult> {
  const rows = await prisma.marketNewsArticle.findMany({
    where: input.category ? { category: input.category } : {},
    orderBy: [{ publishedAt: "desc" }, { fetchedAt: "desc" }], take: 60,
    select: { id: true, category: true, title: true, description: true, snippet: true, url: true, imageUrl: true, publishedAt: true, sourceDomain: true, sentimentScore: true, fetchedAt: true }
  });
  const newestStored = rows.reduce<Date | null>((acc, r) => { const d = r.publishedAt ?? r.fetchedAt; return !acc || d > acc ? d : acc; }, null);
  kickProviderSync(newestStored);

  const provider: LiveNewsItem[] = rows.map((r) => {
    const sentiment = r.sentimentScore == null ? headlineScore(r.title) : Math.max(-1, Math.min(1, r.sentimentScore));
    const summary = (r.description || r.snippet || "").slice(0, 280);
    return {
      id: r.id, category: (r.category === "CRYPTO" ? "CRYPTO" : "FOREX") as "FOREX" | "CRYPTO", title: r.title, summary, url: r.url,
      imageUrl: r.imageUrl || null, publishedAt: (r.publishedAt ?? r.fetchedAt).toISOString(), source: r.sourceDomain || "Market data provider",
      origin: "PROVIDER" as const, sentiment, tone: toneOf(sentiment), assets: assetsIn(`${r.title} ${summary}`)
    };
  });

  const feeds = await loadFeeds();
  const live = feeds.items.filter((i) => !input.category || i.category === input.category);

  const seen = new Set<string>(); const seenUrl = new Set<string>(); const merged: LiveNewsItem[] = [];
  for (const item of [...provider, ...live]) {
    const key = normTitle(item.title) || item.id;
    const urlKey = item.url.replace(/^https?:\/\/(www\.)?/i, "").split(/[?#]/)[0].replace(/\/$/, "");
    if (seen.has(key) || seenUrl.has(urlKey)) continue;
    const dup = merged.find((m) => similar(m.title, item.title));
    if (dup) { if (!dup.imageUrl && item.imageUrl) dup.imageUrl = item.imageUrl; if (!dup.summary && item.summary) dup.summary = item.summary; continue; }
    seen.add(key); seenUrl.add(urlKey); merged.push(item);
  }
  const q = input.q?.trim().toLowerCase();
  const filtered = (q ? merged.filter((i) => `${i.title} ${i.summary} ${i.source} ${i.assets.join(" ")}`.toLowerCase().includes(q)) : merged)
    .sort((a, b) => (b.publishedAt ? Date.parse(b.publishedAt) : 0) - (a.publishedAt ? Date.parse(a.publishedAt) : 0));
  const items = filtered.slice(0, input.limit);
  await enrichImages(items);

  const scored = items.filter((i) => i.sentiment != null);
  const pulse = {
    bullish: items.filter((i) => i.tone === "BULLISH").length, bearish: items.filter((i) => i.tone === "BEARISH").length,
    neutral: items.filter((i) => i.tone === "NEUTRAL").length,
    average: scored.length ? scored.reduce((a, i) => a + (i.sentiment ?? 0), 0) / scored.length : null
  };
  const assetCount = new Map<string, number>(); const sourceCount = new Map<string, number>();
  for (const i of items) { i.assets.forEach((a) => assetCount.set(a, (assetCount.get(a) ?? 0) + 1)); sourceCount.set(i.source, (sourceCount.get(i.source) ?? 0) + 1); }
  return {
    items, total: filtered.length, generatedAt: new Date().toISOString(),
    sources: [...sourceCount].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    pulse, topAssets: [...assetCount].map(([asset, count]) => ({ asset, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    feedStatus: { providerArticles: provider.length, liveFeedArticles: live.length, liveFeedOk: feeds.ok, providerSyncedAt: newestStored ? newestStored.toISOString() : null }
  };
}
