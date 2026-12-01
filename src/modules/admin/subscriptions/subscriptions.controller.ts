import type { Request, Response } from "express";
import {
  approveManualRequest,
  createManualRequest,
  getModuleCatalog,
  getRequestProof,
  getSubscriptionConfig,
  getUserEntitlements,
  savePlan,
  verifyManualRequest
} from "./subscriptions.service";
import {
  approveRequestSchema,
  manualRequestSchema,
  planInputSchema,
  verifyRequestSchema
} from "./subscriptions.validation";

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

function parseMetadata(req: Request) {
  const raw = req.body?.metadata;
  if (typeof raw !== "string") throw Object.assign(new Error("Multipart metadata field is required."), { status: 400 });
  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { throw Object.assign(new Error("Multipart metadata must contain valid JSON."), { status: 400 }); }
  const parsed = manualRequestSchema.safeParse(value);
  if (!parsed.success) {
    throw Object.assign(new Error(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")), { status: 400 });
  }
  return parsed.data;
}

export async function getConfigController(_req: Request, res: Response): Promise<void> {
  res.json(await getSubscriptionConfig());
}

export async function getModulesController(_req: Request, res: Response): Promise<void> {
  res.json({ modules: await getModuleCatalog() });
}

export async function createPlanController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const parsed = planInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid plan data", errors: parsed.error.issues });
    return;
  }
  res.status(201).json(await savePlan(parsed.data, actor));
}

export async function updatePlanController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const parsed = planInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid plan data", errors: parsed.error.issues });
    return;
  }
  res.json(await savePlan(parsed.data, actor, param(req.params.id)));
}

export async function createManualRequestController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const input = parseMetadata(req);
  const proof = req.file;
  if (proof && (!new Set(["image/png", "image/jpeg", "application/pdf"]).has(proof.mimetype) || proof.size > 5 * 1024 * 1024)) {
    res.status(400).json({ success: false, message: "Proof must be PNG, JPEG or PDF and no larger than 5 MB." });
    return;
  }
  res.status(201).json(await createManualRequest(input, proof, actor));
}

export async function verifyRequestController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const parsed = verifyRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join("; ") || "Invalid verification decision.";
    res.status(400).json({ success: false, message, errors: parsed.error.issues });
    return;
  }
  res.json(await verifyManualRequest(param(req.params.id), parsed.data, actor));
}

export async function approveRequestController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const parsed = approveRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid approval data", errors: parsed.error.issues });
    return;
  }
  res.json(await approveManualRequest(param(req.params.id), parsed.data, actor));
}

export async function userEntitlementsController(req: Request, res: Response): Promise<void> {
  res.json(await getUserEntitlements(param(req.params.userId)));
}

export async function getRequestProofController(req: Request, res: Response): Promise<void> {
  const proof = await getRequestProof(param(req.params.id));
  res.setHeader("Content-Type", proof.contentType);
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(proof.body);
}
