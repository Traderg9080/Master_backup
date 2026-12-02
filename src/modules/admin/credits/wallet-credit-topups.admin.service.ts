import { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";

function apiError(message: string, status: number): Error & { status: number } { return Object.assign(new Error(message), { status }); }

export async function listWalletCreditTopups() {
  const rows = await prisma.walletCreditTopupRequest.findMany({ orderBy: { createdAt: "desc" }, take: 500 });
  const ids = [...new Set(rows.map((r) => r.userId))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, status: true } }) : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  return rows.map((r) => ({ id: r.id, userId: r.userId, userName: byId.get(r.userId)?.name ?? "User", email: byId.get(r.userId)?.email ?? "Unknown",
    credits: r.creditAmount, packCount: r.packCount, amount: r.amountPaise / 100, currency: r.currency, status: r.status,
    paymentMethod: r.paymentMethod, paymentReference: r.paymentReference, notes: r.notes, proofUrl: r.proofUrl, proofName: r.proofName,
    reviewNotes: r.reviewNotes, submittedAt: r.createdAt.toISOString(), reviewedAt: r.reviewedAt?.toISOString() ?? null }));
}

export async function decideWalletCreditTopup(id: string, decision: "APPROVE" | "REJECT", notes: string, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.walletCreditTopupRequest.findUnique({ where: { id } });
    if (!request) throw apiError("Wallet credit purchase request not found.", 404);
    if (request.status !== "PENDING") {
      if ((request.status === "APPROVED" && decision === "APPROVE") || (request.status === "REJECTED" && decision === "REJECT")) return { id, status: request.status, alreadyDecided: true, creditsAdded: 0, balance: null };
      throw apiError("This wallet top-up request has already been decided.", 409);
    }
    const user = await tx.user.findUnique({ where: { id: request.userId }, select: { id: true, credits: true, status: true } });
    if (!user || user.status !== "ACTIVE") throw apiError("The user account is unavailable; the request cannot be approved.", 409);
    const now = new Date();
    const changed = await tx.walletCreditTopupRequest.updateMany({ where: { id, status: "PENDING" }, data: {
      status: decision === "APPROVE" ? "APPROVED" : "REJECTED", reviewNotes: notes.trim(), reviewedBy: adminId, reviewedAt: now
    } });
    if (changed.count !== 1) throw apiError("This request was updated by another Admin. Refresh and try again.", 409);
    let balance: number | null = null;
    if (decision === "APPROVE") {
      const settings = await tx.creditSettings.findUnique({ where: { id: "default" } });
      const wallet = await tx.creditWallet.upsert({
        where: { userId: request.userId },
        create: { userId: request.userId, balance: user.credits, currencyCode: settings?.walletCurrency === "USD" ? "USD" : "INR", currencyPerCredit: settings?.currencyPerCredit && settings.currencyPerCredit > 0 ? settings.currencyPerCredit : 1, lifetimeEarned: Math.max(user.credits, 0), lifetimeSpent: 0, status: "ACTIVE" },
        update: {}
      });
      if (wallet.status !== "ACTIVE") throw apiError("The user's credit wallet is suspended.", 409);
      const maxBalance = settings?.maxWalletBalance ?? 100000;
      const updated = await tx.creditWallet.updateMany({ where: { id: wallet.id, status: "ACTIVE", balance: { lte: maxBalance - request.creditAmount } }, data: {
        balance: { increment: request.creditAmount }, lifetimeEarned: { increment: request.creditAmount }
      } });
      if (updated.count !== 1) throw apiError("Approval would exceed the configured maximum wallet balance.", 409);
      const after = await tx.creditWallet.findUniqueOrThrow({ where: { id: wallet.id } });
      await tx.user.update({ where: { id: request.userId }, data: { credits: after.balance } });
      await tx.creditTransaction.create({ data: {
        userId: request.userId, type: "ALLOCATION", amount: request.creditAmount, balanceAfter: after.balance,
        currencyCode: after.currencyCode, currencyPerCredit: after.currencyPerCredit,
        reason: `Manual wallet credit top-up approved: ${request.packCount} pack(s)`, referenceId: request.id,
        idempotencyKey: `wallet-credit-topup-approved:${request.id}`, adminId
      } });
      balance = after.balance;
    }
    await tx.adminAuditLog.create({ data: { adminId, action: decision === "APPROVE" ? "APPROVE_WALLET_CREDIT_TOPUP" : "REJECT_WALLET_CREDIT_TOPUP", module: "CREDITS", recordKey: request.id,
      metadata: { userId: request.userId, credits: request.creditAmount, packCount: request.packCount, amount: request.amountPaise / 100, currency: request.currency, paymentMethod: request.paymentMethod, paymentReference: request.paymentReference, reviewNotes: notes.trim() } as Prisma.InputJsonValue } });
    await tx.userNotification.create({ data: { userId: request.userId, title: decision === "APPROVE" ? "Wallet credits approved" : "Wallet credit request rejected",
      message: decision === "APPROVE" ? `${request.creditAmount.toLocaleString("en-IN")} wallet credits were added. New balance: ${balance}. ${notes.trim()}` : `Your wallet credit top-up request was rejected. ${notes.trim()}`,
      type: "CREDITS_UPDATED", href: "/dashboard/credits-usage#wallet-credit-topup", senderLabel: "Trader Bridge Admin", dedupeKey: `wallet-credit-topup-review:${request.id}` } });
    return { id, status: decision === "APPROVE" ? "APPROVED" : "REJECTED", creditsAdded: decision === "APPROVE" ? request.creditAmount : 0, balance };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
