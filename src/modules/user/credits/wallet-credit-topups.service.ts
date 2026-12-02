import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { uploadObject } from "../../../services/storage.service";

function apiError(message: string, status: number): Error & { status: number; code?: string } {
  return Object.assign(new Error(message), { status });
}

type Input = { packCount: number; paymentMethod: "CRYPTO" | "UPI" | "BANK" | "OTHER"; paymentReference: string; notes: string; idempotencyKey: string };
function view(row: any) {
  return { id: row.id, credits: row.creditAmount, packCount: row.packCount, amount: row.amountPaise / 100, currency: row.currency,
    status: row.status, paymentMethod: row.paymentMethod, paymentReference: row.paymentReference, notes: row.notes,
    proofUrl: row.proofUrl, proofName: row.proofName, reviewNotes: row.reviewNotes,
    submittedAt: row.createdAt.toISOString(), reviewedAt: row.reviewedAt?.toISOString() ?? null };
}

export async function submitManualWalletCreditTopup(userId: string, input: Input, proof: Express.Multer.File) {
  const [user, settings] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true } }),
    prisma.creditSettings.findUnique({ where: { id: "default" } })
  ]);
  if (!user || user.status !== "ACTIVE") throw apiError("Your account is unavailable for wallet top-ups.", 403);
  if (settings?.walletCreditTopupEnabled !== true) throw apiError("Wallet credit purchases are currently disabled by the administrator.", 403);
  const instructions = settings.walletCreditTopupInstructions?.trim() ?? "";
  if (!instructions) throw apiError("The administrator has not configured manual payment instructions yet.", 409);
  const credits = (settings.walletCreditsPerTopupPack ?? 100) * input.packCount;
  const amountPaise = (settings.walletCreditTopupPriceInr ?? 99) * input.packCount * 100;
  if (!Number.isSafeInteger(credits) || credits < 1 || credits > 2_000_000_000 || !Number.isSafeInteger(amountPaise) || amountPaise < 100 || amountPaise > 2_000_000_000) {
    throw apiError("The Admin wallet top-up configuration is outside the supported range.", 409);
  }
  const previous = await prisma.walletCreditTopupRequest.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (previous) {
    if (previous.userId !== userId || previous.packCount !== input.packCount) throw apiError("This request key was already used for another wallet top-up.", 409);
    return view(previous);
  }
  const pending = await prisma.walletCreditTopupRequest.findFirst({ where: { userId, status: "PENDING" }, select: { id: true } });
  if (pending) throw apiError("You already have a wallet credit top-up waiting for Admin review.", 409);
  const uploaded = await uploadObject(proof, "wallet-credit-payment-proofs");
  const id = randomUUID();
  try {
    const request = await prisma.walletCreditTopupRequest.create({ data: {
      id, userId, idempotencyKey: input.idempotencyKey, creditAmount: credits, packCount: input.packCount,
      amountPaise, currency: "INR", status: "PENDING", paymentMethod: input.paymentMethod,
      paymentReference: input.paymentReference.trim(), notes: input.notes.trim(), proofUrl: uploaded.url, proofName: uploaded.originalName
    } });
    await prisma.userNotification.create({ data: {
      userId, title: "Wallet credit purchase submitted",
      message: `Your request for ${credits.toLocaleString("en-IN")} wallet credits (₹${(amountPaise / 100).toLocaleString("en-IN")}) is awaiting Admin payment verification. Credits will be added only after approval.`,
      type: "CREDITS_UPDATED", href: "/dashboard/credits-usage#wallet-credit-topup", senderLabel: "Trader Bridge Billing", dedupeKey: `wallet-credit-topup:${request.id}`
    } }).catch(() => undefined);
    return view(request);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw apiError("A wallet top-up request is already pending or this request key was used.", 409);
    throw error;
  }
}

export async function listMyWalletCreditTopups(userId: string) {
  const rows = await prisma.walletCreditTopupRequest.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30 });
  return rows.map(view);
}
