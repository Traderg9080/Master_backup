import { prisma } from "../../../lib/prisma";
import { uploadObject } from "../../../services/storage.service";
import { normalizePlanModules } from "../../admin/subscriptions/subscriptions.catalog";
import type { z } from "zod";
import { hasSubscriberCap } from "../../../lib/plan-limits";
import type { subscriptionRequestMetadataSchema } from "./user-subscriptions.validation";

type RequestMetadata = z.infer<typeof subscriptionRequestMetadataSchema>;

function apiError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

const FREE_MODULES = [
  "overview", "tool-library", "trader-passport", "watchlist", "alerts", "journal",
  "saved-analysis", "calculators", "risk-planner", "pre-trade-checklist",
  "broker-comparison", "prop-firm-comparison", "credits-usage", "subscriptions",
  "polling", "help-resources",
];

const PAID_AI_MODULES = new Set([
  "ai-assistant", "chart-strategy-ai", "account-auditor", "trading-news-ai",
  "economic-calendar", "why-market-moving", "central-bank-intelligence",
  "news-impact-analyzer", "daily-market-brief",
]);

/** Admin plan modules are translated to the user-dashboard navigation slugs. */
function toUserModules(values: string[]): string[] {
  const result = new Set<string>();
  const aliases: Record<string, string[]> = {
    "users": [],
    "trader-passports": ["trader-passport"],
    "brokers": ["broker-comparison"],
    "prop-firms": ["prop-firm-comparison"],
    "ai-tools": ["ai-assistant", "chart-strategy-ai"],
    "market-data": ["watchlist", "trading-news-ai", "economic-calendar"],
    "knowledge-base": ["tool-library"],
    "credits": ["credits-usage"],
    "subscriptions": ["subscriptions"],
    "crypto-payments": [],
    "polling": ["polling"],
    "news": ["trading-news-ai", "daily-market-brief", "news-impact-analyzer", "why-market-moving", "central-bank-intelligence"],
    "risk-calculators": ["calculators", "risk-planner", "account-auditor", "pre-trade-checklist"],
    "notifications": ["alerts", "help-resources"],
    "analytics": [],
    "security": [],
    "referrals": [],
    "leads": [],
  };
  const known = new Set([
    "ai-assistant", "tool-library", "overview", "trader-passport", "watchlist", "alerts", "journal",
    "saved-analysis", "chart-strategy-ai", "calculators", "account-auditor", "risk-planner",
    "pre-trade-checklist", "broker-comparison", "prop-firm-comparison", "trading-news-ai",
    "economic-calendar", "why-market-moving", "central-bank-intelligence", "news-impact-analyzer",
    "daily-market-brief", "credits-usage", "subscriptions", "polling", "help-resources",
  ]);

  for (const module of normalizePlanModules(values)) {
    const slug = module.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (known.has(module)) result.add(module);
    if (known.has(slug)) result.add(slug);
    for (const mapped of aliases[module] ?? aliases[slug] ?? []) result.add(mapped);
  }
  return [...result];
}

function requestSummary(request: {
  id: string; planId: string; status: string; paymentMethod: string; amount: number; currency: string;
  txid: string; notes: string; requestedDays: number; submittedAt: Date; verifiedAt: Date | null;
  approvedAt: Date | null; expiresAt: Date | null;
}) {
  return {
    id: request.id,
    planId: request.planId,
    status: request.status,
    paymentMethod: request.paymentMethod,
    amount: request.amount,
    currency: request.currency,
    txid: request.txid,
    notes: request.notes,
    requestedDays: request.requestedDays,
    submittedAt: request.submittedAt.toISOString(),
    verifiedAt: request.verifiedAt?.toISOString() ?? null,
    approvedAt: request.approvedAt?.toISOString() ?? null,
    expiresAt: request.expiresAt?.toISOString() ?? null,
  };
}

function positiveOverrides(values: Array<number | null | undefined>): number | null {
  const caps = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
  return caps.length ? Math.max(...caps) : null;
}

function combineGlobalAndPlanCap(globalCap: number, planCap: number | null): number | null {
  const global = Number.isFinite(globalCap) && globalCap > 0 ? globalCap : null;
  const plan = typeof planCap === "number" && Number.isFinite(planCap) && planCap > 0 ? planCap : null;
  if (global !== null && plan !== null) return Math.min(global, plan);
  return plan ?? global;
}

