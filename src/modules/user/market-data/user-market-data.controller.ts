import { checkCandles } from "../ai/signal-evidence";
import { USER_VISIBLE_MARKETS } from "./market-types";
import type { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../../../lib/prisma";
import { getUserMarketOverview, getUserWatchlist, addUserWatchlist, removeUserWatchlist, getInstrumentPriceHistory, searchUserMarketInstruments, addUserCustomInstrument, getUserCustomInstruments, removeUserCustomInstrument, getUserCustomInstrumentHistory, getUserLiveTicker, getLiveChart, getPairBreakdown, getFxRates } from "./user-market-data.service";

const addSchema = z.object({ instrumentId: z.string().trim().min(1).max(191) });
const searchSchema = z.object({
  q: z.string().trim().max(80).optional(),
  market: z.enum(USER_VISIBLE_MARKETS).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional()
});

function currentUserId(req: Request, res: Response): string | null {
  const userId = req.user?.sub;
  if (!userId) { res.status(401).json({ success: false, message: "Authentication required." }); return null; }
  return userId;
}

export async function getUserMarketOverviewController(_req: Request, res: Response): Promise<void> {
  const data = await getUserMarketOverview();
  res.json({ success: true, data });
}
export async function searchUserMarketInstrumentsController(req: Request, res: Response): Promise<void> {
  const parsed = searchSchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid market search parameters." });
    return;
  }
  const instruments = await searchUserMarketInstruments(parsed.data);
  res.json({
    success: true,
    data: instruments,
    meta: { count: instruments.length, source: "ADMIN_CONFIGURED_INSTRUMENTS" }
  });
}

export async function getUserWatchlistController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res); if (!userId) return;
  res.json({ success: true, data: await getUserWatchlist(userId) });
}
export async function addUserWatchlistController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res); if (!userId) return;
  const parsed = addSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ success: false, message: "A valid instrumentId is required." }); return; }
  res.status(201).json({ success: true, data: await addUserWatchlist(userId, parsed.data.instrumentId) });
}
export async function removeUserWatchlistController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res); if (!userId) return;
  const instrumentId = Array.isArray(req.params.instrumentId) ? req.params.instrumentId[0] : req.params.instrumentId;
  if (!instrumentId || instrumentId.length > 191) { res.status(400).json({ success: false, message: "Invalid instrumentId." }); return; }
  await removeUserWatchlist(userId, instrumentId);
  res.json({ success: true, message: "Instrument removed from watchlist." });
}

export async function getInstrumentPriceHistoryController(req: Request, res: Response): Promise<void> {
  const instrumentId = Array.isArray(req.params.instrumentId) ? req.params.instrumentId[0] : req.params.instrumentId;
  if (!instrumentId || instrumentId.length > 191) { res.status(400).json({ success: false, message: "Invalid instrumentId." }); return; }
  const range = typeof req.query.range === "string" && ["24h", "7d", "30d"].includes(req.query.range) ? req.query.range : "24h";
  const instrument = await prisma.marketInstrument.findFirst({ where: {
    id: instrumentId,
    enabled: true,
    market: { in: [...USER_VISIBLE_MARKETS] },
    provider: { is: { enabled: true, category: { in: ["PRICES", "MULTI"] } } }
  }, select: { id: true } });
  if (instrument) { res.json({ success: true, data: await getInstrumentPriceHistory(instrumentId, range) }); return; }
  const userId = currentUserId(req, res); if (!userId) return;
  const data = await getUserCustomInstrumentHistory(userId, instrumentId, range);
  res.json({ success: true, data });
}


const customAddSchema = z.object({
  symbol: z.string().trim().min(2).max(30),
  market: z.enum(["FOREX", "CRYPTO"])
});

export async function getUserCustomInstrumentsController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res); if (!userId) return;
  res.json({ success: true, data: await getUserCustomInstruments(userId) });
}
export async function addUserCustomInstrumentController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res); if (!userId) return;
  const parsed = customAddSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ success: false, message: "Provide a valid Forex or Crypto symbol." }); return; }
  const instrument = await addUserCustomInstrument(userId, parsed.data);
  res.status(201).json({ success: true, data: instrument, message: "Instrument validated with the configured provider and added to your personal markets." });
}
export async function removeUserCustomInstrumentController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res); if (!userId) return;
  const id = Array.isArray(req.params.instrumentId) ? req.params.instrumentId[0] : req.params.instrumentId;
  if (!id || id.length > 191) { res.status(400).json({ success: false, message: "Invalid instrument ID." }); return; }
  await removeUserCustomInstrument(userId, id);
  res.json({ success: true, message: "Custom instrument removed." });
}

export async function getUserLiveTickerController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res); if (!userId) return;
  res.json({ success: true, data: await getUserLiveTicker(userId, typeof req.query.currency === "string" ? req.query.currency : undefined) });
}

export async function getLiveChartController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res); if (!userId) return;
  const instrumentId = Array.isArray(req.params.instrumentId) ? req.params.instrumentId[0] : req.params.instrumentId;
  if (!instrumentId || instrumentId.length > 191) { res.status(400).json({ success: false, message: "Invalid instrumentId." }); return; }
  const range = typeof req.query.range === "string" ? req.query.range : "24h";
  const timeframe = typeof req.query.timeframe === "string" && ["1m", "5m", "15m", "30m", "1H", "4H", "1D", "1W"].includes(req.query.timeframe) ? req.query.timeframe : undefined;
  if (req.query.preview==="signal" && timeframe) {
    res.setHeader("Cache-Control","private, no-store");
    const chart=await getLiveChart(userId,instrumentId,"24h",undefined,timeframe);
    const evidence=checkCandles(chart,{instrumentId,timeframe},Date.now(),true);
    const bars=evidence.candles;
    const last=bars[bars.length-1];
    const previous=bars.slice(-21,-1);
    const high=previous.length ? Math.max(...previous.map(b=>b.high)) : last.high;
    const low=previous.length ? Math.min(...previous.map(b=>b.low)) : last.low;
    const state=previous.length<20 ? "Building 20-bar range" : last.close>high ? "Close above prior range" :
      last.close<low ? "Close below prior range" : "Inside prior range";
    res.json({success:true,data:{instrumentId,timeframe,source:evidence.source,count:bars.length,
      ready:evidence.verified,last,high,low,prior:previous.length,state,
      body:last.close>last.open?"Bullish candle":last.close<last.open?"Bearish candle":"Flat candle",
      checkedAt:new Date().toISOString()}});
    return;
  }
  res.json({ success: true, data: await getLiveChart(userId, instrumentId, range, typeof req.query.currency === "string" ? req.query.currency : undefined, timeframe) });
}

export async function getPairBreakdownController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res); if (!userId) return;
  const instrumentId = Array.isArray(req.params.instrumentId) ? req.params.instrumentId[0] : req.params.instrumentId;
  if (!instrumentId || instrumentId.length > 191) { res.status(400).json({ success: false, message: "Invalid instrumentId." }); return; }
  const range = typeof req.query.range === "string" ? req.query.range : "24h";
  res.json({ success: true, data: await getPairBreakdown(userId, instrumentId, range, typeof req.query.currency === "string" ? req.query.currency : undefined) });
}

export async function getFxRatesController(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await getFxRates() });
}
