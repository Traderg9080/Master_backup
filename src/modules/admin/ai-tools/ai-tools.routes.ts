import { Router } from "express";
import rateLimit from "express-rate-limit";
import { validate } from "../../../middleware/validate";
import {
  limitsInputSchema,
  modelInputSchema,
  providerIdParamsSchema,
  providerInputSchema,
  promptInputSchema,
  toolInputSchema,
  usagePeriodSchema,
  textGenerationSettingsSchema
} from "./ai-tools.validation";
import {
  createModelController,
  createPromptController,
  createProviderController,
  createToolController,
  getConfigController,
  getUserUsageController,
  saveLimitsController,
  testProviderController,
  updateModelController,
  updatePromptController,
  updateProviderController,
  updateToolController,
  saveTextGenerationController
} from "./ai-tools.controller";

const router = Router();

const providerTestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many provider connection tests. Try again later." }
});

router.get("/config", getConfigController);
router.get("/usage/users", validate(usagePeriodSchema, "query"), getUserUsageController);

router.post("/providers", validate(providerInputSchema), createProviderController);
router.patch("/providers/:id", validate(providerIdParamsSchema, "params"), validate(providerInputSchema), updateProviderController);
router.post("/providers/:id/test", providerTestLimiter, validate(providerIdParamsSchema, "params"), testProviderController);

router.post("/models", validate(modelInputSchema), createModelController);
router.patch("/models/:id", validate(providerIdParamsSchema, "params"), validate(modelInputSchema), updateModelController);

router.post("/prompts", validate(promptInputSchema), createPromptController);
router.patch("/prompts/:id", validate(providerIdParamsSchema, "params"), validate(promptInputSchema), updatePromptController);

router.post("/tools", validate(toolInputSchema), createToolController);
router.patch("/tools/:id", validate(providerIdParamsSchema, "params"), validate(toolInputSchema), updateToolController);

router.put("/limits", validate(limitsInputSchema), saveLimitsController);
router.put("/text-generation", validate(textGenerationSettingsSchema), saveTextGenerationController);

export default router;
