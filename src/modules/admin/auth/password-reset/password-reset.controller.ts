import type { Request, Response, NextFunction } from "express";
import {
  PasswordResetEmailError,
  requestAdminPasswordReset,
  resetAdminPassword
} from "./password-reset.service";

export async function forgotPasswordController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await requestAdminPasswordReset(String(req.body.email));
    res.status(200).json({
      success: true,
      message: "If an active administrator account exists for this address, you will receive password reset instructions shortly. Check your inbox and spam folder."
    });
  } catch (error) {
    if (error instanceof PasswordResetEmailError) {
      // Keep provider credentials and SMTP details in server logs only.
      console.error("Password reset email delivery failed:", error.message);
      res.status(503).json({
        success: false,
        message: "Password reset email is temporarily unavailable. Please check the backend Gmail SMTP configuration and try again."
      });
      return;
    }
    next(error);
  }
}

export async function resetPasswordController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const changed = await resetAdminPassword(String(req.body.token), String(req.body.password));
    if (!changed) {
      res.status(400).json({
        success: false,
        message: "This password reset link is invalid, expired, or has already been used. Request a new link."
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Your administrator password has been updated. Please sign in with your new password."
    });
  } catch (error) {
    next(error);
  }
}
