import type { Request, Response } from "express";
import { prisma } from "../../../../lib/prisma";
import { authenticateAdmin } from "./login.service";
import type { LoginInput } from "./login.validation";

export async function loginController(req: Request, res: Response): Promise<void> {
  const result = await authenticateAdmin(req.body as LoginInput);
  if (!result) {
    res.status(401).json({ success: false, message: "Invalid email or password" });
    return;
  }

  res.cookie("twai_admin_token", result.accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 8 * 60 * 60 * 1000,
    path: "/"
  });

  res.json({
    success: true,
    data: {
      accessToken: result.accessToken,
      tokenType: "Bearer",
      admin: {
        id: result.admin.id,
        name: result.admin.name,
        email: result.admin.email,
        role: result.admin.role
      }
    }
  });
}

export async function meController(req: Request, res: Response): Promise<void> {
  const adminId = req.admin?.sub;
  if (!adminId) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const admin = await prisma.admin.findUnique({
    where: { id: adminId },
    select: { id: true, name: true, email: true, role: true, status: true, lastLoginAt: true }
  });

  if (!admin || admin.status !== "ACTIVE") {
    res.clearCookie("twai_admin_token", { path: "/" });
    res.status(401).json({ success: false, message: "Admin account is unavailable" });
    return;
  }

  res.json({ success: true, data: admin });
}

export function logoutController(_req: Request, res: Response): void {
  res.clearCookie("twai_admin_token", { path: "/" });
  res.json({ success: true, message: "Logged out successfully" });
}
