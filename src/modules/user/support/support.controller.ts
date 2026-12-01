import type { Request, Response } from "express";
import { createUserSupportTicket, getUserSupportTicket, listUserSupportTickets, replyToUserSupportTicket } from "../../support/support.service";

const idFrom = (req: Request, res: Response): string | null => {
  const id = req.user?.sub;
  if (!id) { res.status(401).json({ success: false, message: "Authentication required" }); return null; }
  return id;
};
const param = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";

export async function listMyTicketsController(req: Request, res: Response): Promise<void> {
  const id = idFrom(req, res); if (!id) return;
  res.json(await listUserSupportTickets(id));
}
export async function createMyTicketController(req: Request, res: Response): Promise<void> {
  const id = idFrom(req, res); if (!id) return;
  res.status(201).json(await createUserSupportTicket(id, (req.body ?? {}) as Record<string, unknown>));
}
export async function getMyTicketController(req: Request, res: Response): Promise<void> {
  const id = idFrom(req, res); if (!id) return;
  res.json(await getUserSupportTicket(id, param(req.params.id)));
}
export async function replyMyTicketController(req: Request, res: Response): Promise<void> {
  const id = idFrom(req, res); if (!id) return;
  res.json(await replyToUserSupportTicket(id, param(req.params.id), (req.body ?? {}) as Record<string, unknown>));
}
