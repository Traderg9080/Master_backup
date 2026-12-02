import { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { uploadObject } from "../../../services/storage.service";
import { z } from "zod";
import { hasSubscriberCap } from "../../../lib/plan-limits";
import type {
  decisionSchema,
  manualRequestSchema,
  walletInputSchema
} from "./crypto-payments.validation";

type WalletInput = z.infer<typeof walletInputSchema>;
type ManualRequestInput = z.infer<typeof manualRequestSchema>;
type DecisionInput = z.infer<typeof decisionSchema>;

type CryptoRequestStatus = "PENDING" | "VERIFYING" | "VERIFIED" | "APPROVED" | "REJECTED";

type ChainVerificationResult = {
  txid: string;
  success: boolean;
  confirmed: boolean;
  recipient: string;
  asset: string;
  network: string;
  amount: number;
  confirmations: number;
  message?: string;
};

function apiError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function walletView(wallet: {
  id: string; name: string; asset: string; network: string; address: string; memo: string;
  instructions: string; enabled: boolean; minConfirmations: number; minPaymentAmount: number;
  sortOrder: number; createdAt: Date; updatedAt: Date;
}) {
  return { ...wallet, createdAt: wallet.createdAt.toISOString(), updatedAt: wallet.updatedAt.toISOString() };
}

function requestView(request: {
  id: string; userId: string; planId: string; walletId: string; txid: string; asset: string;
  network: string; reportedAmount: number; receivedAmount: number | null; confirmations: number | null;
  status: string; proofUrl: string | null; proofName: string | null; reviewNotes: string;
  submittedAt: Date; verifiedAt: Date | null; approvedAt: Date | null; expiresAt: Date | null;
  verificationMessage: string | null;
}) {
  return {
    ...request,
    status: request.status as CryptoRequestStatus,
    submittedAt: request.submittedAt.toISOString(),
    verifiedAt: request.verifiedAt?.toISOString() ?? null,
    approvedAt: request.approvedAt?.toISOString() ?? null,
    expiresAt: request.expiresAt?.toISOString() ?? null
  };
}

async function audit(
  tx: Prisma.TransactionClient,
  adminId: string,
  action: string,
  recordKey: string,
  metadata?: Prisma.InputJsonValue
): Promise<void> {
  await tx.adminAuditLog.create({
    data: {
      adminId,
      action,
      module: "CRYPTO_PAYMENTS",
      recordKey,
      ...(metadata ? { metadata } : {})
    }
  });
}

async function assertTxidAvailable(
  client: Prisma.TransactionClient,
  txid: string,
  network: string,
  exceptId?: string
): Promise<void> {
  const [cryptoDuplicate, manualDuplicate] = await Promise.all([
    client.cryptoPaymentRequest.findFirst({
      where: { txid: { equals: txid, mode: "insensitive" }, network, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true }
    }),
    client.manualSubscriptionRequest.findFirst({
      where: { txid: { equals: txid, mode: "insensitive" }, paymentMethod: "CRYPTO" },
      select: { id: true }
    })
  ]);
  if (cryptoDuplicate || manualDuplicate) {
    throw apiError("This TXID has already been submitted for a crypto payment. A transaction can only be used once.", 409);
  }
}

export async function getCryptoPaymentConfig() {
  const [wallets, requests, users, plans] = await prisma.$transaction([
    prisma.cryptoWallet.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    prisma.cryptoPaymentRequest.findMany({ orderBy: { submittedAt: "desc" }, take: 5000 }),
    prisma.user.findMany({
      select: { id: true, name: true, email: true, status: true },
      orderBy: { createdAt: "desc" },
      take: 5000
    }),
    prisma.subscriptionPlan.findMany({
      where: { enabled: true },
      select: { id: true, name: true, price: true, currency: true, durationDays: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }]
    })
  ]);

  return {
    wallets: wallets.map(walletView),
    requests: requests.map(requestView),
    users: users.map((user) => ({ ...user, avatarUrl: null })),
    plans
  };
}

