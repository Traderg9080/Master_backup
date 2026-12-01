import type { Request, Response } from "express";
import {
  adjustCredits,
  deleteRewardRule,
  getCreditsConfig,
  grantDailyReward,
  initializeCreditWallet,
  saveCreditSettings,
  saveRewardRule,
  updateWalletStatus
} from "./credits.service";
import type {
  AdjustCreditsInput,
  CreditSettingsInput,
  RewardRuleInput,
  WalletStatusInput
} from "./credits.validation";

function getAdminId(req: Request, res: Response): string | null {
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

export async function getCreditsConfigController(_req: Request, res: Response): Promise<void> {
  res.json(await getCreditsConfig());
}

export async function adjustCreditsController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;

  const headerKey = req.get("Idempotency-Key")?.trim();
  const input = {
    ...(req.body as AdjustCreditsInput),
    ...(headerKey ? { idempotencyKey: headerKey } : {})
  };

  res.status(201).json(await adjustCredits(input, adminId));
}

export async function saveCreditSettingsController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  res.json(await saveCreditSettings(req.body as CreditSettingsInput, adminId));
}

export async function createRewardRuleController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  res.status(201).json(await saveRewardRule(req.body as RewardRuleInput, undefined, adminId));
}

export async function updateRewardRuleController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  res.json(await saveRewardRule(req.body as RewardRuleInput, routeParam(req.params.id), adminId));
}

export async function grantDailyRewardController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  const transaction = await grantDailyReward(routeParam(req.params.userId), adminId);
  res.status(201).json(transaction);
}


export async function updateWalletStatusController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  const result = await updateWalletStatus(
    routeParam(req.params.userId),
    (req.body as WalletStatusInput).status,
    adminId
  );
  res.json(result);
}

export async function deleteRewardRuleController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  res.json(await deleteRewardRule(routeParam(req.params.id), adminId));
}


export async function initializeCreditWalletController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  res.status(201).json(await initializeCreditWallet(routeParam(req.params.userId), adminId));
}
