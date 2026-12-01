import type { Request, Response } from "express";
import { createPriceAlertSchema } from "./price-alerts.validation";
import { createUserPriceAlert, deleteUserPriceAlert, getUserPriceAlerts } from "./price-alerts.service";

function currentUserId(req: Request, res: Response): string | null {
  const userId = req.user?.sub;
  if (!userId) {
    res.status(401).json({ success: false, message: "Authentication required." });
    return null;
  }
  return userId;
}

export async function getUserPriceAlertsController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res);
  if (!userId) return;
  res.json({ success: true, data: await getUserPriceAlerts(userId) });
}

export async function createUserPriceAlertController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res);
  if (!userId) return;

  const parsed = createPriceAlertSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Provide an instrument, a positive target price and a valid three-letter currency." });
    return;
  }

  const alert = await createUserPriceAlert(userId, parsed.data);
  res.status(201).json({ success: true, message: "Price alert saved to your account.", data: alert });
}

export async function deleteUserPriceAlertController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res);
  if (!userId) return;

  const alertId = Array.isArray(req.params.alertId) ? req.params.alertId[0] : req.params.alertId;
  if (!alertId || alertId.length > 191) {
    res.status(400).json({ success: false, message: "Invalid price alert ID." });
    return;
  }

  await deleteUserPriceAlert(userId, alertId);
  res.json({ success: true, message: "Price alert deleted." });
}
