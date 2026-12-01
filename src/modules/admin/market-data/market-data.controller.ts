import type { Request, Response } from "express";
import { resolveMarketPair, searchMarketAssets } from "./market-data.asset-search.service";
import type { AssetMarket, AssetSearchMode } from "./market-data.asset-search.service";
import {
  deleteMarketRecord,
  getMarketDataConfig,
  requestMarketSync,
  runProviderTest,
  saveCalendarSource,
  saveInstrument,
  saveNewsSource,
  saveProvider
} from "./market-data.service";
import type {
  CalendarSourceInput,
  InstrumentInput,
  MarketKind,
  NewsSourceInput,
  ProviderInput,
  SyncKind
} from "./market-data.validation";

function adminId(req: Request, res: Response): string | null {
  const id = req.admin?.sub;
  if (!id) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return id;
}

function routeParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export async function getMarketDataConfigController(_req: Request, res: Response): Promise<void> {
  // Exact MarketConfig response shape expected by the existing frontend service.
  res.json(await getMarketDataConfig());
}

export async function createProviderController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await saveProvider(req.body as ProviderInput, undefined, actor));
}

export async function updateProviderController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await saveProvider(req.body as ProviderInput, routeParam(req.params.id), actor));
}

export async function createInstrumentController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await saveInstrument(req.body as InstrumentInput, undefined, actor));
}

export async function updateInstrumentController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await saveInstrument(req.body as InstrumentInput, routeParam(req.params.id), actor));
}

export async function createNewsSourceController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await saveNewsSource(req.body as NewsSourceInput, undefined, actor));
}

export async function updateNewsSourceController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await saveNewsSource(req.body as NewsSourceInput, routeParam(req.params.id), actor));
}

export async function createCalendarSourceController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await saveCalendarSource(req.body as CalendarSourceInput, undefined, actor));
}

export async function updateCalendarSourceController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await saveCalendarSource(req.body as CalendarSourceInput, routeParam(req.params.id), actor));
}

export async function deleteMarketRecordController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  await deleteMarketRecord(
    routeParam(req.params.kind) as MarketKind,
    routeParam(req.params.id),
    actor
  );
  res.status(204).send();
}

export async function testProviderController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await runProviderTest(routeParam(req.params.id), actor));
}

export async function syncMarketDataController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await requestMarketSync(routeParam(req.params.kind) as SyncKind, actor));
}

export async function searchAssetsController(req: Request, res: Response): Promise<void> {
  const q = req.query as unknown as {
    providerId: string; market: AssetMarket; mode: AssetSearchMode; q: string; base: string; limit: number;
  };
  res.json(await searchMarketAssets(q));
}

export async function resolvePairController(req: Request, res: Response): Promise<void> {
  const q = req.query as unknown as { providerId: string; market: AssetMarket; base: string; quote: string };
  const pair = await resolveMarketPair(q);
  if (!pair) {
    res.status(404).json({ success: false, message: `${q.base.toUpperCase()}/${q.quote.toUpperCase()} is not listed by this provider.` });
    return;
  }
  res.json(pair);
}
