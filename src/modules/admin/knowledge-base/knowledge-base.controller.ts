import type { Request, Response } from "express";
import { z } from "zod";
import {
  deleteKnowledgeRecord,
  getKnowledgeConfig,
  reprocessKnowledgeItem,
  saveKnowledgeFaq,
  saveKnowledgeItem,
  setKnowledgePublication,
  uploadKnowledgeDocument
} from "./knowledge-base.service";
import type { KnowledgeFaqInput, KnowledgeItemInput } from "./knowledge-base.validation";

function adminId(req: Request, res: Response): string | null {
  const id = req.admin?.sub;
  if (!id) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return id;
}

function routeParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export async function getKnowledgeConfigController(_req: Request, res: Response): Promise<void> {
  res.json(await getKnowledgeConfig());
}

export async function createKnowledgeItemController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await saveKnowledgeItem(req.body as KnowledgeItemInput, undefined, actor));
}

export async function updateKnowledgeItemController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await saveKnowledgeItem(req.body as KnowledgeItemInput, routeParam(req.params.id), actor));
}

export async function uploadKnowledgeDocumentController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;

  if (!req.file) {
    res.status(400).json({ success: false, message: "A document file is required in the `file` field." });
    return;
  }

  let metadata: unknown;
  try {
    metadata = JSON.parse(String(req.body.metadata ?? ""));
  } catch {
    res.status(400).json({ success: false, message: "The `metadata` multipart field must contain valid JSON." });
    return;
  }

  const parsed = z.object({
    title: z.string().trim().min(1).max(240),
    type: z.enum(["PDF", "DOCX", "TXT", "MD"]),
    category: z.string().trim().min(1).max(120).default("Trading Basics"),
    description: z.string().max(200000).default(""),
    language: z.enum(["English", "Hindi", "Gujarati", "Arabic", "Other"]).default("English"),
    tags: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
    sourceUrl: z.null().optional()
  }).strict().safeParse(metadata);

  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: "Invalid upload metadata.",
      errors: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }))
    });
    return;
  }

  const item = await uploadKnowledgeDocument(req.file, parsed.data, actor);
  res.status(201).json(item);
}

export async function createKnowledgeFaqController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.status(201).json(await saveKnowledgeFaq(req.body as KnowledgeFaqInput, undefined, actor));
}

export async function updateKnowledgeFaqController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await saveKnowledgeFaq(req.body as KnowledgeFaqInput, routeParam(req.params.id), actor));
}

export async function setKnowledgePublicationController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const kind = routeParam(req.params.kind) as "items" | "faqs";
  await setKnowledgePublication(kind, routeParam(req.params.id), (req.body as { published: boolean }).published, actor);
  res.status(204).send();
}

export async function reprocessKnowledgeItemController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await reprocessKnowledgeItem(routeParam(req.params.id), actor));
}

export async function deleteKnowledgeRecordController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  await deleteKnowledgeRecord(routeParam(req.params.kind) as "items" | "faqs", routeParam(req.params.id), actor);
  res.status(204).send();
}
