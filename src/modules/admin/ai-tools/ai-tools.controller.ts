import type { Request, Response } from "express";
import { prisma } from "../../../lib/prisma";
import {
  getAiConfig,
  getProviderForTest,
  getUserAiUsage,
  saveAiLimits,
  saveModel,
  savePrompt,
  saveProvider,
  saveTool,
  saveTextGenerationSettings
} from "./ai-tools.service";
import { testProviderConnection } from "./ai-tools.provider-test.service";
import type {
  LimitsInput,
  ModelInput,
  PromptInput,
  ProviderInput,
  ToolInput,
  UsagePeriod,
  TextGenerationSettingsInput
} from "./ai-tools.validation";

function adminId(req: Request, res: Response): string | null {
  if (!req.admin?.sub) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return req.admin.sub;
}

function routeId(req: Request): string {
  const value = req.params.id;
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export async function getConfigController(_req: Request, res: Response): Promise<void> {
  res.json(await getAiConfig());
}

export async function getUserUsageController(req: Request, res: Response): Promise<void> {
  res.json(await getUserAiUsage(req.query.period as UsagePeriod));
}

export async function createProviderController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await saveProvider(req.body as ProviderInput, actor));
}

export async function updateProviderController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const body = { ...(req.body as ProviderInput), id: routeId(req) };
  res.json(await saveProvider(body, actor));
}

export async function testProviderController(req: Request, res: Response): Promise<void> {
  const provider = await getProviderForTest(routeId(req));
  const result = await testProviderConnection(provider);
  res.json(result);
}

export async function createModelController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await saveModel(req.body as ModelInput, actor));
}

export async function updateModelController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const body = { ...(req.body as ModelInput), id: routeId(req) };
  res.json(await saveModel(body, actor));
}

export async function createPromptController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await savePrompt(req.body as PromptInput, actor));
}

export async function updatePromptController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const body = { ...(req.body as PromptInput), id: routeId(req) };
  res.json(await savePrompt(body, actor));
}

export async function createToolController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await saveTool(req.body as ToolInput, actor));
}

export async function updateToolController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const body = { ...(req.body as ToolInput), id: routeId(req) };
  res.json(await saveTool(body, actor));
}

export async function saveLimitsController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await saveAiLimits(req.body as LimitsInput, actor));
}


export async function saveTextGenerationController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await saveTextGenerationSettings(req.body as TextGenerationSettingsInput, actor));
}
