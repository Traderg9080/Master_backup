import type { Request, Response } from "express";
import { z } from "zod";
import { getPublishedPropFirm, listPublishedPropFirms } from "./user-prop-firms.service";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(24),
  search: z.string().trim().max(160).default(""),
  market: z.string().trim().max(80).default("ALL")
}).strip();

export async function listUserPropFirmsController(req: Request, res: Response): Promise<void> {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid prop firm catalog filters." });
    return;
  }
  const data = await listPublishedPropFirms(parsed.data);
  res.json({ success: true, data });
}

export async function getUserPropFirmController(req: Request, res: Response): Promise<void> {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id || id.length > 128) {
    res.status(400).json({ success: false, message: "Invalid prop firm ID." });
    return;
  }
  const data = await getPublishedPropFirm(id);
  res.json({ success: true, data });
}
