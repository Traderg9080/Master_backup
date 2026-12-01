import { Router } from "express";
import rateLimit from "express-rate-limit";
import { requireUser } from "../../../middleware/auth";
import {
  createUserPriceAlertController,
  deleteUserPriceAlertController,
  getUserPriceAlertsController
} from "./price-alerts.controller";

const router = Router();
const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false });

router.use(requireUser);
router.get("/", getUserPriceAlertsController);
router.post("/", writeLimiter, createUserPriceAlertController);
router.delete("/:alertId", writeLimiter, deleteUserPriceAlertController);

export default router;
