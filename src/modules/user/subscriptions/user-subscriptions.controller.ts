import type { Request, Response } from "express";
import {
  createMySubscriptionRequest,
  getMySubscriptionAccess,
  getMySubscriptionCenter,
  listMySubscriptionRequests,
  purchaseMySubscriptionWithWallet,
  uploadMySubscriptionRequestProof,
} from "./user-subscriptions.service";
import { subscriptionRequestMetadataSchema, userSubscriptionRequestParamsSchema, walletPurchaseSchema } from "./user-subscriptions.validation";

function getUserId(req: Request, res: Response): string | null {
  const id = req.user?.sub;
  if (!id) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return id;
}

function parseMetadata(req: Request) {
  const raw = req.body?.metadata;
  if (typeof raw !== "string") throw Object.assign(new Error("Checkout details are missing."), { status: 400 });
  let parsedValue: unknown;
  try { parsedValue = JSON.parse(raw); }
  catch { throw Object.assign(new Error("Checkout details must be valid JSON."), { status: 400 }); }
  const parsed = subscriptionRequestMetadataSchema.safeParse(parsedValue);
  if (!parsed.success) {
    throw Object.assign(new Error(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")), { status: 400 });
  }
  return parsed.data;
}

export async function getSubscriptionCenterController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  res.json({ success: true, data: await getMySubscriptionCenter(userId) });
}

export async function getMySubscriptionAccessController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  res.json({ success: true, data: await getMySubscriptionAccess(userId) });
}

export async function listMySubscriptionRequestsController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  res.json({ success: true, data: { requests: await listMySubscriptionRequests(userId) } });
}


export async function purchaseMySubscriptionWithWalletController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  const parsed = walletPurchaseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") });
    return;
  }
  const result = await purchaseMySubscriptionWithWallet(userId, parsed.data.planId, parsed.data.idempotencyKey);
  res.status(result.alreadyPurchased ? 200 : 201).json({ success: true, data: result, message: result.alreadyPurchased ? "This wallet purchase was already completed." : "Your subscription was activated using wallet credits." });
}

export async function createMySubscriptionRequestController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  const input = parseMetadata(req);
  console.log("[subscription-request] received", {
    userId,
    planId: input.planId,
    contentType: req.headers["content-type"],
    hasProofFlag: input.hasProof ?? null,
    file: req.file ? { name: req.file.originalname, type: req.file.mimetype, size: req.file.size } : null,
  });
  if (!req.file) {
    res.status(400).json({ success: false, message: "Payment proof is required. Attach a PNG, JPG or PDF receipt before submitting your request." });
    return;
  }
  if (!new Set(["image/png", "image/jpeg", "application/pdf"]).has(req.file.mimetype) || req.file.size > 5 * 1024 * 1024) {
    res.status(400).json({ success: false, message: "Proof must be PNG, JPEG or PDF and no larger than 5 MB." });
    return;
  }
  const request = await createMySubscriptionRequest(userId, input, req.file);
  res.status(201).json({ success: true, data: { request }, message: request.message });
}


export async function uploadMySubscriptionRequestProofController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  const parsedParams = userSubscriptionRequestParamsSchema.safeParse(req.params);
  if (!parsedParams.success) {
    res.status(400).json({ success: false, message: "Invalid subscription request ID." });
    return;
  }
  const proof = req.file;
  if (!proof) {
    res.status(400).json({ success: false, message: "Choose a payment receipt before uploading." });
    return;
  }
  if (!new Set(["image/png", "image/jpeg", "application/pdf"]).has(proof.mimetype) || proof.size > 5 * 1024 * 1024) {
    res.status(400).json({ success: false, message: "Proof must be PNG, JPEG or PDF and no larger than 5 MB." });
    return;
  }
  const request = await uploadMySubscriptionRequestProof(userId, parsedParams.data.id, proof);
  res.json({ success: true, data: { request }, message: "Payment proof uploaded successfully." });
}
