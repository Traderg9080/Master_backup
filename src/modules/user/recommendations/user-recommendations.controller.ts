import type { Request, Response } from "express";
import { getUserTradingRecommendations } from "./user-trading-context.service";

export async function getMyTradingRecommendationsController(req: Request, res: Response): Promise<void> {
  const userId = req.user?.sub;
  if (!userId) {
    res.status(401).json({ success: false, message: "Authentication required." });
    return;
  }
  const recommendations = await getUserTradingRecommendations(userId);
  res.json({ success: true, data: recommendations });
}
