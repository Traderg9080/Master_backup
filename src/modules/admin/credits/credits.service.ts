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
  walletCurrency: "INR",
  walletCheckoutEnabled: true,
  aiTokenTopupEnabled: false,
  aiTokensPerTopupPack: 10000,
  aiTokenTopupPriceInr: 99,
  aiTokenTopupInstructions: "",
  walletCreditTopupEnabled: false,
  walletCreditsPerTopupPack: 100,
  walletCreditTopupPriceInr: 99,
  walletCreditTopupInstructions: "",
  walletCreditAutoTokenConversionEnabled: false,
  currencyPerCredit: 1,
  usdToInrRate: 0,
  aiCreditPricingMode: "OFF",
  aiTokensPerCredit: 100,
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
    currencyCode: transaction.currencyCode,
    currencyPerCredit: transaction.currencyPerCredit,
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
    walletCurrency: saved.walletCurrency === "USD" ? "USD" : "INR",
    walletCheckoutEnabled: saved.walletCheckoutEnabled !== false,
    aiTokenTopupEnabled: saved.aiTokenTopupEnabled === true,
    aiTokensPerTopupPack: Number.isSafeInteger(saved.aiTokensPerTopupPack) && saved.aiTokensPerTopupPack > 0 ? saved.aiTokensPerTopupPack : 10000,
    aiTokenTopupPriceInr: Number.isSafeInteger(saved.aiTokenTopupPriceInr) && saved.aiTokenTopupPriceInr > 0 ? saved.aiTokenTopupPriceInr : 99,
    aiTokenTopupInstructions: saved.aiTokenTopupInstructions ?? "",
    walletCreditTopupEnabled: saved.walletCreditTopupEnabled === true,
    walletCreditsPerTopupPack: Number.isSafeInteger(saved.walletCreditsPerTopupPack) && saved.walletCreditsPerTopupPack > 0 ? saved.walletCreditsPerTopupPack : 100,
    walletCreditTopupPriceInr: Number.isSafeInteger(saved.walletCreditTopupPriceInr) && saved.walletCreditTopupPriceInr > 0 ? saved.walletCreditTopupPriceInr : 99,
    walletCreditTopupInstructions: saved.walletCreditTopupInstructions ?? "",
    walletCreditAutoTokenConversionEnabled: saved.walletCreditAutoTokenConversionEnabled === true,
    currencyPerCredit: Number.isFinite(saved.currencyPerCredit) && saved.currencyPerCredit > 0 ? saved.currencyPerCredit : 1,
    usdToInrRate: Number.isFinite(saved.usdToInrRate) && saved.usdToInrRate >= 0 ? saved.usdToInrRate : 0,
    aiCreditPricingMode: saved.aiCreditPricingMode === "PER_REQUEST" || saved.aiCreditPricingMode === "PER_TOKEN" ? saved.aiCreditPricingMode : "OFF",
    aiTokensPerCredit: Number.isSafeInteger(saved.aiTokensPerCredit) && saved.aiTokensPerCredit > 0 ? saved.aiTokensPerCredit : 100,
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
  userId: string,
  settings: CreditSettingsInput = DEFAULT_SETTINGS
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
      currencyCode: settings.walletCurrency,
      currencyPerCredit: settings.currencyPerCredit,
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
  const wallet = await ensureWallet(tx, input.userId, input.settings);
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
      currencyCode: wallet.currencyCode,
      currencyPerCredit: wallet.currencyPerCredit,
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
            currencyCode: true,
            currencyPerCredit: true,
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
    currencyCode: user.wallet?.currencyCode ?? (settings?.walletCurrency === "USD" ? "USD" : "INR"),
    currencyPerCredit: user.wallet?.currencyPerCredit ?? (settings?.currencyPerCredit && settings.currencyPerCredit > 0 ? settings.currencyPerCredit : 1),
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
      walletCurrency: settings.walletCurrency === "USD" ? "USD" : "INR",
      walletCheckoutEnabled: settings.walletCheckoutEnabled !== false,
      aiTokenTopupEnabled: settings.aiTokenTopupEnabled === true,
      aiTokensPerTopupPack: settings.aiTokensPerTopupPack ?? 10000,
      aiTokenTopupPriceInr: settings.aiTokenTopupPriceInr ?? 99,
      aiTokenTopupInstructions: settings.aiTokenTopupInstructions ?? "",
      walletCreditTopupEnabled: settings.walletCreditTopupEnabled === true,
      walletCreditsPerTopupPack: settings.walletCreditsPerTopupPack ?? 100,
      walletCreditTopupPriceInr: settings.walletCreditTopupPriceInr ?? 99,
      walletCreditTopupInstructions: settings.walletCreditTopupInstructions ?? "",
      walletCreditAutoTokenConversionEnabled: settings.walletCreditAutoTokenConversionEnabled === true,
      currencyPerCredit: settings.currencyPerCredit,
      usdToInrRate: settings.usdToInrRate,
      aiCreditPricingMode: settings.aiCreditPricingMode as "OFF" | "PER_REQUEST" | "PER_TOKEN",
      aiTokensPerCredit: settings.aiTokensPerCredit,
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

