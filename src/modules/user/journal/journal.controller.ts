import type { Request, Response } from "express";
import { createJournalEntrySchema } from "./journal.validation";
import { createJournalEntry, deleteJournalEntry, listJournalEntries } from "./journal.service";

function currentUserId(req: Request, res: Response): string | null {
  const userId = req.user?.sub;
  if (!userId) {
    res.status(401).json({ success: false, message: "Authentication required." });
    return null;
  }
  return userId;
}

export async function listJournalEntriesController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res);
  if (!userId) return;
  res.json({ success: true, data: await listJournalEntries(userId) });
}

export async function createJournalEntryController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res);
  if (!userId) return;
  const parsed = createJournalEntrySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid journal entry." });
    return;
  }
  res.status(201).json({ success: true, data: await createJournalEntry(userId, parsed.data.text) });
}

export async function deleteJournalEntryController(req: Request, res: Response): Promise<void> {
  const userId = currentUserId(req, res);
  if (!userId) return;
  const entryId = Array.isArray(req.params.entryId) ? req.params.entryId[0] : req.params.entryId;
  if (!entryId || entryId.length > 191) {
    res.status(400).json({ success: false, message: "Invalid journal entry ID." });
    return;
  }
  await deleteJournalEntry(userId, entryId);
  res.json({ success: true, message: "Journal entry deleted." });
}