export async function saveCryptoWallet(input: WalletInput, adminId: string, walletId?: string) {
  const id = walletId || input.id || undefined;
  const data = {
    name: input.name.trim(),
    asset: input.asset.trim().toUpperCase(),
    network: input.network.trim(),
    address: input.address.trim(),
    memo: input.memo?.trim() || "",
    instructions: input.instructions?.trim() || "",
    enabled: input.enabled,
    minConfirmations: input.minConfirmations,
    minPaymentAmount: input.minPaymentAmount,
    sortOrder: input.sortOrder
  };

  return prisma.$transaction(async (tx) => {
    let saved;
    if (id) {
      const existing = await tx.cryptoWallet.findUnique({ where: { id } });
      if (!existing) throw apiError("Crypto receiving wallet not found.", 404);
      saved = await tx.cryptoWallet.update({ where: { id }, data });
      await audit(tx, adminId, "UPDATE_CRYPTO_WALLET", id, {
        name: data.name, asset: data.asset, network: data.network, enabled: data.enabled
      });
    } else {
      saved = await tx.cryptoWallet.create({ data });
      await audit(tx, adminId, "CREATE_CRYPTO_WALLET", saved.id, {
        name: data.name, asset: data.asset, network: data.network, enabled: data.enabled
      });
    }
    return walletView(saved);
  });
}