export async function getMySubscriptionAccess(userId: string) {
  const now = new Date();
  await prisma.userSubscription.updateMany({
    where: { userId, status: "ACTIVE", expiresAt: { lte: now } },
    data: { status: "EXPIRED" },
  });

  const [activeSubscriptions, freePlan, globalLimits, usedToday] = await Promise.all([
    prisma.userSubscription.findMany({
      where: { userId, status: "ACTIVE", expiresAt: { gt: now } },
      orderBy: { startAt: "desc" },
      include: {
        plan: { select: {
          id: true, name: true, tier: true, modules: true, features: true,
          aiAnalysesPerDay: true, aiTokensPerDay: true, aiTokensPerMonth: true, aiMonthlyBudgetUsd: true
        } },
      },
    }),
    prisma.subscriptionPlan.findFirst({
      where: { enabled: true, isDefaultFree: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: {
        id: true, name: true, tier: true, modules: true, features: true,
        aiAnalysesPerDay: true, aiTokensPerDay: true, aiTokensPerMonth: true, aiMonthlyBudgetUsd: true
      }
    }),
    prisma.aiLimits.findUnique({ where: { id: "default" } }),
    prisma.aiUsageLog.count({ where: { userId, createdAt: { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) } } })
  ]);

  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const resetsAt = new Date(dayStart.getTime() + 86_400_000).toISOString();
  const globalRequestsPerDay = globalLimits?.requestsPerUserDay ?? 50;
  const globalTokensPerDay = globalLimits?.tokensPerUserDay ?? 100_000;
  const globalTokensPerMonth = globalLimits?.tokensPerUserMonth ?? 2_000_000;

  if (!activeSubscriptions.length) {
    // Core non-AI tools are included in Free. Admin-configured Free modules may
    // add other non-AI entries, but can never accidentally grant paid AI modules.
    const configuredFreeModules = freePlan ? toUserModules(freePlan.modules) : [];
    const freeModules = [...new Set([
      ...FREE_MODULES,
      ...configuredFreeModules.filter((module) => !PAID_AI_MODULES.has(module)),
    ])];
    const freeDaily = freePlan?.aiAnalysesPerDay ?? 2;
    const dailyLimit = combineGlobalAndPlanCap(globalRequestsPerDay, freeDaily);
    return {
      hasActiveSubscription: false,
      planId: freePlan?.id ?? null,
      planName: freePlan?.name ?? "Free",
      tier: freePlan?.tier ?? "STARTER",
      expiresAt: null,
      modules: freeModules,
      features: freePlan?.features ?? [],
      isDefaultFree: true,
      aiAnalysesPerDay: dailyLimit,
      aiTokensPerDay: combineGlobalAndPlanCap(globalTokensPerDay, freePlan?.aiTokensPerDay ?? null),
      aiTokensPerMonth: combineGlobalAndPlanCap(globalTokensPerMonth, freePlan?.aiTokensPerMonth ?? null),
      aiMonthlyBudgetUsd: freePlan?.aiMonthlyBudgetUsd ?? null,
      aiUsage: { limit: dailyLimit, used: usedToday, remaining: dailyLimit === null ? null : Math.max(0, dailyLimit - usedToday), resetsAt },
      activePlans: [],
    };
  }

  const primary = activeSubscriptions[0];
  // If a user has an add-on plus a base plan, use the most generous explicit
  // per-plan allowance. Global AI Tool Management limits still cap the result.
  const dailyOverride = positiveOverrides(activeSubscriptions.map((s) => s.plan.aiAnalysesPerDay));
  const tokensDayOverride = positiveOverrides(activeSubscriptions.map((s) => s.plan.aiTokensPerDay));
  const tokensMonthOverride = positiveOverrides(activeSubscriptions.map((s) => s.plan.aiTokensPerMonth));
  const monthlyBudgetOverride = positiveOverrides(activeSubscriptions.map((s) => s.plan.aiMonthlyBudgetUsd));
  const dailyLimit = combineGlobalAndPlanCap(globalRequestsPerDay, dailyOverride);
  return {
    hasActiveSubscription: true,
    planId: primary.plan.id,
    planName: primary.plan.name,
    tier: primary.plan.tier,
    expiresAt: primary.expiresAt.toISOString(),
    modules: [...new Set(activeSubscriptions.flatMap((subscription) => toUserModules(subscription.plan.modules)))],
    features: [...new Set(activeSubscriptions.flatMap((subscription) => subscription.plan.features))],
    isDefaultFree: false,
    aiAnalysesPerDay: dailyLimit,
    aiTokensPerDay: combineGlobalAndPlanCap(globalTokensPerDay, tokensDayOverride),
    aiTokensPerMonth: combineGlobalAndPlanCap(globalTokensPerMonth, tokensMonthOverride),
    aiMonthlyBudgetUsd: monthlyBudgetOverride,
    aiUsage: { limit: dailyLimit, used: usedToday, remaining: dailyLimit === null ? null : Math.max(0, dailyLimit - usedToday), resetsAt },
    activePlans: activeSubscriptions.map((subscription) => ({
      id: subscription.plan.id,
      name: subscription.plan.name,
      subscriptionId: subscription.id,
      expiresAt: subscription.expiresAt.toISOString(),
    })),
  };
}

