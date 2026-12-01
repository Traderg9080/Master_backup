import { Router } from "express";
import { requireAdmin, requireSuperAdmin } from "../../../../middleware/auth";
import { registerRateLimiter } from "../../../../middleware/rate-limit";
import { validate } from "../../../../middleware/validate";
import { registerController } from "./register.controller";
import { registerSchema } from "./register.validation";

const router = Router();

// Public self-registration is deliberately disabled. Only a logged-in SUPER_ADMIN can add admins.
router.post(
  "/",
  requireAdmin,
  requireSuperAdmin,
  registerRateLimiter,
  validate(registerSchema),
  registerController
);

export default router;