export async function createCryptoPaymentRequest(
  input: ManualRequestInput,
  proof: Express.Multer.File | undefined,
  adminId: string
) {
  const [user, plan, wallet] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, status: true } }),
    prisma.subscriptionPlan.findUnique({ where: { id: input.planId }, select: { id: true, name: true, enabled: true } }),
    prisma.cryptoWallet.findUnique({ where: { id: input.walletId } })
  ]);
  if (!user) throw apiError("User not found.", 404);
  if (user.status !== "ACTIVE") throw apiError("A crypto request cannot be created for a suspended user.", 409);
  if (!plan) throw apiError("Subscription plan not found.", 404);
  if (!plan.enabled) throw apiError("This plan is disabled. Enable it before creating a request.", 409);
  if (!wallet) throw apiError("Receiving wallet not found.", 404);
  if (!wallet.enabled) throw apiError("This receiving wallet is disabled.", 409);
  if (input.reportedAmount < wallet.minPaymentAmount) {
    throw apiError(`The reported amount is below this wallet's minimum (${wallet.minPaymentAmount} ${wallet.asset}).`, 400);
  }

  const txid = input.txid.trim();
  await prisma.$transaction((tx) => assertTxidAvailable(tx, txid, wallet.network));
  let uploaded: Awaited<ReturnType<typeof uploadObject>> | null = null;
  if (proof) uploaded = await uploadObject(proof, "crypto-payment-proofs");

  const created = await prisma.$transaction(async (tx) => {
    await assertTxidAvailable(tx, txid, wallet.network);
    const createdRequest = await tx.cryptoPaymentRequest.create({
      data: {
        userId: input.userId,
        planId: input.planId,
        walletId: input.walletId,
        txid,
        asset: wallet.asset,
        network: wallet.network,
        reportedAmount: input.reportedAmount,
        status: "PENDING",
        reviewNotes: input.reviewNotes?.trim() || "",
        ...(uploaded ? { proofUrl: uploaded.url, proofName: uploaded.originalName } : {})
      }
    });
    await audit(tx, adminId, "CREATE_CRYPTO_PAYMENT_REQUEST", createdRequest.id, {
      userId: input.userId,
      planId: input.planId,
      walletId: input.walletId,
      txid,
      reportedAmount: input.reportedAmount,
      hasProof: Boolean(uploaded)
    });
    return createdRequest;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  return requestView(created);
}

function normalizeAddress(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith("0x") ? trimmed.toLowerCase() : trimmed;
}

async function callChainVerifier(request: {
  id: string; txid: string; asset: string; network: string; reportedAmount: number;
  submittedAt: Date; wallet: { address: string; memo: string; minConfirmations: number };
}): Promise<ChainVerificationResult> {
  const endpoint = process.env.CRYPTO_TX_VERIFIER_URL?.trim();
  const verifierToken = process.env.CRYPTO_TX_VERIFIER_TOKEN?.trim();
  if (!endpoint || !verifierToken) {
    throw apiError(
      "Live blockchain verification is not configured. Set both CRYPTO_TX_VERIFIER_URL and CRYPTO_TX_VERIFIER_TOKEN for a trusted chain-verifier service before verifying payments.",
      503
    );
  }

  let url: URL;
  try { url = new URL(endpoint); }
  catch { throw apiError("CRYPTO_TX_VERIFIER_URL must be a valid absolute URL.", 503); }
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(localHost && url.protocol === "http:")) {
    throw apiError("The crypto verifier endpoint must use HTTPS (HTTP is allowed only for localhost).", 503);
  }
  if (url.username || url.password || url.hash) {
    throw apiError("The crypto verifier URL must not include credentials or a fragment.", 503);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${verifierToken}`
      },
      body: JSON.stringify({
        requestId: request.id,
        txid: request.txid,
        asset: request.asset,
        network: request.network,
        expectedRecipient: request.wallet.address,
        memo: request.wallet.memo,
        reportedAmount: request.reportedAmount,
        minimumConfirmations: request.wallet.minConfirmations,
        submittedAt: request.submittedAt.toISOString()
      })
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw apiError("Blockchain verification service timed out after 15 seconds.", 504);
    }
    throw apiError("Could not reach the configured blockchain verification service.", 502);
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw apiError(`Blockchain verification service returned HTTP ${response.status}.`, 502);
  }
  let payload: unknown;
  try { payload = await response.json(); }
  catch { throw apiError("Blockchain verification service returned invalid JSON.", 502); }

  const parsed = chainVerificationSchema.safeParse(payload);
  if (!parsed.success) {
    throw apiError("Blockchain verifier response does not match the required response contract.", 502);
  }
  return parsed.data;
}

const chainVerificationSchema = z.object({
  txid: z.string().min(6).max(256),
  success: z.boolean(),
  confirmed: z.boolean(),
  recipient: z.string().min(1).max(256),
  asset: z.string().min(1).max(24),
  network: z.string().min(1).max(80),
  amount: z.number().finite().nonnegative(),
  confirmations: z.number().int().nonnegative(),
  message: z.string().max(1000).optional()
});

export async function verifyCryptoPaymentRequest(id: string, adminId: string) {
  const request = await prisma.cryptoPaymentRequest.findUnique({ where: { id }, include: { wallet: true } });
  if (!request) throw apiError("Crypto payment request not found.", 404);
  if (!["PENDING", "VERIFYING"].includes(request.status)) {
    throw apiError("Only pending or verifying crypto payment requests can be checked.", 409);
  }
  if (!request.txid.trim()) throw apiError("This payment request has no transaction hash.", 400);
  await prisma.$transaction((tx) => assertTxidAvailable(tx, request.txid, request.network, request.id));

  const result = await callChainVerifier({
    id: request.id,
    txid: request.txid,
    asset: request.asset,
    network: request.network,
    reportedAmount: request.reportedAmount,
    submittedAt: request.submittedAt,
    wallet: {
      address: request.wallet.address,
      memo: request.wallet.memo,
      minConfirmations: request.wallet.minConfirmations
    }
  });

  const failureReasons: string[] = [];
  if (result.confirmed) {
    if (result.txid.toLowerCase() !== request.txid.toLowerCase()) failureReasons.push("The verifier returned a different TXID.");
    if (!result.success) failureReasons.push("The on-chain transaction failed or was reverted.");
    if (normalizeAddress(result.recipient) !== normalizeAddress(request.wallet.address)) failureReasons.push("The transfer recipient does not match the configured receiving address.");
    if (result.asset.trim().toUpperCase() !== request.asset.trim().toUpperCase()) failureReasons.push("The transferred asset does not match the requested asset.");
    if (result.network.trim().toLowerCase() !== request.network.trim().toLowerCase()) failureReasons.push("The transaction network does not match the receiving wallet network.");
    if (result.amount + 1e-8 < request.reportedAmount) failureReasons.push("The received amount is below the reported payment amount.");
  }

  let nextStatus: CryptoRequestStatus;
  let verificationMessage: string;
  let verifiedAt: Date | null = null;
  if (failureReasons.length) {
    nextStatus = "REJECTED";
    verificationMessage = failureReasons.join(" ");
  } else if (!result.confirmed || result.confirmations < request.wallet.minConfirmations) {
    nextStatus = "VERIFYING";
    verificationMessage = result.message || `Transaction detected; waiting for ${request.wallet.minConfirmations} confirmations. Current confirmations: ${result.confirmations}.`;
  } else {
    nextStatus = "VERIFIED";
    verifiedAt = new Date();
    verificationMessage = result.message || "Transaction, recipient, asset, network, amount and confirmation threshold verified by the configured chain verifier.";
  }

  const updated = await prisma.$transaction(async (tx) => {
    const latest = await tx.cryptoPaymentRequest.findUnique({ where: { id } });
    if (!latest) throw apiError("Crypto payment request not found.", 404);
    if (!["PENDING", "VERIFYING"].includes(latest.status)) {
      throw apiError("The request status changed while verification was running. Refresh and review it again.", 409);
    }
    const saved = await tx.cryptoPaymentRequest.update({
      where: { id },
      data: {
        status: nextStatus,
        receivedAmount: result.amount,
        confirmations: result.confirmations,
        verifiedAt,
        verificationMessage
      }
    });
    await audit(tx, adminId, "VERIFY_CRYPTO_PAYMENT", id, {
      status: nextStatus,
      txid: request.txid,
      receivedAmount: result.amount,
      confirmations: result.confirmations,
      message: verificationMessage
    });
    return saved;
  });

  return requestView(updated);
}

async function allocatePlanCredits(
  tx: Prisma.TransactionClient,
  args: { userId: string; adminId: string; subscriptionId: string; requestId: string; planName: string; credits: number }
): Promise<void> {
  if (args.credits <= 0) return;
  const idempotencyKey = `crypto-payment:${args.requestId}:credits`;
  const alreadyCreated = await tx.creditTransaction.findUnique({ where: { idempotencyKey } });
  if (alreadyCreated) return;

  const user = await tx.user.findUnique({ where: { id: args.userId }, select: { credits: true } });
  if (!user) throw apiError("User not found while allocating plan credits.", 404);
  const settings = await tx.creditSettings.findUnique({ where: { id: "default" } });
  const maxWalletBalance = settings?.maxWalletBalance ?? 100000;
  const wallet = await tx.creditWallet.upsert({
    where: { userId: args.userId },
    create: {
      userId: args.userId,
      balance: user.credits,
      currencyCode: settings?.walletCurrency === "USD" ? "USD" : "INR",
      currencyPerCredit: settings?.currencyPerCredit && settings.currencyPerCredit > 0 ? settings.currencyPerCredit : 1,
      lifetimeEarned: Math.max(0, user.credits),
      lifetimeSpent: 0,
      status: "ACTIVE"
    },
    update: {}
  });
  if (wallet.status !== "ACTIVE") throw apiError("The user's credit wallet is suspended; activate it before approving this crypto payment.", 409);
  if (wallet.balance + args.credits > maxWalletBalance) {
    throw apiError(`Plan credits exceed the configured wallet maximum (${maxWalletBalance}). Increase the credit wallet limit or reduce this plan's credits.`, 409);
  }

  const updated = await tx.creditWallet.update({
    where: { id: wallet.id },
    data: { balance: { increment: args.credits }, lifetimeEarned: { increment: args.credits } }
  });
  await tx.user.update({ where: { id: args.userId }, data: { credits: updated.balance } });
  await tx.creditTransaction.create({
    data: {
      userId: args.userId,
      type: "ALLOCATION",
      amount: args.credits,
      balanceAfter: updated.balance,
      currencyCode: wallet.currencyCode,
      currencyPerCredit: wallet.currencyPerCredit,
      reason: `Crypto subscription wallet credits: ${args.planName}`,
      referenceId: args.subscriptionId,
      idempotencyKey,
      adminId: args.adminId
    }
  });
}

