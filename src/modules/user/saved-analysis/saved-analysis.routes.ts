import { Router } from "express";
import rateLimit from "express-rate-limit";
import { requireUser } from "../../../middleware/auth";
import {
  createSavedAnalysisController,
  deleteSavedAnalysisController,
  listSavedAnalysesController
} from "./saved-analysis.controller";

const router = Router();
const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false });
router.use(requireUser);
router.get("/", listSavedAnalysesController);
router.post("/", writeLimiter, createSavedAnalysisController);
router.delete("/:analysisId", writeLimiter, deleteSavedAnalysisController);

export default router;
