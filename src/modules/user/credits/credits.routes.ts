import { Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { requireUser } from "../../../middleware/auth";
import { getMyCreditsOverviewController, submitManualAiTokenPurchaseController, submitManualWalletCreditTopupController, convertWalletCreditsToAiTokensController } from "./credits.controller";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 }, fileFilter: (_req, file, callback) => {
  if (!["image/png", "image/jpeg", "application/pdf"].includes(file.mimetype)) { callback(Object.assign(new Error("Only PNG, JPEG and PDF payment proofs are allowed."), { status: 400 })); return; }
  callback(null, true);
} });
const purchaseLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 8, standardHeaders: "draft-8", legacyHeaders: false, message: { success: false, message: "Too many wallet-credit purchase requests. Please try again later." } });
router.use(requireUser);
router.get("/", getMyCreditsOverviewController);
router.post("/ai-token-purchases/manual", purchaseLimiter, upload.single("proof"), submitManualAiTokenPurchaseController);
router.post("/wallet-topups/manual", purchaseLimiter, upload.single("proof"), submitManualWalletCreditTopupController);
router.post("/wallet-topups/convert", purchaseLimiter, convertWalletCreditsToAiTokensController);
export default router;
