import type { Request, Response } from "express";
import {
  listUserNotifications,
  markAllUserNotificationsRead,
  markUserNotificationRead,
} from "./notifications.service";

function getUserId(req: Request, res: Response): string | null {
  const userId = req.user?.sub;
  if (!userId) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return userId;
}

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export async function listNotificationsController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  res.json({ success: true, data: await listUserNotifications(userId) });
}

export async function markNotificationReadController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  res.json({ success: true, data: await markUserNotificationRead(userId, getParam(req.params.id)) });
}

export async function markAllNotificationsReadController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  res.json({ success: true, data: await markAllUserNotificationsRead(userId) });
}
