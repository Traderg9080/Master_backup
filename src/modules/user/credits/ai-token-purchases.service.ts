import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { uploadObject } from "../../../services/storage.service";

function apiError(message: string, status: number, code?: string): Error & { status: number; code?: string } {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

export type ManualAiTokenPurchaseInput = {
  packCount: number;
  paymentMethod: "CRYPTO" | "UPI" | "BANK" | "OTHER";
  paymentReference: string;
  notes: string;
  idempotencyKey: string;
};

function requestSummary(request: {
  id: string; tokenAmount: number; packCount: number; amountPaise: number; currency: string;
  status: string; paymentMethod: string; paymentReference: string; notes: string;
  proofUrl: string | null; proofName: string | null; reviewNotes: string | null;
  reviewedAt: Date | null; createdAt: Date;
}) {
  return {
    id: request.id,
    tokens: request.tokenAmount,
    packCount: request.packCount,
    amount: request.amountPaise / 100,
    currency: request.currency,
    status: request.status,
    paymentMethod: request.paymentMethod,
    paymentReference: request.paymentReference,
    notes: request.notes,
    proofUrl: request.proofUrl,
    proofName: request.proofName,
    reviewNotes: request.reviewNotes,
    submittedAt: request.createdAt.toISOString(),
    reviewedAt: request.reviewedAt?.toISOString() ?? null
  };
}

export async function getAiTokenTopupConfig(): Promise<{
  enabled: boolean;
  configured: boolean;
  tokensPerPack: number;
  priceInr: number;
  currency: "INR";
  instructions: string;
}> {
  const settings = await prisma.creditSettings.findUnique({ where: { id: "default" } });
  const tokensPerPack = settings?.aiTokensPerTopupPack ?? 10000;
  const priceInr = settings?.aiTokenTopupPriceInr ?? 99;
  const instructions = settings?.aiTokenTopupInstructions?.trim() ?? "";
  const configured = Number.isSafeInteger(tokensPerPack) && tokensPerPack > 0
    && Number.isSafeInteger(priceInr) && priceInr > 0
    && instructions.length > 0;
  return {
    enabled: false,
    configured,
    tokensPerPack: Number.isSafeInteger(tokensPerPack) && tokensPerPack > 0 ? tokensPerPack : 10000,
    priceInr: Number.isSafeInteger(priceInr) && priceInr > 0 ? priceInr : 99,
    currency: "INR",
    instructions
  };
}

export async function submitManualAiTokenPurchase(
  userId: string,
  input: ManualAiTokenPurchaseInput,
  proof: Express.Multer.File
) {
  // V34 retires separate AI-token pack sales. Users buy wallet credits manually;
  // approved wallet credits convert to AI overage tokens using Admin settings.
  const separateTokenPackSalesEnabled = false;
  if (!separateTokenPackSalesEnabled) {
    throw apiError("AI tokens are no longer purchased as separate packs. Submit a manual wallet-credit purchase instead.", 410, "AI_TOKEN_PACKS_RETIRED");
  }
  const [user, settings] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true } }),
    prisma.creditSettings.findUnique({ where: { id: "default" } })
  ]);
  if (!user || user.status !== "ACTIVE") throw apiError("Your account is unavailable for token purchases.", 403);
  if (settings?.aiTokenTopupEnabled !== true) throw apiError("AI token purchases are currently disabled by the administrator.", 403, "AI_TOKEN_TOPUP_DISABLED");
  if (!settings.aiTokenTopupInstructions?.trim()) throw apiError("The administrator has not configured manual payment instructions yet.", 409, "AI_TOKEN_TOPUP_NOT_CONFIGURED");
  const tokensPerPack = settings.aiTokensPerTopupPack ?? 10000;
  const priceInr = settings.aiTokenTopupPriceInr ?? 99;
  const tokens = tokensPerPack * input.packCount;
  const amountPaise = priceInr * input.packCount * 100;
  if (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > 2_000_000_000 || !Number.isSafeInteger(amountPaise) || amountPaise < 100 || amountPaise > 2_000_000_000) {
    throw apiError("The Admin token pack configuration is outside the supported range.", 409, "AI_TOKEN_TOPUP_CONFIG_INVALID");
  }
  const previous = await prisma.aiTokenPurchase.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (previous) {
    if (previous.userId !== userId || previous.packCount !== input.packCount) throw apiError("This request reference was already used for another purchase.", 409);
    return requestSummary(previous);
  }
  const pending = await prisma.aiTokenPurchase.findFirst({ where: { userId, status: "PENDING" }, select: { id: true } });
  if (pending) throw apiError("You already have an AI token purchase awaiting Admin review. Please wait for the decision before submitting another request.", 409, "AI_TOKEN_REQUEST_PENDING");

  const uploaded = await uploadObject(proof, "ai-token-payment-proofs");
  const id = randomUUID();
  let request: Awaited<ReturnType<typeof prisma.aiTokenPurchase.create>>;
  try {
    request = await prisma.aiTokenPurchase.create({
      data: {
        id,
        userId,
        orderId: `MANUAL-${id}`,
        idempotencyKey: input.idempotencyKey,
        tokenAmount: tokens,
        packCount: input.packCount,
        amountPaise,
        currency: "INR",
        status: "PENDING",
        paymentMethod: input.paymentMethod,
        paymentReference: input.paymentReference.trim(),
        notes: input.notes.trim(),
        proofUrl: uploaded.url,
        proofName: uploaded.originalName
      }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw apiError("You already have an AI token purchase awaiting Admin review. Please wait for the decision before submitting another request.", 409, "AI_TOKEN_REQUEST_PENDING");
    }
    throw error;
  }
  await prisma.userNotification.create({ data: {
    userId,
    title: "AI token purchase request submitted",
    message: `Your request for ${tokens.toLocaleString("en-IN")} AI tokens (₹${(amountPaise / 100).toLocaleString("en-IN")}) is awaiting manual Admin approval. Tokens will be added after approval.`,
    type: "CREDITS_UPDATED",
    href: "/dashboard/credits-usage#ai-token-topup",
    senderLabel: "Trader Bridge Billing",
    dedupeKey: `ai-token-request:${request.id}`
  } }).catch(() => undefined);
  return requestSummary(request);
}

