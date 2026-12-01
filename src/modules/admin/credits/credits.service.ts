import {
  Prisma,
  type CreditTransactionType,
  type RewardRuleKind,
  type WalletStatus
} from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import type {
  AdjustCreditsInput,
  CreditSettingsInput,
  RewardRuleInput
} from "./credits.validation";

const DEFAULT_SETTINGS: CreditSettingsInput = {
  dailyClaimEnabled: false,
  aiRequestCreditCost: 0,
  dailyRewardCredits: 5,
  dailyClaimCooldownHours: 24,
  maxWalletBalance: 100000,
  allowNegativeBalances: false
};

/** Safely reads the optional Admin-configured AI charge across Prisma client generations. */
function readAiRequestCreditCost(settings: unknown): number {
  if (!settings || typeof settings !== "object") return 0;
  const value = (settings as Record<string, unknown>).aiRequestCreditCost;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
type TransactionWithUser = Prisma.CreditTransactionGetPayload<{
  include: { user: { select: { email: true } } }
}>;

function apiError(message: string, status: number, code?: string): Error & { status: number; code?: string } {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

function indiaDateKey(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function indiaStartOfToday(): Date {
  return new Date(`${indiaDateKey()}T00:00:00+05:30`);
}

function transactionView(transaction: TransactionWithUser) {
  return {
    id: transaction.id,
    userId: transaction.userId,
    email: transaction.user.email,
    type: transaction.type,
    amount: transaction.amount,
    balanceAfter: transaction.balanceAfter,
    reason: transaction.reason,
    referenceId: transaction.referenceId,
    createdAt: transaction.createdAt.toISOString(),
    adminId: transaction.adminId
  };
}

function rewardRuleView(rule: {
  id: string;
  name: string;
  kind: RewardRuleKind;
  credits: number;
  enabled: boolean;
  cooldownHours: number;
  maxClaimsPerUser: number | null;
  startAt: Date | null;
  endAt: Date | null;
}) {
  return {
    ...rule,
    startAt: rule.startAt?.toISOString() ?? null,
    endAt: rule.endAt?.toISOString() ?? null
  };
}

async function getSettings(client: Prisma.TransactionClient): Promise<CreditSettingsInput> {
  const saved = await client.creditSettings.findUnique({ where: { id: "default" } });
  return saved ? {
    dailyClaimEnabled: saved.dailyClaimEnabled,
    aiRequestCreditCost: readAiRequestCreditCost(saved),
    dailyRewardCredits: saved.dailyRewardCredits,
    dailyClaimCooldownHours: saved.dailyClaimCooldownHours,
    maxWalletBalance: saved.maxWalletBalance,
    allowNegativeBalances: saved.allowNegativeBalances
  } : DEFAULT_SETTINGS;
}

async function audit(
  tx: Prisma.TransactionClient,
  adminId: string,
  action: string,
  module: string,
  recordKey: string,
  metadata?: Prisma.InputJsonValue
): Promise<void> {
  await tx.adminAuditLog.create({
    data: {
      adminId,
      action,
      module,
      recordKey,
      ...(metadata ? { metadata } : {})
    }
  });
}

async function ensureWallet(
  tx: Prisma.TransactionClient,
  userId: string
) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { id: true, credits: true, status: true }
  });

  if (!user) throw apiError("User not found.", 404);
  if (user.status === "SUSPENDED") throw apiError("Credits cannot be adjusted for a suspended user.", 409);

  const wallet = await tx.creditWallet.upsert({
    where: { userId },
    create: {
      userId,
      balance: user.credits,
      lifetimeEarned: Math.max(user.credits, 0),
      lifetimeSpent: 0,
      status: "ACTIVE"
    },
    update: {}
  });

  if (wallet.status !== "ACTIVE") throw apiError("This credit wallet is suspended.", 409);
  return wallet;
}

