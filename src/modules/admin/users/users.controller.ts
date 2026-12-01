import type { Request, Response } from "express";
import { getUser, listUsers, setUserStatus } from "./users.service";
import type { UserListQuery, UserStatusInput } from "./users.validation";

export async function listUsersController(req: Request, res: Response): Promise<void> {
  const result = await listUsers(req.query as unknown as UserListQuery);
  res.json(result);
}

export async function getUserController(req: Request, res: Response): Promise<void> {
  res.json(await getUser(String(req.params.id)));
}

export async function setUserStatusController(req: Request, res: Response): Promise<void> {
  const adminId = req.admin?.sub;
  if (!adminId) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }
  res.json(await setUserStatus(String(req.params.id), req.body as UserStatusInput, adminId));
}
