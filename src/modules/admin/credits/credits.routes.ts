import { Router } from "express";
import rateLimit from "express-rate-limit";
import { validate } from "../../../middleware/validate";
import {
  adjustCreditsSchema,
  creditSettingsSchema,
  rewardRuleIdParamsSchema,
  rewardRuleInputSchema,
  userIdParamsSchema,
  walletStatusSchema
} from "./credits.validation";
import {
  adjustCreditsController,
  createRewardRuleController,
  getCreditsConfigController,
  grantDailyRewardController,
  saveCreditSettingsController,
  updateRewardRuleController,
  updateWalletStatusController,
  deleteRewardRuleController,
  initializeCreditWalletController,
  listAiTokenPurchaseRequestsController,
  decideAiTokenPurchaseRequestController,
  listWalletCreditTopupsController,
  decideWalletCreditTopupController
} from "./credits.controller";

const router = Router();

const adjustmentLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many credit adjustments. Please slow down." }
});

const dailyRewardLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many daily reward operations." }
});

router.get("/config", getCreditsConfigController);
router.get("/ai-token-purchases", listAiTokenPurchaseRequestsController);
router.post("/ai-token-purchases/:id/decision", adjustmentLimiter, decideAiTokenPurchaseRequestController);
router.get("/wallet-topups", listWalletCreditTopupsController);
router.post("/wallet-topups/:id/decision", adjustmentLimiter, decideWalletCreditTopupController);
router.post("/adjustments", adjustmentLimiter, validate(adjustCreditsSchema), adjustCreditsController);
router.put("/settings", validate(creditSettingsSchema), saveCreditSettingsController);
router.post("/reward-rules", validate(rewardRuleInputSchema), createRewardRuleController);
router.patch("/reward-rules/:id", validate(rewardRuleIdParamsSchema, "params"), validate(rewardRuleInputSchema), updateRewardRuleController);
router.delete("/reward-rules/:id", validate(rewardRuleIdParamsSchema, "params"), deleteRewardRuleController);
router.post("/wallets/:userId/initialize", validate(userIdParamsSchema, "params"), initializeCreditWalletController);
router.patch("/wallets/:userId/status", validate(userIdParamsSchema, "params"), validate(walletStatusSchema), updateWalletStatusController);

// Admin-only operational grant; regular end-user daily claim flow is a separate user API.
router.post("/daily-rewards/:userId/grant", dailyRewardLimiter, validate(userIdParamsSchema, "params"), grantDailyRewardController);

export default router;