export async function listMyManualAiTokenPurchases(userId: string) {
  const requests = await prisma.aiTokenPurchase.findMany({
    where: { userId }, orderBy: { createdAt: "desc" }, take: 30
  });
  return requests.map(requestSummary);
}

export async function getWalletCreditAutoTokenConversion(userId: string): Promise<{ enabled: boolean; walletCreditTopupEnabled: boolean; tokensPerCredit: number; walletCredits: number }> {
  const [settings, wallet, user] = await Promise.all([
    prisma.creditSettings.findUnique({ where: { id: "default" }, select: { walletCreditAutoTokenConversionEnabled: true, walletCreditTopupEnabled: true, aiTokensPerCredit: true } }),
    prisma.creditWallet.findUnique({ where: { userId }, select: { balance: true, status: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { credits: true } })
  ]);
  const tokensPerCredit = Number.isSafeInteger(settings?.aiTokensPerCredit) && (settings?.aiTokensPerCredit ?? 0) > 0 ? settings!.aiTokensPerCredit : 100;
  return { enabled: settings?.walletCreditAutoTokenConversionEnabled === true && (!wallet || wallet.status === "ACTIVE"), walletCreditTopupEnabled: settings?.walletCreditTopupEnabled === true, tokensPerCredit, walletCredits: Math.max(0, wallet?.balance ?? user?.credits ?? 0) };
}

export async function getPurchasedAiTokenBalance(userId: string): Promise<number> {
  const wallet = await prisma.aiTokenWallet.findUnique({ where: { userId }, select: { balance: true } });
  return wallet?.balance ?? 0;
}

export async function getPurchasedAiTokenUsage(userId: string, from: Date): Promise<number> {
  const result = await prisma.aiTokenUsage.aggregate({ where: { userId, createdAt: { gte: from } }, _sum: { tokens: true } });
  return result._sum.tokens ?? 0;
}

export async function chargePurchasedAiTokens(userId: string, requestId: string, tokens: number, autoConvertTokensPerCredit = 0): Promise<void> {
  if (!Number.isSafeInteger(tokens) || tokens <= 0) return;
  await prisma.$transaction(async (tx) => {
    const existing = await tx.aiTokenUsage.findUnique({ where: { requestId } });
    if (existing) return;
    let tokenWallet = await tx.aiTokenWallet.findUnique({ where: { userId } });
    const currentTokens = tokenWallet?.balance ?? 0;
    const shortfall = Math.max(0, tokens - currentTokens);
    if (shortfall > 0 && autoConvertTokensPerCredit > 0) {
      const creditsNeeded = Math.ceil(shortfall / autoConvertTokensPerCredit);
      const [user, settings] = await Promise.all([
        tx.user.findUnique({ where: { id: userId }, select: { credits: true } }),
        tx.creditSettings.findUnique({ where: { id: "default" }, select: { walletCurrency: true, currencyPerCredit: true, maxWalletBalance: true } })
      ]);
      if (!user) throw apiError("Your user account could not be found for wallet conversion.", 404);
      const creditWallet = await tx.creditWallet.upsert({
        where: { userId },
        create: { userId, balance: user.credits, currencyCode: settings?.walletCurrency === "USD" ? "USD" : "INR", currencyPerCredit: settings?.currencyPerCredit && settings.currencyPerCredit > 0 ? settings.currencyPerCredit : 1, lifetimeEarned: Math.max(user.credits, 0), lifetimeSpent: 0, status: "ACTIVE" },
        update: {}
      });
      if (creditWallet.status !== "ACTIVE") throw apiError("Your credit wallet is suspended; automatic AI token conversion is unavailable.", 402, "AI_CREDIT_WALLET_SUSPENDED");
      const deducted = await tx.creditWallet.updateMany({ where: { id: creditWallet.id, status: "ACTIVE", balance: { gte: creditsNeeded } }, data: {
        balance: { decrement: creditsNeeded }, lifetimeSpent: { increment: creditsNeeded }
      } });
      if (deducted.count !== 1) throw apiError("Your wallet does not have enough credits to convert into the AI tokens needed for this response.", 402, "AI_WALLET_CREDITS_INSUFFICIENT");
      const balanceAfter = creditWallet.balance - creditsNeeded;
      await tx.user.update({ where: { id: userId }, data: { credits: balanceAfter } });
      await tx.creditTransaction.create({ data: {
        userId, type: "DEDUCTION", amount: -creditsNeeded, balanceAfter,
        currencyCode: creditWallet.currencyCode, currencyPerCredit: creditWallet.currencyPerCredit,
        reason: `Automatic AI token conversion: ${creditsNeeded} wallet credit(s) → ${creditsNeeded * autoConvertTokensPerCredit} AI tokens`,
        referenceId: requestId, idempotencyKey: `ai-wallet-token-conversion:${requestId}`
      } });
      tokenWallet = await tx.aiTokenWallet.upsert({
        where: { userId },
        create: { userId, balance: creditsNeeded * autoConvertTokensPerCredit, lifetimePurchased: creditsNeeded * autoConvertTokensPerCredit, lifetimeUsed: 0 },
        update: { balance: { increment: creditsNeeded * autoConvertTokensPerCredit }, lifetimePurchased: { increment: creditsNeeded * autoConvertTokensPerCredit } }
      });
    }
    const changed = await tx.aiTokenWallet.updateMany({
      where: { userId, balance: { gte: tokens } },
      data: { balance: { decrement: tokens }, lifetimeUsed: { increment: tokens } }
    });
    if (changed.count !== 1) throw apiError("Your purchased or converted AI token balance changed before the response completed. Please retry.", 402, "AI_PURCHASED_TOKENS_INSUFFICIENT");
    await tx.aiTokenUsage.create({ data: { userId, requestId, tokens } });
  }, { isolationLevel: "Serializable" });
}


export type ConvertWalletCreditsInput = {
  credits: number;
  idempotencyKey: string;
};

export type ConvertWalletCreditsResult = {
  creditsConverted: number;
  tokensAdded: number;
  tokensPerCredit: number;
  walletCreditsRemaining: number;
  aiTokenBalance: number;
  alreadyProcessed: boolean;
};

/**
 * Explicit user-initiated conversion. The resulting AI token reserve is stored
 * against the signed-in user's AiTokenWallet row and is consumed only by the
 * existing subscription-overage billing path.
 */
export async function convertWalletCreditsToAiTokens(
  userId: string,
  input: ConvertWalletCreditsInput
): Promise<ConvertWalletCreditsResult> {
  if (!Number.isSafeInteger(input.credits) || input.credits < 1 || input.credits > 2_000_000_000) {
    throw apiError("Choose a valid whole number of wallet credits to convert.", 400, "AI_CONVERSION_AMOUNT_INVALID");
  }
  const idempotencyKey = input.idempotencyKey.trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 150) {
    throw apiError("A valid conversion request key is required.", 400, "AI_CONVERSION_KEY_INVALID");
  }

  return prisma.$transaction(async (tx) => {
    const previous = await tx.creditTransaction.findUnique({ where: { idempotencyKey } });
    if (previous) {
      if (previous.userId !== userId || previous.type !== "DEDUCTION" || !previous.reason.startsWith("Manual wallet-to-AI conversion:")) {
        throw apiError("This conversion request key has already been used.", 409, "AI_CONVERSION_DUPLICATE_KEY");
      }
      if (Math.abs(previous.amount) !== input.credits) {
        throw apiError("This conversion request key was already used for a different credit amount.", 409, "AI_CONVERSION_DUPLICATE_KEY");
      }
      const parsed = previous.reason.match(/at (\d+) tokens\/credit = (\d+) AI tokens/);
      const tokenWallet = await tx.aiTokenWallet.findUnique({ where: { userId }, select: { balance: true } });
      const currentWallet = await tx.creditWallet.findUnique({ where: { userId }, select: { balance: true } });
      return {
        creditsConverted: Math.abs(previous.amount),
        tokensPerCredit: parsed ? Number(parsed[1]) : 0,
        tokensAdded: parsed ? Number(parsed[2]) : 0,
        walletCreditsRemaining: currentWallet?.balance ?? previous.balanceAfter,
        aiTokenBalance: tokenWallet?.balance ?? 0,
        alreadyProcessed: true
      };
    }

    const [settings, user] = await Promise.all([
      tx.creditSettings.findUnique({ where: { id: "default" }, select: {
        walletCreditAutoTokenConversionEnabled: true,
        aiTokensPerCredit: true,
        walletCurrency: true,
        currencyPerCredit: true
      } }),
      tx.user.findUnique({ where: { id: userId }, select: { id: true, credits: true, status: true } })
    ]);
    if (!user || user.status !== "ACTIVE") throw apiError("Your account is unavailable for wallet conversion.", 403);
    if (settings?.walletCreditAutoTokenConversionEnabled !== true) {
      throw apiError("The administrator has not enabled wallet-credit to AI-token conversion.", 403, "AI_CONVERSION_DISABLED");
    }
    const configuredTokensPerCredit = settings?.aiTokensPerCredit;
    const tokensPerCredit = typeof configuredTokensPerCredit === "number" && Number.isSafeInteger(configuredTokensPerCredit) && configuredTokensPerCredit > 0
      ? configuredTokensPerCredit
      : 100;
    const tokensAdded = input.credits * tokensPerCredit;
    if (!Number.isSafeInteger(tokensAdded) || tokensAdded < 1 || tokensAdded > 2_000_000_000) {
      throw apiError("This conversion exceeds the supported AI token balance. Convert fewer credits.", 400, "AI_CONVERSION_TOKEN_AMOUNT_INVALID");
    }

    const wallet = await tx.creditWallet.upsert({
      where: { userId },
      create: {
        userId,
        balance: user.credits,
        currencyCode: settings?.walletCurrency === "USD" ? "USD" : "INR",
        currencyPerCredit: settings?.currencyPerCredit && settings.currencyPerCredit > 0 ? settings.currencyPerCredit : 1,
        lifetimeEarned: Math.max(user.credits, 0),
        lifetimeSpent: 0,
        status: "ACTIVE"
      },
      update: {}
    });
    if (wallet.status !== "ACTIVE") throw apiError("Your wallet is suspended. Contact support before converting credits.", 403, "AI_CONVERSION_WALLET_SUSPENDED");

    const existingTokenWallet = await tx.aiTokenWallet.findUnique({ where: { userId }, select: { balance: true } });
    if ((existingTokenWallet?.balance ?? 0) + tokensAdded > 2_000_000_000) {
      throw apiError("This conversion would exceed your maximum AI token reserve. Convert fewer credits.", 409, "AI_TOKEN_RESERVE_LIMIT");
    }

    const debit = await tx.creditWallet.updateMany({
      where: { id: wallet.id, userId, status: "ACTIVE", balance: { gte: input.credits } },
      data: { balance: { decrement: input.credits }, lifetimeSpent: { increment: input.credits } }
    });
    if (debit.count !== 1) throw apiError("Your wallet does not have enough available credits for this conversion.", 409, "AI_CONVERSION_INSUFFICIENT_CREDITS");

    const updatedWallet = await tx.creditWallet.findUniqueOrThrow({ where: { id: wallet.id } });
    await tx.user.update({ where: { id: userId }, data: { credits: updatedWallet.balance } });

    const updatedTokenWallet = await tx.aiTokenWallet.upsert({
      where: { userId },
      create: { userId, balance: tokensAdded, lifetimePurchased: tokensAdded, lifetimeUsed: 0 },
      update: { balance: { increment: tokensAdded }, lifetimePurchased: { increment: tokensAdded } }
    });

    await tx.creditTransaction.create({
      data: {
        userId,
        type: "DEDUCTION",
        amount: -input.credits,
        balanceAfter: updatedWallet.balance,
        currencyCode: wallet.currencyCode,
        currencyPerCredit: wallet.currencyPerCredit,
        reason: `Manual wallet-to-AI conversion: ${input.credits} credits at ${tokensPerCredit} tokens/credit = ${tokensAdded} AI tokens`,
        referenceId: `AI-CONVERSION:${idempotencyKey}`,
        idempotencyKey
      }
    });

    await tx.userNotification.create({ data: {
      userId,
      title: "Wallet credits converted to AI tokens",
      message: `${input.credits.toLocaleString("en-IN")} wallet credits were converted into ${tokensAdded.toLocaleString("en-IN")} AI tokens. Your remaining wallet balance is ${updatedWallet.balance.toLocaleString("en-IN")} credits.`,
      type: "CREDITS_UPDATED",
      href: "/dashboard/credits-usage",
      senderLabel: "Trader Bridge Billing",
      dedupeKey: `wallet-ai-conversion:${idempotencyKey}`
    } });

    return {
      creditsConverted: input.credits,
      tokensAdded,
      tokensPerCredit,
      walletCreditsRemaining: updatedWallet.balance,
      aiTokenBalance: updatedTokenWallet.balance,
      alreadyProcessed: false
    };
  }, { isolationLevel: "Serializable" });
}