async function writeBalanceChange(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    type: CreditTransactionType;
    delta: number;
    reason: string;
    referenceId: string | null;
    idempotencyKey: string;
    adminId: string;
    settings: CreditSettingsInput;
  }
) {
  const wallet = await ensureWallet(tx, input.userId);
  let updateCount = 0;

  if (input.delta < 0) {
    const absoluteAmount = Math.abs(input.delta);
    updateCount = (await tx.creditWallet.updateMany({
      where: {
        id: wallet.id,
        status: "ACTIVE",
        ...(input.settings.allowNegativeBalances ? {} : { balance: { gte: absoluteAmount } })
      },
      data: {
        balance: { decrement: absoluteAmount },
        lifetimeSpent: { increment: absoluteAmount }
      }
    })).count;

    if (updateCount === 0) {
      throw apiError(
        input.settings.allowNegativeBalances
          ? "The wallet could not be updated. Refresh and try again."
          : "Insufficient credits. This operation would create a negative balance.",
        409
      );
    }
  } else {
    updateCount = (await tx.creditWallet.updateMany({
      where: {
        id: wallet.id,
        status: "ACTIVE",
        balance: { lte: input.settings.maxWalletBalance - input.delta }
      },
      data: {
        balance: { increment: input.delta },
        ...(input.type === "ALLOCATION" || input.type === "BONUS" || input.type === "DAILY_REWARD"
          ? { lifetimeEarned: { increment: input.delta } }
          : {}),
        ...(input.type === "REFUND"
          ? { lifetimeSpent: { decrement: Math.min(input.delta, wallet.lifetimeSpent) } }
          : {})
      }
    })).count;

    if (updateCount === 0) {
      throw apiError("This credit operation would exceed the configured maximum wallet balance.", 409);
    }
  }

  const updatedWallet = await tx.creditWallet.findUniqueOrThrow({ where: { id: wallet.id } });

  // Keep the legacy User.credits field exactly aligned with the canonical wallet balance.
  await tx.user.update({
    where: { id: input.userId },
    data: { credits: updatedWallet.balance }
  });

  const transaction = await tx.creditTransaction.create({
    data: {
      userId: input.userId,
      type: input.type,
      amount: input.delta,
      balanceAfter: updatedWallet.balance,
      reason: input.reason,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      adminId: input.adminId
    },
    include: { user: { select: { email: true } } }
  });

  await audit(tx, input.adminId, `CREDIT_${input.type}`, "CREDITS", transaction.id, {
    userId: input.userId,
    amount: input.delta,
    balanceAfter: updatedWallet.balance,
    referenceId: input.referenceId,
    reason: input.reason
  });
  await tx.userNotification.create({ data: {
    userId: input.userId,
    title: input.delta >= 0 ? "Credits added to your wallet" : "Credits deducted from your wallet",
    message: `${Math.abs(input.delta)} credits ${input.delta >= 0 ? "were added to" : "were deducted from"} your Trader Bridge wallet. New balance: ${updatedWallet.balance}. Reason: ${input.reason}.`,
    type: "CREDITS_UPDATED", href: "/dashboard/credits-usage", senderLabel: "Trader Bridge Admin",
    dedupeKey: `credit-notification:${transaction.id}`
  } });

  return transactionView(transaction);
}

