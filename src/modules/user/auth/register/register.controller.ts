import type { Request, Response } from "express";
import { registerUser } from "./register.service";
import type { RegisterInput } from "./register.validation";

export async function registerController(req: Request, res: Response): Promise<void> {
  const user = await registerUser(req.body as RegisterInput);

  res.status(201).json({
    success: true,
    message: "User account created successfully",
    data: { user }
  });
}
