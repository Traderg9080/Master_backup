import { Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import {
  approveRequestController,
  createManualRequestController,
  createPlanController,
  getConfigController,
  getModulesController,
  getRequestProofController,
  updatePlanController,
  userEntitlementsController,
  verifyRequestController
} from "./subscriptions.controller";
import { planIdParamsSchema, userIdParamsSchema } from "./subscriptions.validation";
import { validate } from "../../../middleware/validate";
import { sendSubscriptionReminderController } from "./subscription-reminders.controller";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set(["image/png", "image/jpeg", "application/pdf"]);
    if (!allowed.has(file.mimetype)) {
      callback(Object.assign(new Error("Only PNG, JPEG and PDF proof files are allowed."), { status: 400 }));
      return;
    }
    callback(null, true);
  }
});

const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many subscription changes. Please slow down." }
});

const approvalLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many subscription approval operations." }
});

router.get("/config", getConfigController);
router.get("/modules", getModulesController);
router.get("/users/:userId/entitlements", validate(userIdParamsSchema, "params"), userEntitlementsController);
router.post("/plans", writeLimiter, createPlanController);
router.patch("/plans/:id", writeLimiter, validate(planIdParamsSchema, "params"), updatePlanController);
router.post("/manual-requests", writeLimiter, upload.single("proof"), createManualRequestController);
router.get("/manual-requests/:id/proof", validate(planIdParamsSchema, "params"), getRequestProofController);
router.post("/manual-requests/:id/verify", approvalLimiter, validate(planIdParamsSchema, "params"), verifyRequestController);
router.post("/manual-requests/:id/approve", approvalLimiter, validate(planIdParamsSchema, "params"), approveRequestController);
router.post("/active/:id/remind", approvalLimiter, validate(planIdParamsSchema, "params"), sendSubscriptionReminderController);

export default router;
