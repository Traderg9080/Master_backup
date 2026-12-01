import type { Request, Response } from "express";
import { createSavedAnalysis, deleteSavedAnalysis, listSavedAnalyses } from "./saved-analysis.service";
import { createSavedAnalysisSchema } from "./saved-analysis.validation";

function currentUserId(req: Request, res: Response): string | null {
  const userId = req.user?.sub;
  if (!userId) {
    res.status(401).json({ success: false, message: "Authentication required." });
    return null;
  }
  return userId;
}

export async function listSavedAnalysesController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res);
  if (!userId) return;
  const data = await listSavedAnalyses(userId);
  res.json({ success: true, data });
}

export async function createSavedAnalysisController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res);
  if (!userId) return;
  const parsed = createSavedAnalysisSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Provide a title and analysis content (up to 20,000 characters).", issues: parsed.error.issues });
    return;
  }
  const data = await createSavedAnalysis(userId, parsed.data);
  res.status(201).json({ success: true, data });
}

export async function deleteSavedAnalysisController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res);
  if (!userId) return;
  const id = Array.isArray(req.params.analysisId) ? req.params.analysisId[0] : req.params.analysisId;
  if (!id || id.length > 191) {
    res.status(400).json({ success: false, message: "Invalid saved analysis ID." });
    return;
  }
  const deleted = await deleteSavedAnalysis(userId, id);
  if (!deleted) {
    res.status(404).json({ success: false, message: "Saved analysis not found." });
    return;
  }
  res.json({ success: true, message: "Saved analysis deleted." });
}
