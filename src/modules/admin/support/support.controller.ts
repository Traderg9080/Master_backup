import type { Request, Response } from "express";
import { getAdminSupportTicket, listAdminSupportTickets, listSupportAssignees, replyAsAdmin, updateAdminSupportTicket } from "../../support/support.service";

const adminIdFrom = (req: Request, res: Response): string | null => {
  const id = req.admin?.sub;
  if (!id) { res.status(401).json({ success: false, message: "Admin authentication required" }); return null; }
  return id;
};
const param = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";

export async function listSupportTicketsController(req: Request, res: Response): Promise<void> {
  if (!adminIdFrom(req, res)) return;
  res.json(await listAdminSupportTickets({ status: String(req.query.status ?? ""), priority: String(req.query.priority ?? ""), search: String(req.query.search ?? "") }));
}
export async function listSupportAssigneesController(req: Request, res: Response): Promise<void> {
  if (!adminIdFrom(req, res)) return;
  res.json(await listSupportAssignees());
}
export async function getSupportTicketController(req: Request, res: Response): Promise<void> {
  if (!adminIdFrom(req, res)) return;
  res.json(await getAdminSupportTicket(param(req.params.id)));
}
export async function replySupportTicketController(req: Request, res: Response): Promise<void> {
  const adminId = adminIdFrom(req, res); if (!adminId) return;
  res.json(await replyAsAdmin(adminId, param(req.params.id), (req.body ?? {}) as Record<string, unknown>));
}
export async function updateSupportTicketController(req: Request, res: Response): Promise<void> {
  if (!adminIdFrom(req, res)) return;
  res.json(await updateAdminSupportTicket(param(req.params.id), (req.body ?? {}) as Record<string, unknown>));
}
