import type { Request, Response } from "express";
import {
  archiveAdminPoll,
  permanentlyDeleteAdminPoll,
  createAdminPoll,
  getAdminPoll,
  getAdminPollVoters,
  listAdminPolls,
  updateAdminPoll
} from "./polling.service";
import { createPollSchema, updatePollSchema } from "./polling.validation";

function adminId(req: Request, res: Response): string | null {
  const id = req.admin?.sub;
  if (!id) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return id;
}
function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export async function listPollsController(_req: Request, res: Response): Promise<void> {
  res.json(await listAdminPolls());
}
export async function getPollController(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: { poll: await getAdminPoll(param(req.params.id)) } });
}
export async function getPollResultsController(req: Request, res: Response): Promise<void> {
  const poll = await getAdminPoll(param(req.params.id));
  res.json({ success: true, data: { results: poll } });
}
export async function createPollController(req: Request, res: Response): Promise<void> {
  const id = adminId(req, res);
  if (!id) return;
  const parsed = createPollSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid poll data.", errors: parsed.error.issues });
    return;
  }
  res.status(201).json(await createAdminPoll(parsed.data, id));
}
export async function updatePollController(req: Request, res: Response): Promise<void> {
  const id = adminId(req, res);
  if (!id) return;
  const parsed = updatePollSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid poll data.", errors: parsed.error.issues });
    return;
  }
  res.json(await updateAdminPoll(param(req.params.id), parsed.data, id));
}
export async function archivePollController(req: Request, res: Response): Promise<void> {
  const id = adminId(req, res);
  if (!id) return;
  res.json(await archiveAdminPoll(param(req.params.id), id));
}
export async function pollVotersController(req: Request, res: Response): Promise<void> {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  res.json(await getAdminPollVoters(param(req.params.id), page, limit));
}

export async function permanentDeletePollController(req: Request, res: Response): Promise<void> {
  const id = adminId(req, res);
  if (!id) return;
  res.json(await permanentlyDeleteAdminPoll(param(req.params.id), id));
}
