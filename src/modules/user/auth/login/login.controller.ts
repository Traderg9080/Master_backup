import type { Request, Response } from "express";
import { env } from "../../../../config/env";
import { prisma } from "../../../../lib/prisma";
import { authenticateUser } from "./login.service";
import type { LoginInput } from "./login.validation";

const USER_COOKIE = "twai_user_token";

export async function loginController(req: Request, res: Response): Promise<void> {
  const result = await authenticateUser(req.body as LoginInput);

  if (!result) {
    res.status(401).json({ success: false, message: "Invalid email or password" });
    return;
  }

  res.cookie(USER_COOKIE, result.accessToken, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" ? "none" : "lax",
    maxAge: 8 * 60 * 60 * 1000,
    path: "/"
  });

  res.json({
    success: true,
    message: "Login successful",
    data: {
      accessToken: result.accessToken,
      tokenType: "Bearer",
      expiresIn: env.JWT_EXPIRES_IN,
      user: result.user
    }
  });
}

export async function meController(req: Request, res: Response): Promise<void> {
  const userId = req.user?.sub;
  if (!userId) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      country: true,
      status: true,
      planLabel: true,
      credits: true,
      aiRequests: true,
      emailVerified: true,
      lastLoginAt: true,
      joinedAt: true
    }
  });

  if (!user || user.status !== "ACTIVE") {
    res.clearCookie(USER_COOKIE, { path: "/", httpOnly: true, secure: env.NODE_ENV === "production", sameSite: env.NODE_ENV === "production" ? "none" : "lax" });
    res.status(401).json({ success: false, message: "User account is unavailable" });
    return;
  }

  res.json({ success: true, data: { user } });
}

export function logoutController(_req: Request, res: Response): void {
  res.clearCookie(USER_COOKIE, { path: "/", httpOnly: true, secure: env.NODE_ENV === "production", sameSite: env.NODE_ENV === "production" ? "none" : "lax" });
  res.json({ success: true, message: "Logged out successfully" });
}