export async function decideCryptoPaymentRequest(id: string, input: DecisionInput, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.cryptoPaymentRequest.findUnique({ where: { id } });
    if (!request) throw apiError("Crypto payment request not found.", 404);

    if (input.action === "REJECT") {
      if (request.status === "REJECTED") return requestView(request);
      if (!["PENDING", "VERIFYING", "VERIFIED"].includes(request.status)) {
        throw apiError("This crypto payment request cannot be rejected in its current state.", 409);
      }
      const updated = await tx.cryptoPaymentRequest.update({
        where: { id },
        data: { status: "REJECTED", reviewNotes: input.notes }
      });
      await audit(tx, adminId, "REJECT_CRYPTO_PAYMENT", id, {
        notes: input.notes,
        idempotencyKey: input.idempotencyKey,
        userId: request.userId,
        txid: request.txid
      });
      return requestView(updated);
    }

    if (request.status === "APPROVED") return requestView(request);
    if (request.status !== "VERIFIED") {
      throw apiError("Only a blockchain-verified payment can be approved. Verify the TXID first.", 409);
    }

    const idempotencyRecord = await tx.adminRecord.findUnique({
      where: { module_recordKey: { module: "CRYPTO_PAYMENT_IDEMPOTENCY", recordKey: input.idempotencyKey } }
    });
    if (idempotencyRecord) {
      const stored = idempotencyRecord.data as { requestId?: string };
      if (stored.requestId !== id) throw apiError("This idempotency key has already been used for a different crypto payment.", 409);
      const alreadyApproved = await tx.cryptoPaymentRequest.findUnique({ where: { id } });
      if (alreadyApproved) return requestView(alreadyApproved);
    }

    const [plan, user] = await Promise.all([
      tx.subscriptionPlan.findUnique({ where: { id: request.planId } }),
      tx.user.findUnique({ where: { id: request.userId }, select: { id: true, status: true } })
    ]);
    if (!plan) throw apiError("The selected subscription plan no longer exists.", 404);
    if (!user) throw apiError("User not found.", 404);
    if (user.status !== "ACTIVE") throw apiError("A suspended user cannot have a subscription activated.", 409);
    if (request.receivedAmount === null || request.confirmations === null) {
      throw apiError("The request does not contain a complete successful chain verification result.", 409);
    }

    const now = new Date();
    if (hasSubscriberCap(plan.maxSubscribers)) {
      const activeSubscribers = await tx.userSubscription.count({
        where: { planId: plan.id, status: "ACTIVE", expiresAt: { gt: now } }
      });
      if (activeSubscribers >= plan.maxSubscribers) throw apiError("This plan has reached its maximum subscriber limit.", 409);
    }

    const durationDays = plan.durationDays > 0 ? plan.durationDays : 30;
    const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
    const subscription = await tx.userSubscription.create({
      data: {
        userId: request.userId,
        planId: request.planId,
        planName: plan.name,
        startAt: now,
        expiresAt,
        status: "ACTIVE",
        source: "MANUAL"
      }
    });

    await allocatePlanCredits(tx, {
      userId: request.userId,
      adminId,
      subscriptionId: subscription.id,
      requestId: request.id,
      planName: plan.name,
      credits: plan.credits
    });

    const updated = await tx.cryptoPaymentRequest.update({
      where: { id },
      data: { status: "APPROVED", approvedAt: now, expiresAt, reviewNotes: input.notes }
    });
    await tx.user.update({
      where: { id: request.userId },
      data: { planLabel: plan.name, subscriptionEndsAt: expiresAt }
    });
    await tx.adminRecord.create({
      data: {
        module: "CRYPTO_PAYMENT_IDEMPOTENCY",
        recordKey: input.idempotencyKey,
        data: { requestId: id, subscriptionId: subscription.id, adminId, createdAt: now.toISOString() }
      }
    });
    await audit(tx, adminId, "APPROVE_CRYPTO_PAYMENT", id, {
      subscriptionId: subscription.id,
      idempotencyKey: input.idempotencyKey,
      userId: request.userId,
      planId: request.planId,
      txid: request.txid,
      receivedAmount: request.receivedAmount,
      expiresAt: expiresAt.toISOString(),
      credited: plan.credits
    });
    return requestView(updated);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
