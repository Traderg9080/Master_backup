import type { Request, Response } from "express";
import { getMyCreditsOverview } from "./credits.service";
import { submitManualAiTokenPurchase, convertWalletCreditsToAiTokens, type ManualAiTokenPurchaseInput } from "./ai-token-purchases.service";
import { submitManualWalletCreditTopup } from "./wallet-credit-topups.service";

export async function getMyCreditsOverviewController(req: Request, res: Response): Promise<void> {
  const userId = req.user?.sub;
  if (!userId) { res.status(401).json({ success: false, message: "Authentication required." }); return; }
  const data = await getMyCreditsOverview(userId);
  res.json({ success: true, data });
}

export async function submitManualAiTokenPurchaseController(req: Request, res: Response): Promise<void> {
  const userId = req.user?.sub;
  if (!userId) { res.status(401).json({ success: false, message: "Authentication required." }); return; }
  const packCount = Number(req.body?.packCount);
  const paymentMethod = String(req.body?.paymentMethod ?? "");
  const paymentReference = String(req.body?.paymentReference ?? "").trim();
  const notes = String(req.body?.notes ?? "");
  const idempotencyKey = String(req.body?.idempotencyKey ?? "").trim();
  if (!Number.isSafeInteger(packCount) || packCount < 1 || packCount > 100 || !["CRYPTO", "UPI", "BANK", "OTHER"].includes(paymentMethod) || paymentReference.length < 3 || paymentReference.length > 300 || notes.length > 3000 || idempotencyKey.length < 8 || idempotencyKey.length > 150) {
    res.status(400).json({ success: false, message: "Enter a valid pack quantity, manual payment method and transaction reference." }); return;
  }
  const proof = req.file;
  if (!proof) { res.status(400).json({ success: false, message: "Payment proof is required. Attach a PNG, JPEG or PDF receipt." }); return; }
  if (!["image/png", "image/jpeg", "application/pdf"].includes(proof.mimetype) || proof.size > 5 * 1024 * 1024) {
    res.status(400).json({ success: false, message: "Proof must be PNG, JPEG or PDF and no larger than 5 MB." }); return;
  }
  const request = await submitManualAiTokenPurchase(userId, { packCount, paymentMethod: paymentMethod as ManualAiTokenPurchaseInput["paymentMethod"], paymentReference, notes, idempotencyKey }, proof);
  res.status(201).json({ success: true, data: { request }, message: "Your AI token purchase request was submitted and is awaiting manual Admin approval." });
}


export async function submitManualWalletCreditTopupController(req: Request, res: Response): Promise<void> {
  const userId = req.user?.sub;
  if (!userId) { res.status(401).json({ success: false, message: "Authentication required." }); return; }
  const packCount = Number(req.body?.packCount);
  const paymentMethod = String(req.body?.paymentMethod ?? "");
  const paymentReference = String(req.body?.paymentReference ?? "").trim();
  const notes = String(req.body?.notes ?? "");
  const idempotencyKey = String(req.body?.idempotencyKey ?? "").trim();
  if (!Number.isSafeInteger(packCount) || packCount < 1 || packCount > 100 || !["CRYPTO", "UPI", "BANK", "OTHER"].includes(paymentMethod) || paymentReference.length < 3 || paymentReference.length > 300 || notes.length > 3000 || idempotencyKey.length < 8 || idempotencyKey.length > 150) {
    res.status(400).json({ success: false, message: "Enter a valid pack quantity, manual payment method and transaction reference." }); return;
  }
  const proof = req.file;
  if (!proof) { res.status(400).json({ success: false, message: "Payment proof is required. Attach a PNG, JPEG or PDF receipt." }); return; }
  if (!["image/png", "image/jpeg", "application/pdf"].includes(proof.mimetype) || proof.size > 5 * 1024 * 1024) {
    res.status(400).json({ success: false, message: "Proof must be PNG, JPEG or PDF and no larger than 5 MB." }); return;
  }
  const request = await submitManualWalletCreditTopup(userId, { packCount, paymentMethod: paymentMethod as "CRYPTO" | "UPI" | "BANK" | "OTHER", paymentReference, notes, idempotencyKey }, proof);
  res.status(201).json({ success: true, data: { request }, message: "Your wallet credit purchase request is awaiting manual Admin approval." });
}


export async function convertWalletCreditsToAiTokensController(req: Request, res: Response): Promise<void> {
  const userId = req.user?.sub;
  if (!userId) { res.status(401).json({ success: false, message: "Authentication required." }); return; }
  const credits = Number(req.body?.credits);
  const idempotencyKey = String(req.body?.idempotencyKey ?? "").trim();
  if (!Number.isSafeInteger(credits) || credits < 1 || credits > 2_000_000_000 || idempotencyKey.length < 8 || idempotencyKey.length > 150) {
    res.status(400).json({ success: false, message: "Enter a valid whole number of credits and conversion request key." }); return;
  }
  const result = await convertWalletCreditsToAiTokens(userId, { credits, idempotencyKey });
  res.json({ success: true, data: result, message: result.alreadyProcessed ? "This conversion was already completed." : "Wallet credits converted to your personal AI token reserve." });
}
