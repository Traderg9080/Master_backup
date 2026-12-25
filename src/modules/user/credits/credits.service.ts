import { prisma } from "../../../lib/prisma";

function httpError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function readAiRequestCreditCost(settings: unknown): number {
  if (!settings || typeof settings !== "object") return 0;
  const value = (settings as Record<string, unknown>).aiRequestCreditCost;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
function readCreditPricingMode(settings: unknown): "OFF" | "PER_REQUEST" | "PER_TOKEN" {
  if (!settings || typeof settings !== "object") return "OFF";
  const value = (settings as Record<string, unknown>).aiCreditPricingMode;
  return value === "PER_REQUEST" || value === "PER_TOKEN" ? value : "OFF";
}
function readTokensPerCredit(settings: unknown): number {
  if (!settings || typeof settings !== "object") return 100;
  const value = (settings as Record<string, unknown>).aiTokensPerCredit;
  return Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : 100;
}
function startOfUtcDay(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
function startOfUtcMonth(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}
function nextUtcDay(date = new Date()): Date {
  const next = startOfUtcDay(date);
  next.setUTCDate(next.getUTCDate() + 1);
  return next;
}
function effectiveCap(globalCap: number, planCap: number | null | undefined): number {
  const global = Number.isFinite(globalCap) && globalCap > 0 ? globalCap : 0;
  const plan = typeof planCap === "number" && Number.isFinite(planCap) && planCap > 0 ? planCap : 0;
  if (global && plan) return Math.min(global, plan);
  return plan || global;
}

async function getDailyAiLimit(userId: string): Promise<number | null> {
  const now = new Date();
  const [active, global] = await Promise.all([
    prisma.userSubscription.findMany({
      where: { userId, status: "ACTIVE", expiresAt: { gt: now } },
      select: { plan: { select: { aiAnalysesPerDay: true } } }
    }),
    prisma.aiLimits.findUnique({ where: { id: "default" }, select: { requestsPerUserDay: true } })
  ]);
  let planCap: number | null = null;
  if (active.length) {
    const values = active.map((row) => row.plan.aiAnalysesPerDay).filter((value): value is number => typeof value === "number" && value > 0);
    planCap = values.length ? Math.max(...values) : null;
  } else {
    const free = await prisma.subscriptionPlan.findFirst({
      where: { enabled: true, isDefaultFree: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: { aiAnalysesPerDay: true }
    });
    planCap = free?.aiAnalysesPerDay ?? 2;
  }
  const globalCap = global?.requestsPerUserDay ?? 50;
  const limit = effectiveCap(globalCap, planCap);
  return limit > 0 ? limit : null;
}

export async function getMyCreditsOverview(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, credits: true, status: true } });
  if (!user || user.status !== "ACTIVE") throw httpError("User account is unavailable.", 401);

  // The wallet is canonical. Seed it once from the legacy User.credits value to preserve existing balances.
  const settings = await prisma.creditSettings.findUnique({ where: { id: "default" } });
  const wallet = await prisma.creditWallet.upsert({
    where: { userId },
    create: {
      userId, balance: user.credits,
      currencyCode: settings?.walletCurrency === "USD" ? "USD" : "INR",
      currencyPerCredit: settings?.currencyPerCredit && settings.currencyPerCredit > 0 ? settings.currencyPerCredit : 1,
      lifetimeEarned: Math.max(user.credits, 0),
      lifetimeSpent: 0, status: "ACTIVE"
    },
    update: {}
  });

  const dayStart = startOfUtcDay();
  const monthStart = startOfUtcMonth();
  const [dailyRequests, dailyTokens, monthlyTokens, monthlyCost, allTimeRequests, successfulRequests, failedRequests, transactions, aiRequestCreditCost, dailyLimit, tokenWallet, extraTokensUsedToday] = await Promise.all([
    prisma.aiUsageLog.count({ where: { userId, succeeded: true, createdAt: { gte: dayStart } } }),
    prisma.aiUsageLog.aggregate({ where: { userId, succeeded: true, createdAt: { gte: dayStart } }, _sum: { inputTokens: true, outputTokens: true } }),
    prisma.aiUsageLog.aggregate({ where: { userId, succeeded: true, createdAt: { gte: monthStart } }, _sum: { inputTokens: true, outputTokens: true } }),
    prisma.aiUsageLog.aggregate({ where: { userId, succeeded: true, createdAt: { gte: monthStart } }, _sum: { estimatedCostUsd: true } }),
    prisma.aiUsageLog.count({ where: { userId } }),
    prisma.aiUsageLog.count({ where: { userId, succeeded: true } }),
    prisma.aiUsageLog.count({ where: { userId, succeeded: false } }),
    prisma.creditTransaction.findMany({
      where: { userId }, orderBy: { createdAt: "desc" }, take: 25,
      select: { id: true, type: true, amount: true, balanceAfter: true, currencyCode: true, currencyPerCredit: true, reason: true, referenceId: true, createdAt: true }
    }),
    prisma.creditSettings.findUnique({ where: { id: "default" } }).catch(() => null),
    getDailyAiLimit(userId),
    prisma.aiTokenWallet.findUnique({ where: { userId }, select: { balance: true, lifetimePurchased: true, lifetimeUsed: true } }),
    prisma.aiTokenUsage.aggregate({ where: { userId, createdAt: { gte: dayStart } }, _sum: { tokens: true } })
  ]);

  const used = dailyRequests;
  const [tokenRequests, walletCreditRequests] = await Promise.all([
    prisma.aiTokenPurchase.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.walletCreditTopupRequest.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30 })
  ]);
  return {
    wallet: {
      balance: wallet.balance,
      currencyCode: wallet.currencyCode,
      currencyPerCredit: wallet.currencyPerCredit,
      monetaryValue: wallet.balance * wallet.currencyPerCredit,
      lifetimeEarned: wallet.lifetimeEarned,
      lifetimeSpent: wallet.lifetimeSpent,
      status: wallet.status,
      initialized: true,
      updatedAt: wallet.updatedAt.toISOString()
    },
    walletCreditTopup: {
      enabled: settings?.walletCreditTopupEnabled === true,
      creditsPerPack: settings?.walletCreditsPerTopupPack ?? 100,
      priceInr: settings?.walletCreditTopupPriceInr ?? 99,
      instructions: settings?.walletCreditTopupInstructions ?? "",
      autoTokenConversionEnabled: settings?.walletCreditAutoTokenConversionEnabled === true,
      aiTokensPerCredit: readTokensPerCredit(settings),
      requests: walletCreditRequests.map((r) => ({ id: r.id, credits: r.creditAmount, packCount: r.packCount, amount: r.amountPaise / 100, currency: r.currency, status: r.status, paymentMethod: r.paymentMethod, paymentReference: r.paymentReference, proofName: r.proofName, reviewNotes: r.reviewNotes, submittedAt: r.createdAt.toISOString(), reviewedAt: r.reviewedAt?.toISOString() ?? null }))
    },
    purchasedAiTokens: {
      balance: tokenWallet?.balance ?? 0,
      lifetimePurchased: tokenWallet?.lifetimePurchased ?? 0,
      lifetimeUsed: tokenWallet?.lifetimeUsed ?? 0,
      dailyUsed: extraTokensUsedToday._sum.tokens ?? 0,
      enabled: false,
      tokensPerPack: settings?.aiTokensPerTopupPack ?? 10000,
      priceInr: settings?.aiTokenTopupPriceInr ?? 99,
      currency: "INR",
      instructions: settings?.aiTokenTopupInstructions ?? "",
      requests: tokenRequests.map((request) => ({
        id: request.id, tokens: request.tokenAmount, packCount: request.packCount,
        amount: request.amountPaise / 100, currency: request.currency, status: request.status,
        paymentMethod: request.paymentMethod, paymentReference: request.paymentReference,
        proofName: request.proofName, reviewNotes: request.reviewNotes,
        submittedAt: request.createdAt.toISOString(), reviewedAt: request.reviewedAt?.toISOString() ?? null
      }))
    },
    ai: {
      daily: {
        used,
        limit: dailyLimit,
        remaining: dailyLimit === null ? null : Math.max(0, dailyLimit - used),
        resetsAt: nextUtcDay().toISOString(),
        inputTokens: dailyTokens._sum.inputTokens ?? 0,
        outputTokens: dailyTokens._sum.outputTokens ?? 0
      },
      monthly: {
        requests: await prisma.aiUsageLog.count({ where: { userId, succeeded: true, createdAt: { gte: monthStart } } }),
        inputTokens: monthlyTokens._sum.inputTokens ?? 0,
        outputTokens: monthlyTokens._sum.outputTokens ?? 0,
        estimatedCostUsd: monthlyCost._sum.estimatedCostUsd ?? 0
      },
      allTime: { requests: allTimeRequests, successful: successfulRequests, failed: failedRequests },
      creditCostPerRequest: readAiRequestCreditCost(aiRequestCreditCost),
      creditPricingMode: readCreditPricingMode(aiRequestCreditCost),
      aiTokensPerCredit: readTokensPerCredit(aiRequestCreditCost)
    },
    transactions: transactions.map((item) => ({
      id: item.id, type: item.type, amount: item.amount, balanceAfter: item.balanceAfter,
      currencyCode: item.currencyCode, currencyPerCredit: item.currencyPerCredit,
      reason: item.reason, referenceId: item.referenceId, createdAt: item.createdAt.toISOString()
    }))
  };
}
