import type { Request, Response } from "express";
import { z } from "zod";
import { sendActiveSubscriptionReminder } from "./subscription-reminders.service";

const reminderBodySchema = z.object({
  message: z.string().trim().min(5).max(2000),
});

function getAdminId(req: Request, res: Response): string | null {
  const id = req.admin?.sub;
  if (!id) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return id;
}

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export async function sendSubscriptionReminderController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;

  const parsed = reminderBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: "Reminder message must contain 5–2000 characters.",
      errors: parsed.error.issues,
    });
    return;
  }

  const result = await sendActiveSubscriptionReminder(getParam(req.params.id), parsed.data.message, adminId);
  res.status(201).json(result);
}