export async function getMySubscriptionCenter(userId: string) {
  const now = new Date();
  const [plans, wallets, requests, access] = await Promise.all([
    prisma.subscriptionPlan.findMany({
      where: { enabled: true },
      include: { fields: { orderBy: { sortOrder: "asc" } } },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
    prisma.cryptoWallet.findMany({
      where: { enabled: true },
      select: { id: true, name: true, asset: true, network: true, address: true, memo: true, instructions: true, minPaymentAmount: true, minConfirmations: true, sortOrder: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
    prisma.manualSubscriptionRequest.findMany({
      where: { userId },
      orderBy: { submittedAt: "desc" },
      take: 30,
    }),
    getMySubscriptionAccess(userId),
  ]);

  return {
    plans: plans.map((plan) => ({
      id: plan.id,
      name: plan.name,
      tier: plan.tier,
      description: plan.description,
      price: plan.price,
      currency: plan.currency,
      durationDays: plan.durationDays,
      trialDays: plan.trialDays,
      credits: plan.credits,
      isDefaultFree: plan.isDefaultFree,
      aiAnalysesPerDay: plan.aiAnalysesPerDay,
      aiTokensPerDay: plan.aiTokensPerDay,
      aiTokensPerMonth: plan.aiTokensPerMonth,
      aiMonthlyBudgetUsd: plan.aiMonthlyBudgetUsd,
      modules: normalizePlanModules(plan.modules),
      userModules: toUserModules(plan.modules),
      features: plan.features,
      enabled: plan.enabled,
      featured: plan.featured,
      compareAtPrice: plan.compareAtPrice,
      badgeText: plan.badgeText,
      badgeColor: plan.badgeColor,
      accentColor: plan.accentColor,
      ctaLabel: plan.ctaLabel,
      customCategory: plan.customCategory,
      highlightText: plan.highlightText,
      maxSubscribers: hasSubscriberCap(plan.maxSubscribers) ? plan.maxSubscribers : null,
      fields: plan.fields.filter((field) => field.showOnCard).sort((a, b) => a.sortOrder - b.sortOrder).map((field) => ({
        id: field.id, label: field.label, type: field.type, value: field.value, options: field.options,
      })),
    })),
    paymentOptions: wallets,
    requests: requests.map(requestSummary),
    access,
    serverTime: now.toISOString(),
  };
}

export async function createMySubscriptionRequest(
  userId: string,
  input: RequestMetadata,
  proof?: Express.Multer.File,
) {
  const [user, plan] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true } }),
    prisma.subscriptionPlan.findUnique({ where: { id: input.planId } }),
  ]);

  if (!user) throw apiError("Your account could not be found. Please sign in again.", 404);
  if (user.status !== "ACTIVE") throw apiError("Your account is not active. Contact support before purchasing a plan.", 403);
  if (!plan || !plan.enabled) throw apiError("This plan is no longer available. Refresh the plan list and try again.", 404);
  if (plan.price <= 0) throw apiError("This plan does not require payment. Contact support to activate the free package.", 400);

  const now = new Date();
  if (hasSubscriberCap(plan.maxSubscribers)) {
    const activeSubscribers = await prisma.userSubscription.count({
      where: { planId: plan.id, status: "ACTIVE", expiresAt: { gt: now } },
    });
    if (activeSubscribers >= plan.maxSubscribers) throw apiError("This plan has reached its subscriber limit.", 409);
  }

  const existing = await prisma.manualSubscriptionRequest.findFirst({
    where: { userId, planId: plan.id, status: { in: ["PENDING", "VERIFIED"] } },
    select: { id: true },
  });
  if (existing) throw apiError("You already have a payment request awaiting review for this plan.", 409);

  let uploaded: Awaited<ReturnType<typeof uploadObject>> | null = null;
  if (proof) uploaded = await uploadObject(proof, "subscription-payment-proofs");
  console.log("[subscription-request] proof stored:", uploaded ? { key: uploaded.key, name: uploaded.originalName } : "no file attached");

  const request = await prisma.manualSubscriptionRequest.create({
    data: {
      userId,
      planId: plan.id,
      txid: input.txid.trim(),
      paymentMethod: input.paymentMethod,
      amount: plan.price,
      currency: plan.currency,
      notes: input.notes.trim(),
      requestedDays: plan.durationDays,
      ...(uploaded ? { proofUrl: uploaded.url, proofName: uploaded.originalName } : {}),
    },
  });

  return {
    ...requestSummary(request),
    planName: plan.name,
    message: "Your payment details were submitted. Your plan will activate after the admin team verifies and approves the request.",
  };
}

export async function listMySubscriptionRequests(userId: string) {
  const requests = await prisma.manualSubscriptionRequest.findMany({
    where: { userId },
    orderBy: { submittedAt: "desc" },
    take: 50,
  });
  const planIds = [...new Set(requests.map((request) => request.planId))];
  const plans = planIds.length
    ? await prisma.subscriptionPlan.findMany({ where: { id: { in: planIds } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(plans.map((plan) => [plan.id, plan.name]));
  return requests.map((request) => ({ ...requestSummary(request), planName: nameById.get(request.planId) ?? "Subscription plan" }));
}