export async function getCreditsConfig() {
  const [users, transactions, todayTransactions, rewardRules, settings] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        email: true,
        credits: true,
        status: true,
        updatedAt: true,
        wallet: {
          select: {
            balance: true,
            lifetimeEarned: true,
            lifetimeSpent: true,
            status: true,
            updatedAt: true
          }
        }
      },
      take: 5000
    }),
    prisma.creditTransaction.findMany({
      orderBy: { createdAt: "desc" },
      take: 2000,
      include: { user: { select: { email: true } } }
    }),
    prisma.creditTransaction.findMany({
      where: { createdAt: { gte: indiaStartOfToday() } },
      select: { type: true, amount: true }
    }),
    prisma.creditRewardRule.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.creditSettings.findUnique({ where: { id: "default" } })
  ]);

  const wallets = users.map((user) => ({
    userId: user.id,
    email: user.email,
    name: user.name,
    balance: user.wallet?.balance ?? user.credits,
    accountStatus: user.status,
    isInitialized: Boolean(user.wallet),
    lifetimeEarned: user.wallet?.lifetimeEarned ?? Math.max(user.credits, 0),
    lifetimeSpent: user.wallet?.lifetimeSpent ?? 0,
    status: (user.wallet?.status ?? (user.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE")) as WalletStatus,
    updatedAt: (user.wallet?.updatedAt ?? user.updatedAt).toISOString()
  }));

  const allocatedTypes: CreditTransactionType[] = ["ALLOCATION", "BONUS", "DAILY_REWARD"];
  const spentTypes: CreditTransactionType[] = ["DEDUCTION", "AI_USAGE"];
  const overview = {
    totalOutstanding: wallets.reduce((sum, wallet) => sum + wallet.balance, 0),
    creditsAllocatedToday: todayTransactions
      .filter((transaction) => allocatedTypes.includes(transaction.type) && transaction.amount > 0)
      .reduce((sum, transaction) => sum + transaction.amount, 0),
    creditsSpentToday: -todayTransactions
      .filter((transaction) => spentTypes.includes(transaction.type) && transaction.amount < 0)
      .reduce((sum, transaction) => sum + transaction.amount, 0),
    creditsRefundedToday: todayTransactions
      .filter((transaction) => transaction.type === "REFUND" && transaction.amount > 0)
      .reduce((sum, transaction) => sum + transaction.amount, 0),
    wallets: wallets.length,
    transactionsToday: todayTransactions.length
  };

  return {
    wallets,
    transactions: transactions.map(transactionView),
    rewardRules: rewardRules.map(rewardRuleView),
    settings: settings ? {
      dailyClaimEnabled: settings.dailyClaimEnabled,
      aiRequestCreditCost: readAiRequestCreditCost(settings),
      dailyRewardCredits: settings.dailyRewardCredits,
      dailyClaimCooldownHours: settings.dailyClaimCooldownHours,
      maxWalletBalance: settings.maxWalletBalance,
      allowNegativeBalances: settings.allowNegativeBalances
    } : DEFAULT_SETTINGS,
    overview
  };
}

export async function adjustCredits(input: AdjustCreditsInput, adminId: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const previous = await tx.creditTransaction.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: { user: { select: { email: true } } }
      });
      if (previous) {
        const expectedAmount = input.type === "DEDUCTION" ? -input.amount : input.amount;
        if (
          previous.userId !== input.userId ||
          previous.type !== input.type ||
          previous.amount !== expectedAmount ||
          previous.reason !== input.reason
        ) {
          throw apiError("Idempotency key was already used for a different credit operation.", 409);
        }
        return transactionView(previous);
      }

      const settings = await getSettings(tx);
      let referenceId: string | null = input.referenceId || null;

      if (input.type === "REFUND") {
        const directMatch = await tx.creditTransaction.findUnique({
          where: { id: input.referenceId }
        });
        const original = directMatch?.userId === input.userId
          ? directMatch
          : await tx.creditTransaction.findFirst({
              where: { userId: input.userId, referenceId: input.referenceId },
              orderBy: { createdAt: "desc" }
            });

        if (!original || !["DEDUCTION", "AI_USAGE"].includes(original.type) || original.amount >= 0) {
          throw apiError("Refund reference must identify an original deduction or AI usage transaction for this user.", 400);
        }

        const refunded = await tx.creditTransaction.aggregate({
          where: { type: "REFUND", referenceId: original.id },
          _sum: { amount: true }
        });
        const alreadyRefunded = refunded._sum.amount ?? 0;
        const refundable = Math.abs(original.amount) - alreadyRefunded;
        if (input.amount > refundable) {
          throw apiError(`Refund exceeds the remaining refundable amount (${Math.max(refundable, 0)} credits).`, 409);
        }
        referenceId = original.id;
      }

      const delta = input.type === "DEDUCTION" ? -input.amount : input.amount;

      return writeBalanceChange(tx, {
        userId: input.userId,
        type: input.type,
        delta,
        reason: input.reason,
        referenceId,
        idempotencyKey: input.idempotencyKey,
        adminId,
        settings
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) {
      throw apiError("This adjustment may already have been submitted or the wallet changed concurrently. Refresh the ledger before retrying.", 409);
    }
    throw error;
  }
}

export async function saveCreditSettings(input: CreditSettingsInput, adminId: string) {
  const saved = await prisma.creditSettings.upsert({
    where: { id: "default" },
    create: { id: "default", ...input },
    update: input
  });

  await prisma.adminAuditLog.create({
    data: {
      adminId,
      action: "UPDATE_CREDIT_SETTINGS",
      module: "CREDITS",
      recordKey: saved.id,
      metadata: input as Prisma.InputJsonValue
    }
  });

  return {
    dailyClaimEnabled: saved.dailyClaimEnabled,
    aiRequestCreditCost: readAiRequestCreditCost(saved),
    dailyRewardCredits: saved.dailyRewardCredits,
    dailyClaimCooldownHours: saved.dailyClaimCooldownHours,
    maxWalletBalance: saved.maxWalletBalance,
    allowNegativeBalances: saved.allowNegativeBalances
  };
}

