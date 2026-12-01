import type { Request, Response } from "express";
import { registerAdmin } from "./register.service";
import type { RegisterInput } from "./register.validation";

export async function registerController(req: Request, res: Response): Promise<void> {
  const actorId = req.admin?.sub;
  if (!actorId) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  const admin = await registerAdmin(req.body as RegisterInput, actorId);
  res.status(201).json({
    success: true,
    message: "Administrator account created",
    data: admin
  });
}
