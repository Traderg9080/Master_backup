import { Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { requireUser } from "../../../middleware/auth";
import {
  createMySubscriptionRequestController,
  getMySubscriptionAccessController,
  getSubscriptionCenterController,
  listMySubscriptionRequestsController,
  purchaseMySubscriptionWithWalletController,
  uploadMySubscriptionRequestProofController,
} from "./user-subscriptions.controller";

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
  },
});

const requestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 8,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many subscription requests. Please try again later." },
});

const walletPurchaseLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 8,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many wallet subscription purchases. Please try again later." },
});

const proofUploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many receipt uploads. Please try again later." },
});

router.use(requireUser);
router.get("/access", getMySubscriptionAccessController);
router.get("/catalog", getSubscriptionCenterController);
router.get("/requests", listMySubscriptionRequestsController);
router.post("/wallet-purchase", walletPurchaseLimiter, purchaseMySubscriptionWithWalletController);
router.post("/requests", requestLimiter, upload.single("proof"), createMySubscriptionRequestController);
router.patch("/requests/:id/proof", proofUploadLimiter, upload.single("proof"), uploadMySubscriptionRequestProofController);

export default router;