export async function saveRewardRule(input: RewardRuleInput, id: string | undefined, adminId: string) {
  const dateFields = {
    startAt: input.startAt ? new Date(input.startAt) : null,
    endAt: input.endAt ? new Date(input.endAt) : null
  };

  const rule = id
    ? await prisma.creditRewardRule.update({
        where: { id },
        data: { ...input, ...dateFields }
      })
    : await prisma.creditRewardRule.create({
        data: { ...input, ...dateFields }
      });

  await prisma.adminAuditLog.create({
    data: {
      adminId,
      action: id ? "UPDATE_CREDIT_REWARD_RULE" : "CREATE_CREDIT_REWARD_RULE",
      module: "CREDITS",
      recordKey: rule.id,
      metadata: {
        kind: rule.kind,
        credits: rule.credits,
        enabled: rule.enabled,
        cooldownHours: rule.cooldownHours,
        maxClaimsPerUser: rule.maxClaimsPerUser
      }
    }
  });

  return rewardRuleView(rule);
}

export async function grantDailyReward(userId: string, adminId: string) {
  const idempotencyKey = `daily-reward:${userId}:${indiaDateKey()}`;
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.creditTransaction.findUnique({
        where: { idempotencyKey },
        include: { user: { select: { email: true } } }
      });
      if (existing) return transactionView(existing);

      const settings = await getSettings(tx);
      if (!settings.dailyClaimEnabled) {
        throw apiError("Daily claims are disabled in Credit Policy Settings.", 409);
      }

      const now = new Date();
      const rule = await tx.creditRewardRule.findFirst({
        where: {
          kind: "DAILY_LOGIN",
          enabled: true,
          AND: [
            { OR: [{ startAt: null }, { startAt: { lte: now } }] },
            { OR: [{ endAt: null }, { endAt: { gte: now } }] }
          ]
        },
        orderBy: { createdAt: "desc" }
      });

      const credits = rule?.credits ?? settings.dailyRewardCredits;
      const cooldownHours = rule?.cooldownHours ?? settings.dailyClaimCooldownHours;
      if (credits <= 0) throw apiError("Daily reward credits are set to zero.", 409);

      const lastReward = await tx.creditTransaction.findFirst({
        where: { userId, type: "DAILY_REWARD" },
        orderBy: { createdAt: "desc" }
      });
      if (lastReward) {
        const availableAt = lastReward.createdAt.getTime() + cooldownHours * 60 * 60 * 1000;
        if (Date.now() < availableAt) {
          throw apiError(`Daily reward cooldown is active. Available after ${new Date(availableAt).toISOString()}.`, 409);
        }
      }

      if (rule?.maxClaimsPerUser !== null && rule?.maxClaimsPerUser !== undefined) {
        const priorClaims = await tx.creditTransaction.count({
          where: { userId, type: "DAILY_REWARD", referenceId: `reward-rule:${rule.id}` }
        });
        if (priorClaims >= rule.maxClaimsPerUser) {
          throw apiError("This user has reached the maximum claims for the active daily reward rule.", 409);
        }
      }

      return writeBalanceChange(tx, {
        userId,
        type: "DAILY_REWARD",
        delta: credits,
        reason: rule ? `Daily reward: ${rule.name}` : "Daily reward",
        referenceId: rule ? `reward-rule:${rule.id}` : "daily-reward-settings",
        idempotencyKey,
        adminId,
        settings
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) {
      throw apiError("Daily reward was already granted or another credit operation occurred concurrently. Refresh the wallet.", 409);
    }
    throw error;
  }
}


