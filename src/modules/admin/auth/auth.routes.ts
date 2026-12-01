import { Router } from "express";
import { requireAdmin } from "../../../middleware/auth";
import loginRoutes from "./login/login.routes";
import registerRoutes from "./register/register.routes";
import { passwordResetRateLimiter } from "../../../middleware/rate-limit";
import { validate } from "../../../middleware/validate";
import { z } from "zod";
import { meController, logoutController } from "./login/login.controller";
import { forgotPasswordController, resetPasswordController } from "./password-reset/password-reset.controller";

const router = Router();

router.use("/login", loginRoutes);
router.use("/register", registerRoutes);
router.get("/me", requireAdmin, meController);
router.post("/logout", logoutController);

// Password recovery uses one-time tokens delivered through the configured SMTP provider.
const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(254)
});

const resetPasswordSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/i, "Invalid reset token"),
  password: z.string().min(8).max(128).regex(/[A-Z]/, "Include an uppercase letter").regex(/[0-9]/, "Include a number")
});

router.post("/forgot-password", passwordResetRateLimiter, validate(forgotPasswordSchema), forgotPasswordController);
router.post("/reset-password", passwordResetRateLimiter, validate(resetPasswordSchema), resetPasswordController);

export default router;
