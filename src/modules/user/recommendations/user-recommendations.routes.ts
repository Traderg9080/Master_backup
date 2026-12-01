import { Router } from "express";
import rateLimit from "express-rate-limit";
import { getMyTradingRecommendationsController } from "./user-recommendations.controller";

const router = Router();

const recommendationsLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many recommendation requests. Please wait and try again." }
});

router.get("/", recommendationsLimiter, getMyTradingRecommendationsController);
export default router;
