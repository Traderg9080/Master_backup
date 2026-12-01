import { Router } from "express";
import rateLimit from "express-rate-limit";
import { getUserPropFirmController, listUserPropFirmsController } from "./user-prop-firms.controller";

const router = Router();
const catalogLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many prop firm catalog requests. Please try again shortly." }
});

router.get("/", catalogLimiter, listUserPropFirmsController);
router.get("/:id", catalogLimiter, getUserPropFirmController);
export default router;
