import { Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import {
  createManualRequestController,
  getConfigController,
  saveWalletController,
  updateWalletController,
  verifyRequestController,
  decideRequestController
} from "./crypto-payments.controller";
import { idParamsSchema } from "./crypto-payments.validation";
import { validate } from "../../../middleware/validate";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set(["image/png", "image/jpeg", "application/pdf"]);
    if (!allowed.has(file.mimetype)) {
      callback(Object.assign(new Error("Only PNG, JPEG and PDF payment proofs are allowed."), { status: 400 }));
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
  message: { success: false, message: "Too many crypto payment changes. Please slow down." }
});

const verificationLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many blockchain verification attempts." }
});

const decisionLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many payment approval operations." }
});

router.get("/config", getConfigController);
router.post("/wallets", writeLimiter, saveWalletController);
router.patch("/wallets/:id", writeLimiter, validate(idParamsSchema, "params"), updateWalletController);
router.post("/requests", writeLimiter, upload.single("proof"), createManualRequestController);
router.post("/requests/:id/verify", verificationLimiter, validate(idParamsSchema, "params"), verifyRequestController);
router.post("/requests/:id/decision", decisionLimiter, validate(idParamsSchema, "params"), decideRequestController);

export default router;
