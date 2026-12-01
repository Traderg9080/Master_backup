import type { Request, Response } from "express";
import { getMyCreditsOverview } from "./credits.service";

export async function getMyCreditsOverviewController(req: Request, res: Response): Promise<void> {
  const userId = req.user?.sub;
  if (!userId) {
    res.status(401).json({ success: false, message: "Authentication required." });
    return;
  }
  const data = await getMyCreditsOverview(userId);
  res.json({ success: true, data });
}
