import { Router } from "express";
import rateLimit from "express-rate-limit";
import { getUserBrokerController, listUserBrokersController } from "./user-brokers.controller";

const router = Router();
const catalogLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many broker catalog requests. Please try again shortly." }
});

router.get("/", catalogLimiter, listUserBrokersController);
router.get("/:id", catalogLimiter, getUserBrokerController);
export default router;