function convertCreditsPreservingValue(
  credits: number,
  fromCurrency: "INR" | "USD",
  fromCurrencyPerCredit: number,
  toCurrency: "INR" | "USD",
  toCurrencyPerCredit: number,
  usdToInrRate: number
): number {
  const fromUnit = Number.isFinite(fromCurrencyPerCredit) && fromCurrencyPerCredit > 0 ? fromCurrencyPerCredit : 1;
  const toUnit = Number.isFinite(toCurrencyPerCredit) && toCurrencyPerCredit > 0 ? toCurrencyPerCredit : 1;
  let targetCurrencyAmount = credits * fromUnit;
  if (fromCurrency !== toCurrency) {
    if (!(Number.isFinite(usdToInrRate) && usdToInrRate > 0)) {
      throw apiError("Set a valid USD/INR exchange rate before changing the wallet currency. No balances were changed.", 409);
    }
    // usdToInrRate means INR for one USD.
    targetCurrencyAmount = fromCurrency === "INR"
      ? targetCurrencyAmount / usdToInrRate
      : targetCurrencyAmount * usdToInrRate;
  }
  const converted = Math.round(targetCurrencyAmount / toUnit);
  if (!Number.isSafeInteger(converted) || converted > 2_147_483_647 || converted < -2_147_483_648) {
    throw apiError("A converted balance or lifetime total is outside the database integer range. No balances were changed.", 409);
  }
  return converted;
}

