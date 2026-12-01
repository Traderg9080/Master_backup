import { prisma } from "../../../lib/prisma";

function httpError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function readAiRequestCreditCost(settings: unknown): number {
  if (!settings || typeof settings !== "object") return 0;
  const value = (settings as Record<string, unknown>).aiRequestCreditCost;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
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
  const wallet = await prisma.creditWallet.upsert({
    where: { userId },
    create: {
      userId, balance: user.credits, lifetimeEarned: Math.max(user.credits, 0),
      lifetimeSpent: 0, status: "ACTIVE"
    },
    update: {}
  });

  const dayStart = startOfUtcDay();
  const monthStart = startOfUtcMonth();
  const [dailyRequests, dailyTokens, monthlyTokens, monthlyCost, allTimeRequests, successfulRequests, failedRequests, transactions, aiRequestCreditCost, dailyLimit] = await Promise.all([
    prisma.aiUsageLog.count({ where: { userId, createdAt: { gte: dayStart } } }),
    prisma.aiUsageLog.aggregate({ where: { userId, createdAt: { gte: dayStart } }, _sum: { inputTokens: true, outputTokens: true } }),
    prisma.aiUsageLog.aggregate({ where: { userId, createdAt: { gte: monthStart } }, _sum: { inputTokens: true, outputTokens: true } }),
    prisma.aiUsageLog.aggregate({ where: { userId, createdAt: { gte: monthStart } }, _sum: { estimatedCostUsd: true } }),
    prisma.aiUsageLog.count({ where: { userId } }),
    prisma.aiUsageLog.count({ where: { userId, succeeded: true } }),
    prisma.aiUsageLog.count({ where: { userId, succeeded: false } }),
    prisma.creditTransaction.findMany({
      where: { userId }, orderBy: { createdAt: "desc" }, take: 25,
      select: { id: true, type: true, amount: true, balanceAfter: true, reason: true, referenceId: true, createdAt: true }
    }),
    prisma.creditSettings.findUnique({ where: { id: "default" } }).catch(() => null),
    getDailyAiLimit(userId)
  ]);

  const used = dailyRequests;
  return {
    wallet: {
      balance: wallet.balance,
      lifetimeEarned: wallet.lifetimeEarned,
      lifetimeSpent: wallet.lifetimeSpent,
      status: wallet.status,
      initialized: true,
      updatedAt: wallet.updatedAt.toISOString()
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
        requests: await prisma.aiUsageLog.count({ where: { userId, createdAt: { gte: monthStart } } }),
        inputTokens: monthlyTokens._sum.inputTokens ?? 0,
        outputTokens: monthlyTokens._sum.outputTokens ?? 0,
        estimatedCostUsd: monthlyCost._sum.estimatedCostUsd ?? 0
      },
      allTime: { requests: allTimeRequests, successful: successfulRequests, failed: failedRequests },
      creditCostPerRequest: readAiRequestCreditCost(aiRequestCreditCost)
    },
    transactions: transactions.map((item) => ({
      id: item.id, type: item.type, amount: item.amount, balanceAfter: item.balanceAfter,
      reason: item.reason, referenceId: item.referenceId, createdAt: item.createdAt.toISOString()
    }))
  };
}