/** Create a canonical wallet for a user without changing their existing legacy balance. */
export async function initializeCreditWallet(userId: string, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const wallet = await ensureWallet(tx, userId);
    const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, email: true, status: true } });
    if (!user) throw apiError("User not found.", 404);
    await audit(tx, adminId, "INITIALIZE_CREDIT_WALLET", "CREDITS", wallet.id, {
      userId, balance: wallet.balance
    });
    return {
      userId, name: user.name, email: user.email, accountStatus: user.status,
      balance: wallet.balance, lifetimeEarned: wallet.lifetimeEarned,
      lifetimeSpent: wallet.lifetimeSpent, status: wallet.status,
      isInitialized: true, updatedAt: wallet.updatedAt.toISOString()
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/** Suspend or reactivate a user's credit wallet, without changing the user's login status. */
export async function updateWalletStatus(userId: string, status: WalletStatus, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, credits: true, status: true }
    });
    if (!user) throw apiError("User not found.", 404);
    if (status === "ACTIVE" && user.status === "SUSPENDED") {
      throw apiError("A suspended user account cannot have its credit wallet reactivated.", 409);
    }
    const wallet = await tx.creditWallet.upsert({
      where: { userId },
      create: {
        userId, balance: user.credits, lifetimeEarned: Math.max(user.credits, 0),
        lifetimeSpent: 0, status
      },
      update: { status }
    });
    await audit(tx, adminId, status === "SUSPENDED" ? "SUSPEND_CREDIT_WALLET" : "REACTIVATE_CREDIT_WALLET", "CREDITS", wallet.id, {
      userId, status
    });
    return {
      userId, name: user.name, email: user.email, accountStatus: user.status,
      balance: wallet.balance, lifetimeEarned: wallet.lifetimeEarned,
      lifetimeSpent: wallet.lifetimeSpent, status: wallet.status,
      isInitialized: true, updatedAt: wallet.updatedAt.toISOString()
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/** Remove a reward rule while preserving an admin audit trail. */
export async function deleteRewardRule(id: string, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const rule = await tx.creditRewardRule.findUnique({ where: { id } });
    if (!rule) throw apiError("Reward rule not found.", 404);
    await tx.creditRewardRule.delete({ where: { id } });
    await audit(tx, adminId, "DELETE_CREDIT_REWARD_RULE", "CREDITS", id, {
      name: rule.name, kind: rule.kind, credits: rule.credits
    });
    return { id, deleted: true };
  });
}

/** Return the current per-successful-AI-request charge. Zero keeps subscription-only quotas. */
export async function getAiRequestCreditCost(): Promise<number> {
  try {
    // Avoid selecting the new column explicitly: an older generated Prisma Client rejects it.
    const settings = await prisma.creditSettings.findUnique({ where: { id: "default" } });
    return readAiRequestCreditCost(settings);
  } catch (error) {
    // Keep existing subscription-based AI access available during schema/client rollout.
    console.warn("[credits] Could not read AI request credit price; using 0 until schema is updated.", error);
    return DEFAULT_SETTINGS.aiRequestCreditCost;
  }
}

/** Check the user's canonical wallet before paying for a provider call. */
export async function assertAiCreditsAvailable(userId: string, cost: number): Promise<void> {
  if (cost <= 0) return;
  await prisma.$transaction(async (tx) => {
    const wallet = await ensureWallet(tx, userId);
    if (wallet.balance < cost) {
      throw apiError(`You need ${cost} credits for this AI response, but your balance is ${wallet.balance}.`, 402, "AI_CREDITS_INSUFFICIENT");
    }
  });
}

/** Deduct credits only after the AI provider returned a successful response. */
export async function chargeAiUsageCredits(userId: string, mode: string, requestId: string, cost: number) {
  if (cost <= 0) return null;
  const idempotencyKey = `ai-usage:${requestId}`;
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.creditTransaction.findUnique({
        where: { idempotencyKey }, include: { user: { select: { email: true } } }
      });
      if (existing) return transactionView(existing);

      const wallet = await ensureWallet(tx, userId);
      const changed = await tx.creditWallet.updateMany({
        where: { id: wallet.id, status: "ACTIVE", balance: { gte: cost } },
        data: { balance: { decrement: cost }, lifetimeSpent: { increment: cost } }
      });
      if (changed.count !== 1) {
        throw apiError(`Your credit wallet has insufficient funds or is suspended. Required: ${cost} credits.`, 402, "AI_CREDITS_INSUFFICIENT");
      }
      const updated = await tx.creditWallet.findUniqueOrThrow({ where: { id: wallet.id } });
      await tx.user.update({ where: { id: userId }, data: { credits: updated.balance } });
      const transaction = await tx.creditTransaction.create({
        data: {
          userId, type: "AI_USAGE", amount: -cost, balanceAfter: updated.balance,
          reason: `AI assistant request (${mode})`, referenceId: requestId,
          idempotencyKey, adminId: null
        },
        include: { user: { select: { email: true } } }
      });
      await tx.userNotification.create({ data: {
        userId, title: "AI credits used",
        message: `${cost} credit${cost === 1 ? "" : "s"} used for your successful AI response. Remaining balance: ${updated.balance}.`,
        type: "CREDITS_UPDATED", href: "/dashboard/credits-usage", senderLabel: "Trader Bridge AI",
        dedupeKey: `credit-notification:${transaction.id}`
      } });
      return transactionView(transaction);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) {
      const existing = await prisma.creditTransaction.findUnique({ where: { idempotencyKey }, include: { user: { select: { email: true } } } });
      if (existing) return transactionView(existing);
      throw apiError("Your credit wallet changed during this AI request. Please retry.", 409);
    }
    throw error;
  }
}