export async function saveCreditSettings(input: CreditSettingsInput, adminId: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const previous = await tx.creditSettings.findUnique({ where: { id: "default" } });
      const previousCurrency: "INR" | "USD" = previous?.walletCurrency === "USD" ? "USD" : "INR";
      const previousUnit = previous && Number.isFinite(previous.currencyPerCredit) && previous.currencyPerCredit > 0
        ? previous.currencyPerCredit : 1;
      const denominationChanged = previousCurrency !== input.walletCurrency
        || Math.abs(previousUnit - input.currencyPerCredit) > 1e-12;

      let walletsConverted = 0;
      let legacyAccountsConverted = 0;
      let oldCreditTotal = 0;
      let newCreditTotal = 0;

      if (denominationChanged) {
        // Convert canonical wallets in-place. This does not create wallets or alter historical ledger rows.
        const wallets = await tx.creditWallet.findMany({
          select: { id: true, userId: true, balance: true, lifetimeEarned: true, lifetimeSpent: true, currencyCode: true, currencyPerCredit: true }
        });
        for (const wallet of wallets) {
          const fromCurrency: "INR" | "USD" = wallet.currencyCode === "USD" ? "USD" : "INR";
          const convertedBalance = convertCreditsPreservingValue(
            wallet.balance, fromCurrency, wallet.currencyPerCredit,
            input.walletCurrency, input.currencyPerCredit, input.usdToInrRate
          );
          const convertedEarned = Math.max(0, convertCreditsPreservingValue(
            wallet.lifetimeEarned, fromCurrency, wallet.currencyPerCredit,
            input.walletCurrency, input.currencyPerCredit, input.usdToInrRate
          ));
          const convertedSpent = Math.max(0, convertCreditsPreservingValue(
            wallet.lifetimeSpent, fromCurrency, wallet.currencyPerCredit,
            input.walletCurrency, input.currencyPerCredit, input.usdToInrRate
          ));
          if (convertedBalance > input.maxWalletBalance) {
            throw apiError(`Wallet ${wallet.userId} would exceed the new maximum balance (${input.maxWalletBalance} credits). Increase the maximum or adjust the denomination. No balances were changed.`, 409);
          }
          await tx.creditWallet.update({
            where: { id: wallet.id },
            data: {
              balance: convertedBalance,
              lifetimeEarned: convertedEarned,
              lifetimeSpent: convertedSpent,
              currencyCode: input.walletCurrency,
              currencyPerCredit: input.currencyPerCredit
            }
          });
          await tx.user.update({ where: { id: wallet.userId }, data: { credits: convertedBalance } });
          oldCreditTotal += wallet.balance;
          newCreditTotal += convertedBalance;
          walletsConverted += 1;
        }

        // Legacy balances for users who have not initialized a CreditWallet are converted too,
        // but no wallet records are created. Their next lazy initialization uses the new denomination.
        const legacyUsers = await tx.user.findMany({
          where: { wallet: { is: null } },
          select: { id: true, credits: true }
        });
        for (const user of legacyUsers) {
          const convertedBalance = convertCreditsPreservingValue(
            user.credits, previousCurrency, previousUnit,
            input.walletCurrency, input.currencyPerCredit, input.usdToInrRate
          );
          if (convertedBalance > input.maxWalletBalance) {
            throw apiError(`Legacy balance for user ${user.id} would exceed the new maximum wallet balance (${input.maxWalletBalance}). No balances were changed.`, 409);
          }
          await tx.user.update({ where: { id: user.id }, data: { credits: convertedBalance } });
          oldCreditTotal += user.credits;
          newCreditTotal += convertedBalance;
          legacyAccountsConverted += 1;
        }
      }

      const saved = await tx.creditSettings.upsert({
        where: { id: "default" },
        create: { id: "default", ...input },
        update: input
      });

      await tx.adminAuditLog.create({
        data: {
          adminId,
          action: denominationChanged ? "MIGRATE_WALLET_CURRENCY_AND_UPDATE_CREDIT_SETTINGS" : "UPDATE_CREDIT_SETTINGS",
          module: "CREDITS",
          recordKey: saved.id,
          metadata: {
            ...input,
            denominationChanged,
            previousWalletCurrency: previousCurrency,
            previousCurrencyPerCredit: previousUnit,
            walletsConverted,
            legacyAccountsConverted,
            oldCreditTotal,
            newCreditTotal,
            conversionRate: input.usdToInrRate,
            conversionRounding: "nearest whole credit",
            historicalTransactionsPreserved: true
          } as Prisma.InputJsonValue
        }
      });

      return {
        dailyClaimEnabled: saved.dailyClaimEnabled,
        aiRequestCreditCost: readAiRequestCreditCost(saved),
        walletCurrency: saved.walletCurrency === "USD" ? "USD" : "INR",
        walletCheckoutEnabled: saved.walletCheckoutEnabled !== false,
        aiTokenTopupEnabled: saved.aiTokenTopupEnabled === true,
        aiTokensPerTopupPack: saved.aiTokensPerTopupPack ?? 10000,
        aiTokenTopupPriceInr: saved.aiTokenTopupPriceInr ?? 99,
        aiTokenTopupInstructions: saved.aiTokenTopupInstructions ?? "",
        walletCreditTopupEnabled: saved.walletCreditTopupEnabled === true,
        walletCreditsPerTopupPack: saved.walletCreditsPerTopupPack ?? 100,
        walletCreditTopupPriceInr: saved.walletCreditTopupPriceInr ?? 99,
        walletCreditTopupInstructions: saved.walletCreditTopupInstructions ?? "",
        walletCreditAutoTokenConversionEnabled: saved.walletCreditAutoTokenConversionEnabled === true,
        currencyPerCredit: Number.isFinite(saved.currencyPerCredit) && saved.currencyPerCredit > 0 ? saved.currencyPerCredit : 1,
        usdToInrRate: Number.isFinite(saved.usdToInrRate) && saved.usdToInrRate >= 0 ? saved.usdToInrRate : 0,
        aiCreditPricingMode: saved.aiCreditPricingMode === "PER_REQUEST" || saved.aiCreditPricingMode === "PER_TOKEN" ? saved.aiCreditPricingMode : "OFF",
        aiTokensPerCredit: Number.isSafeInteger(saved.aiTokensPerCredit) && saved.aiTokensPerCredit > 0 ? saved.aiTokensPerCredit : 100,
        dailyRewardCredits: saved.dailyRewardCredits,
        dailyClaimCooldownHours: saved.dailyClaimCooldownHours,
        maxWalletBalance: saved.maxWalletBalance,
        allowNegativeBalances: saved.allowNegativeBalances,
        walletConversion: denominationChanged ? { walletsConverted, legacyAccountsConverted, oldCreditTotal, newCreditTotal } : null
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 120_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      throw apiError("Wallet balances changed while currency migration was running. Refresh settings and retry; no partial migration was committed.", 409);
    }
    throw error;
  }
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
    const settings = await getSettings(tx);
    const wallet = await ensureWallet(tx, userId, settings);
    const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, email: true, status: true } });
    if (!user) throw apiError("User not found.", 404);
    await audit(tx, adminId, "INITIALIZE_CREDIT_WALLET", "CREDITS", wallet.id, {
      userId, balance: wallet.balance
    });
    return {
      userId, name: user.name, email: user.email, accountStatus: user.status,
      balance: wallet.balance, lifetimeEarned: wallet.lifetimeEarned,
      lifetimeSpent: wallet.lifetimeSpent, status: wallet.status,
      currencyCode: wallet.currencyCode, currencyPerCredit: wallet.currencyPerCredit,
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
    const settings = await getSettings(tx);
    const wallet = await tx.creditWallet.upsert({
      where: { userId },
      create: {
        userId, balance: user.credits, currencyCode: settings.walletCurrency, currencyPerCredit: settings.currencyPerCredit, lifetimeEarned: Math.max(user.credits, 0),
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
      currencyCode: wallet.currencyCode, currencyPerCredit: wallet.currencyPerCredit,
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

export type AiWalletPricing = { mode: "OFF" | "PER_REQUEST" | "PER_TOKEN"; requestCost: number; tokensPerCredit: number };

export async function getAiWalletPricing(): Promise<AiWalletPricing> {
  try {
    const settings = await prisma.creditSettings.findUnique({ where: { id: "default" } });
    return {
      mode: settings?.aiCreditPricingMode === "PER_REQUEST" || settings?.aiCreditPricingMode === "PER_TOKEN" ? settings.aiCreditPricingMode : "OFF",
      requestCost: readAiRequestCreditCost(settings),
      tokensPerCredit: Number.isSafeInteger(settings?.aiTokensPerCredit) && (settings?.aiTokensPerCredit ?? 0) > 0 ? settings!.aiTokensPerCredit : 100
    };
  } catch (error) {
    console.warn("[credits] Could not read wallet AI pricing; wallet charging remains disabled until settings are available.", error);
    return { mode: "OFF", requestCost: 0, tokensPerCredit: 100 };
  }
}

export function calculateAiWalletCreditCharge(pricing: AiWalletPricing, totalTokens: number): number {
  if (pricing.mode === "OFF") return 0;
  if (pricing.mode === "PER_REQUEST") return Math.max(0, Math.floor(pricing.requestCost));
  const tokens = Math.max(0, Math.floor(totalTokens));
  return tokens > 0 ? Math.ceil(tokens / Math.max(1, pricing.tokensPerCredit)) : 0;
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
    const settings = await getSettings(tx);
    const wallet = await ensureWallet(tx, userId, settings);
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

      const settings = await getSettings(tx);
      const wallet = await ensureWallet(tx, userId, settings);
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
          currencyCode: wallet.currencyCode, currencyPerCredit: wallet.currencyPerCredit,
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
