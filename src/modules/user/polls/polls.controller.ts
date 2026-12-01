import type { Request, Response } from "express";
import { listUserPolls, submitUserVote } from "../../admin/polling/polling.service";
import { getUserEntitlements } from "../../admin/subscriptions/subscriptions.service";
import { voteSchema } from "../../admin/polling/polling.validation";

function userId(req: Request, res: Response): string | null {
  const id = req.user?.sub;
  if (!id) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return id;
}
function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export async function listUserPollsController(req: Request, res: Response): Promise<void> {
  const id = userId(req, res);
  if (!id) return;
  const entitlements = await getUserEntitlements(id);
  if (!entitlements.active || !entitlements.modules.includes("polling")) {
    res.status(403).json({ success: false, message: "Polls & Voting is not included in your current plan." });
    return;
  }
  res.json(await listUserPolls(id));
}
export async function submitVoteController(req: Request, res: Response): Promise<void> {
  const id = userId(req, res);
  if (!id) return;
  const entitlements = await getUserEntitlements(id);
  if (!entitlements.active || !entitlements.modules.includes("polling")) {
    res.status(403).json({ success: false, message: "Polls & Voting is not included in your current plan." });
    return;
  }
  const parsed = voteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Select valid poll options.", errors: parsed.error.issues });
    return;
  }
  res.json(await submitUserVote(param(req.params.pollId), id, parsed.data.optionIds));
}
