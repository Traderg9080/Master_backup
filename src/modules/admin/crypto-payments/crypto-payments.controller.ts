import type { Request, Response } from "express";
import {
  createCryptoPaymentRequest,
  decideCryptoPaymentRequest,
  getCryptoPaymentConfig,
  saveCryptoWallet,
  verifyCryptoPaymentRequest
} from "./crypto-payments.service";
import { decisionSchema, manualRequestSchema, walletInputSchema } from "./crypto-payments.validation";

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
  res.json(await getCryptoPaymentConfig());
}

export async function saveWalletController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const parsed = walletInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid crypto wallet data", errors: parsed.error.issues });
    return;
  }
  res.status(201).json(await saveCryptoWallet(parsed.data, actor));
}

export async function updateWalletController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const parsed = walletInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid crypto wallet data", errors: parsed.error.issues });
    return;
  }
  res.json(await saveCryptoWallet(parsed.data, actor, param(req.params.id)));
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
  res.status(201).json(await createCryptoPaymentRequest(input, proof, actor));
}

export async function verifyRequestController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  res.json(await verifyCryptoPaymentRequest(param(req.params.id), actor));
}

export async function decideRequestController(req: Request, res: Response): Promise<void> {
  const actor = adminId(req, res);
  if (!actor) return;
  const parsed = decisionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid payment decision", errors: parsed.error.issues });
    return;
  }
  const headerKey = req.header("Idempotency-Key");
  if (headerKey && headerKey !== parsed.data.idempotencyKey) {
    res.status(400).json({ success: false, message: "Idempotency-Key header must match the request body." });
    return;
  }
  res.json(await decideCryptoPaymentRequest(param(req.params.id), parsed.data, actor));
}
