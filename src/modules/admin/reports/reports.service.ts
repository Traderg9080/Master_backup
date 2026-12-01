import { prisma } from "../../../lib/prisma";

type Period = { from: Date; to: Date };
const round2 = (value: number) => Number((Number.isFinite(value) ? value : 0).toFixed(2));
const asNumber = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const normalizedCurrency = (value: unknown): string =>
  typeof value === "string" && /^[A-Za-z]{3}$/.test(value.trim())
    ? value.trim().toUpperCase()
    : "INR";
const monthKey = (date: Date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
const monthDate = (key: string) => new Date(`${key}T00:00:00.000Z`);
const addMonth = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
const inPeriod = (date: Date, period: Period) => date >= period.from && date <= period.to;
const monthKeys = (from: Date, to: Date) => {
  const result: string[] = [];
  let cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  const last = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  while (cursor <= last) {
    result.push(monthKey(cursor));
    cursor = addMonth(cursor);
  }
  return result;
};

export async function getReports(period: Period) {
  const { from, to } = period;
  const keys = monthKeys(from, to);
  const endExclusive = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate() + 1));
  const now = new Date();

  const [users, manualRequests, cryptoRequests, subscriptions, aiLogs, creditTransactions, plans, allSubscriptions] = await Promise.all([
    prisma.user.findMany({
      where: { createdAt: { lt: endExclusive } },
      select: { createdAt: true, lastActiveAt: true, status: true }
    }),
    prisma.manualSubscriptionRequest.findMany({
      where: { status: "APPROVED", approvedAt: { gte: from, lte: to } },
      select: {
        id: true,
        planId: true,
        amount: true,
        currency: true,
        approvedAt: true,
        plan: { select: { name: true, price: true, currency: true } }
      }
    }),
    prisma.cryptoPaymentRequest.findMany({
      where: { status: "APPROVED", approvedAt: { gte: from, lte: to } },
      select: {
        id: true,
        planId: true,
        approvedAt: true,
        plan: { select: { price: true, currency: true } }
      }
    }),
    prisma.userSubscription.findMany({
      where: { createdAt: { gte: from, lte: to } },
      select: { id: true, planId: true, planName: true, status: true, createdAt: true, expiresAt: true }
    }),
    prisma.aiUsageLog.findMany({
      where: { createdAt: { gte: from, lte: to } },
      select: { providerId: true, requestCount: true, inputTokens: true, outputTokens: true, estimatedCostUsd: true, createdAt: true, provider: { select: { name: true } } }
    }),
    prisma.creditTransaction.findMany({
      where: { createdAt: { gte: from, lte: to } },
      select: { type: true, amount: true, createdAt: true }
    }),
    prisma.subscriptionPlan.findMany({
      select: { id: true, name: true, price: true, currency: true }
    }),
    prisma.userSubscription.findMany({
      select: {
        id: true,
        planId: true,
        status: true,
        expiresAt: true,
        createdAt: true,
        updatedAt: true,
        plan: { select: { price: true, currency: true, name: true } }
      }
    })
  ]);

  // Revenue is based on approved payment records, not subscription-row count.
  // Manual requests use the recorded paid amount when present; otherwise use
  // the plan's configured price. Crypto receivedAmount is a coin quantity, so
  // crypto subscription revenue uses the associated fiat plan price.
  const approvedRevenueRows: Array<{ planId: string; date: Date; amount: number; currency: string }> = [];

  for (const request of manualRequests) {
    if (!request.approvedAt) continue;
    const paidAmount = asNumber(request.amount);
    const planPrice = asNumber(request.plan.price);
    approvedRevenueRows.push({
      planId: request.planId,
      date: request.approvedAt,
      amount: paidAmount > 0 ? paidAmount : planPrice,
      currency: normalizedCurrency(request.currency || request.plan.currency)
    });
  }

  for (const request of cryptoRequests) {
    if (!request.approvedAt) continue;
    approvedRevenueRows.push({
      planId: request.planId,
      date: request.approvedAt,
      amount: asNumber(request.plan.price),
      currency: normalizedCurrency(request.plan.currency)
    });
  }

  // Never add unlike currencies together. If the period contains one currency,
  // report it. If it contains multiple currencies, prefer INR when present;
  // otherwise choose the currency with the largest approved gross amount.
  const currencyTotals = new Map<string, number>();
  for (const row of approvedRevenueRows) {
    currencyTotals.set(row.currency, (currencyTotals.get(row.currency) ?? 0) + row.amount);
  }
  const currencies = [...currencyTotals.keys()];
  const reportCurrency = currencies.length <= 1
    ? (currencies[0] ?? "INR")
    : currencies.includes("INR")
      ? "INR"
      : currencies.sort((a, b) => (currencyTotals.get(b) ?? 0) - (currencyTotals.get(a) ?? 0))[0];

  const revenueByMonth = new Map(keys.map((key) => [key, { grossRevenue: 0, refunds: 0, netRevenue: 0, newPaidSubscriptions: 0 }]));
  for (const row of approvedRevenueRows) {
    if (row.currency !== reportCurrency) continue;
    const bucket = revenueByMonth.get(monthKey(row.date));
    if (!bucket) continue;
    bucket.grossRevenue += row.amount;
    bucket.netRevenue += row.amount;
    bucket.newPaidSubscriptions += 1;
  }

  const userPoints = keys.map((key) => {
    const monthStart = monthDate(key);
    const monthEnd = new Date(Math.min(addMonth(monthStart).getTime() - 1, to.getTime()));
    const newUsers = users.filter((user) => inPeriod(user.createdAt, { from: monthStart, to: monthEnd }) && inPeriod(user.createdAt, period)).length;
    const activeFrom = monthStart > from ? monthStart : from;
    const activeUsers = users.filter((user) => user.lastActiveAt && inPeriod(user.lastActiveAt, { from: activeFrom, to: monthEnd })).length;
    const totalUsers = users.filter((user) => user.createdAt <= monthEnd).length;
    return { date: key, newUsers, activeUsers, totalUsers };
  });

  const aiByMonth = new Map(keys.map((key) => [key, { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }]));
  const providerMap = new Map<string, { providerId: string; providerName: string; requests: number; tokens: number; costUsd: number }>();
  for (const log of aiLogs) {
    const bucket = aiByMonth.get(monthKey(log.createdAt));
    if (bucket) {
      bucket.requests += asNumber(log.requestCount);
      bucket.inputTokens += asNumber(log.inputTokens);
      bucket.outputTokens += asNumber(log.outputTokens);
      bucket.costUsd += asNumber(log.estimatedCostUsd);
    }
    const providerId = log.providerId ?? "unknown";
    const provider = providerMap.get(providerId) ?? {
      providerId, providerName: log.provider?.name ?? "Unknown provider", requests: 0, tokens: 0, costUsd: 0
    };
    provider.requests += asNumber(log.requestCount);
    provider.tokens += asNumber(log.inputTokens) + asNumber(log.outputTokens);
    provider.costUsd += asNumber(log.estimatedCostUsd);
    providerMap.set(providerId, provider);
  }

  const creditByMonth = new Map(keys.map((key) => [key, { allocated: 0, consumed: 0, refunded: 0, bonus: 0 }]));
  for (const transaction of creditTransactions) {
    const bucket = creditByMonth.get(monthKey(transaction.createdAt));
    if (!bucket) continue;
    const amount = Math.abs(asNumber(transaction.amount));
    if (transaction.type === "ALLOCATION") bucket.allocated += amount;
    if (transaction.type === "DEDUCTION" || transaction.type === "AI_USAGE") bucket.consumed += amount;
    if (transaction.type === "REFUND") bucket.refunded += amount;
    if (transaction.type === "BONUS" || transaction.type === "DAILY_REWARD") bucket.bonus += amount;
  }

  type PlanBreakdownRow = { planId: string; planName: string; activeSubscriptions: number; newSubscriptions: number; revenue: number; churned: number; currency: string };
  const planMap = new Map<string, PlanBreakdownRow>(plans.map((plan) => [plan.id, {
    planId: plan.id,
    planName: plan.name,
    activeSubscriptions: 0,
    newSubscriptions: 0,
    revenue: 0,
    churned: 0,
    currency: normalizedCurrency(plan.currency)
  }]));

  let activePaidSubscriptions = 0;
  for (const subscription of allSubscriptions) {
    const plan = planMap.get(subscription.planId);
    const planPrice = asNumber(subscription.plan.price);
    const isActiveAndUnexpired = subscription.status === "ACTIVE" && subscription.expiresAt > now;
    if (isActiveAndUnexpired && planPrice > 0) activePaidSubscriptions += 1;
    if (plan) {
      if (isActiveAndUnexpired) plan.activeSubscriptions += 1;
      if ((subscription.status === "CANCELLED" || subscription.status === "EXPIRED") && inPeriod(subscription.updatedAt, period)) {
        plan.churned += 1;
      }
    }
  }

  for (const subscription of subscriptions) {
    const plan = planMap.get(subscription.planId);
    if (plan) plan.newSubscriptions += 1;
  }

  for (const row of approvedRevenueRows) {
    if (row.currency !== reportCurrency) continue;
    const plan = planMap.get(row.planId);
    if (plan) plan.revenue += row.amount;
  }

  const revenue = keys.map((date) => ({ date, ...revenueByMonth.get(date)! }));
  const ai = keys.map((date) => ({ date, ...aiByMonth.get(date)! }));
  const credits = keys.map((date) => ({ date, ...creditByMonth.get(date)! }));
  const sum = (values: number[]) => values.reduce((total, value) => total + asNumber(value), 0);
  const latestUsers = userPoints[userPoints.length - 1];
  const totalGross = sum(revenue.map((point) => point.grossRevenue));
  const totalRefunds = sum(revenue.map((point) => point.refunds));
  const totalAiCost = sum(ai.map((point) => point.costUsd));
  const totalCreditsConsumed = sum(credits.map((point) => point.consumed));
  const totalCreditsAllocated = sum(credits.map((point) => point.allocated + point.bonus));

  return {
    currency: reportCurrency,
    currencyTotals: Object.fromEntries([...currencyTotals.entries()].map(([currency, amount]) => [currency, round2(amount)])),
    timezone: "Asia/Kolkata",
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
    generatedAt: new Date().toISOString(),
    kpis: {
      grossRevenue: round2(totalGross),
      netRevenue: round2(totalGross - totalRefunds),
      refunds: round2(totalRefunds),
      newUsers: sum(userPoints.map((point) => point.newUsers)),
      totalUsers: latestUsers?.totalUsers ?? users.length,
      activeUsers: latestUsers?.activeUsers ?? 0,
      // Dashboard Overview "Paid subscriptions" is a current-state KPI:
      // count active, unexpired subscriptions whose plan price is greater than zero.
      paidSubscriptions: activePaidSubscriptions,
      aiRequests: sum(ai.map((point) => point.requests)),
      aiCostUsd: round2(totalAiCost),
      creditsConsumed: totalCreditsConsumed,
      creditsAllocated: totalCreditsAllocated
    },
    revenue,
    users: userPoints,
    ai,
    credits,
    plans: [...planMap.values()].map((plan) => ({ ...plan, revenue: round2(plan.revenue) })),
    providers: [...providerMap.values()].map((provider) => ({ ...provider, costUsd: round2(provider.costUsd) }))
  };
}
