import { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";

function apiError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

export async function listAiTokenPurchaseRequests() {
  const rows = await prisma.aiTokenPurchase.findMany({ orderBy: { createdAt: "desc" }, take: 500 });
  const userIds = [...new Set(rows.map((row) => row.userId))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true, status: true } }) : [];
  const userById = new Map(users.map((user) => [user.id, user]));
  return rows.map((row) => ({
    id: row.id, userId: row.userId, userName: userById.get(row.userId)?.name ?? "User", email: userById.get(row.userId)?.email ?? "Unknown",
    tokenAmount: row.tokenAmount, packCount: row.packCount, amount: row.amountPaise / 100,
    currency: row.currency, status: row.status, paymentMethod: row.paymentMethod,
    paymentReference: row.paymentReference, notes: row.notes, proofUrl: row.proofUrl,
    proofName: row.proofName, reviewNotes: row.reviewNotes,
    submittedAt: row.createdAt.toISOString(), reviewedAt: row.reviewedAt?.toISOString() ?? null
  }));
}

export async function decideAiTokenPurchaseRequest(
  id: string,
  decision: "APPROVE" | "REJECT",
  notes: string,
  adminId: string
) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.aiTokenPurchase.findUnique({ where: { id } });
    if (!request) throw apiError("AI token purchase request not found.", 404);
    if (request.status === "APPROVED" || request.status === "REJECTED") {
      if ((request.status === "APPROVED" && decision === "APPROVE") || (request.status === "REJECTED" && decision === "REJECT")) return { id, status: request.status, alreadyDecided: true };
      throw apiError("This AI token purchase request has already been decided.", 409);
    }
    if (request.status !== "PENDING") throw apiError("Only pending AI token requests can be reviewed.", 409);
    const now = new Date();
    const updated = await tx.aiTokenPurchase.updateMany({
      where: { id, status: "PENDING" },
      data: { status: decision === "APPROVE" ? "APPROVED" : "REJECTED", reviewNotes: notes.trim(), reviewedBy: adminId, reviewedAt: now }
    });
    if (updated.count !== 1) throw apiError("This request was updated by another Admin. Refresh and try again.", 409);

    let balance = 0;
    if (decision === "APPROVE") {
      const wallet = await tx.aiTokenWallet.upsert({
        where: { userId: request.userId },
        create: { userId: request.userId, balance: request.tokenAmount, lifetimePurchased: request.tokenAmount, lifetimeUsed: 0 },
        update: { balance: { increment: request.tokenAmount }, lifetimePurchased: { increment: request.tokenAmount } }
      });
      balance = wallet.balance;
    }
    await tx.adminAuditLog.create({
      data: {
        adminId,
        action: decision === "APPROVE" ? "APPROVE_AI_TOKEN_TOPUP" : "REJECT_AI_TOKEN_TOPUP",
        module: "CREDITS",
        recordKey: request.id,
        metadata: {
          userId: request.userId, tokens: request.tokenAmount, packCount: request.packCount,
          amount: request.amountPaise / 100, currency: request.currency,
          paymentMethod: request.paymentMethod, paymentReference: request.paymentReference, notes: notes.trim()
        } as Prisma.InputJsonValue
      }
    });
    await tx.userNotification.create({ data: {
      userId: request.userId,
      title: decision === "APPROVE" ? "AI tokens approved and added" : "AI token purchase request rejected",
      message: decision === "APPROVE"
        ? `${request.tokenAmount.toLocaleString("en-IN")} AI tokens were added to your purchased token balance. New balance: ${balance.toLocaleString("en-IN")}. ${notes.trim()}`
        : `Your request for ${request.tokenAmount.toLocaleString("en-IN")} AI tokens was rejected. ${notes.trim()}`,
      type: "CREDITS_UPDATED", href: "/dashboard/credits-usage#ai-token-topup",
      senderLabel: "Trader Bridge Admin", dedupeKey: `ai-token-review:${request.id}`
    } });
    return { id, status: decision === "APPROVE" ? "APPROVED" : "REJECTED", tokensAdded: decision === "APPROVE" ? request.tokenAmount : 0, balance };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
