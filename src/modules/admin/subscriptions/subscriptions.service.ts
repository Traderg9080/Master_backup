import { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { uploadObject, refreshStoredUrl, fetchStoredObject, getStoredObjectUrl } from "../../../services/storage.service";
import { FRONTEND_MODULES, normalizePlanModules } from "./subscriptions.catalog";
import type { z } from "zod";
import { hasSubscriberCap, normalizeSubscriberCap } from "../../../lib/plan-limits";
import type {
  approveRequestSchema,
  manualRequestSchema,
  planInputSchema,
  verifyRequestSchema
} from "./subscriptions.validation";

type PlanInput = z.infer<typeof planInputSchema>;
type ManualRequestInput = z.infer<typeof manualRequestSchema>;
type VerifyInput = z.infer<typeof verifyRequestSchema>;
type ApproveInput = z.infer<typeof approveRequestSchema>;

function apiError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function planView(plan: {
  id: string; name: string; tier: string; description: string; price: number; currency: string;
  durationDays: number; trialDays: number; credits: number; isDefaultFree: boolean; aiAnalysesPerDay: number | null;
  aiTokensPerDay: number | null; aiTokensPerMonth: number | null; aiMonthlyBudgetUsd: number | null;
  modules: string[]; features: string[];
  enabled: boolean; featured: boolean; compareAtPrice: number | null; badgeText: string | null;
  badgeColor: string | null; accentColor: string | null; ctaLabel: string | null;
  customCategory: string | null; highlightText: string | null; maxSubscribers: number | null;
  sortOrder: number; updatedAt: Date; fields: Array<{ id: string; label: string; type: string; value: string; options: string[]; showOnCard: boolean; sortOrder: number }>;
}) {
  return {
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
    features: plan.features,
    fields: plan.fields.sort((a, b) => a.sortOrder - b.sortOrder).map((field) => ({
      id: field.id,
      label: field.label,
      type: field.type,
      value: field.value,
      options: field.options,
      showOnCard: field.showOnCard
    })),
    enabled: plan.enabled,
    featured: plan.featured,
    updatedAt: plan.updatedAt.toISOString(),
    compareAtPrice: plan.compareAtPrice ?? undefined,
    badgeText: plan.badgeText ?? undefined,
    badgeColor: plan.badgeColor ?? undefined,
    accentColor: plan.accentColor ?? undefined,
    ctaLabel: plan.ctaLabel ?? undefined,
    customCategory: plan.customCategory ?? undefined,
    highlightText: plan.highlightText ?? undefined,
    maxSubscribers: plan.maxSubscribers ?? undefined,
    sortOrder: plan.sortOrder
  };
}

function requestView(request: {
  id: string; userId: string; planId: string; status: string; txid: string; paymentMethod: string;
  amount: number; currency: string; proofUrl: string | null; proofName: string | null; notes: string;
  requestedDays: number; submittedAt: Date; verifiedAt: Date | null; verifiedBy: string | null;
  approvedAt: Date | null; expiresAt: Date | null;
}) {
  return {
    ...request,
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
      module: "SUBSCRIPTIONS",
      recordKey,
      ...(metadata ? { metadata } : {})
    }
  });
}

export async function getSubscriptionConfig() {
  const now = new Date();
  await prisma.userSubscription.updateMany({
    where: { status: "ACTIVE", expiresAt: { lte: now } },
    data: { status: "EXPIRED" }
  });

  const [plans, users, requests, subscriptions] = await prisma.$transaction([
    prisma.subscriptionPlan.findMany({
      include: { fields: { orderBy: { sortOrder: "asc" } } },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }]
    }),
    prisma.user.findMany({
      select: { id: true, name: true, email: true, status: true, avatarKey: true },
      orderBy: { createdAt: "desc" },
      take: 5000
    }),
    prisma.manualSubscriptionRequest.findMany({ orderBy: { submittedAt: "desc" }, take: 5000 }),
    prisma.userSubscription.findMany({
      orderBy: { createdAt: "desc" },
      take: 10000
    })
  ]);

  return {
    plans: plans.map(planView),
    modules: FRONTEND_MODULES,
    users: await Promise.all(users.map(async ({ avatarKey, ...user }) => ({
      ...user,
      avatarUrl: avatarKey ? await getStoredObjectUrl(avatarKey).catch(() => null) : null
    }))),
    requests: await Promise.all(requests.map(async (request) => requestView({ ...request, proofUrl: await refreshStoredUrl(request.proofUrl) }))),
    subscriptions: subscriptions.map((subscription) => ({
      ...subscription,
      startAt: subscription.startAt.toISOString(),
      expiresAt: subscription.expiresAt.toISOString()
    }))
  };
}

export async function getModuleCatalog() {
  return FRONTEND_MODULES;
}

export async function savePlan(input: PlanInput, adminId: string, planId?: string) {
  const id = planId ?? input.id;
  const data = {
    name: input.name.trim(),
    tier: input.tier,
    description: input.description,
    price: input.price,
    currency: input.currency,
    durationDays: input.durationDays,
    trialDays: input.trialDays,
    credits: input.credits,
    isDefaultFree: Boolean(input.isDefaultFree),
    aiAnalysesPerDay: input.aiAnalysesPerDay ?? null,
    aiTokensPerDay: input.aiTokensPerDay ?? null,
    aiTokensPerMonth: input.aiTokensPerMonth ?? null,
    aiMonthlyBudgetUsd: input.aiMonthlyBudgetUsd ?? null,
    modules: normalizePlanModules(input.modules),
    features: input.features,
    enabled: input.enabled,
    featured: input.featured,
    compareAtPrice: input.compareAtPrice ?? null,
    badgeText: input.badgeText?.trim() || null,
    badgeColor: input.badgeColor || null,
    accentColor: input.accentColor || null,
    ctaLabel: input.ctaLabel?.trim() || null,
    customCategory: input.customCategory?.trim() || null,
    highlightText: input.highlightText?.trim() || null,
    maxSubscribers: normalizeSubscriberCap(input.maxSubscribers),
    sortOrder: input.sortOrder
  };

  return prisma.$transaction(async (tx) => {
    if (input.isDefaultFree) {
      await tx.subscriptionPlan.updateMany({
        where: { isDefaultFree: true, ...(id ? { id: { not: id } } : {}) },
        data: { isDefaultFree: false }
      });
    }
    if (id) {
      const existing = await tx.subscriptionPlan.findUnique({ where: { id } });
      if (!existing) throw apiError("Subscription plan not found.", 404);
      const updated = await tx.subscriptionPlan.update({ where: { id }, data });
      await tx.subscriptionPlanField.deleteMany({ where: { planId: id } });
      if (input.fields.length) {
        await tx.subscriptionPlanField.createMany({
          data: input.fields.map((field, index) => ({
            planId: id,
            label: field.label,
            type: field.type,
            value: field.value,
            options: field.options,
            showOnCard: field.showOnCard,
            sortOrder: index
          }))
        });
      }
      await audit(tx, adminId, "UPDATE_PLAN", id, { name: updated.name, tier: updated.tier, modules: data.modules });
      const complete = await tx.subscriptionPlan.findUniqueOrThrow({ where: { id }, include: { fields: { orderBy: { sortOrder: "asc" } } } });
      return planView(complete);
    }

    const created = await tx.subscriptionPlan.create({ data });
    if (input.fields.length) {
      await tx.subscriptionPlanField.createMany({
        data: input.fields.map((field, index) => ({
          planId: created.id,
          label: field.label,
          type: field.type,
          value: field.value,
          options: field.options,
          showOnCard: field.showOnCard,
          sortOrder: index
        }))
      });
    }
    await audit(tx, adminId, "CREATE_PLAN", created.id, { name: created.name, tier: created.tier, modules: data.modules });
    const complete = await tx.subscriptionPlan.findUniqueOrThrow({ where: { id: created.id }, include: { fields: { orderBy: { sortOrder: "asc" } } } });
    return planView(complete);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function createManualRequest(input: ManualRequestInput, proof: Express.Multer.File | undefined, adminId: string) {
  const [user, plan] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, status: true } }),
    prisma.subscriptionPlan.findUnique({ where: { id: input.planId }, select: { id: true, name: true, enabled: true } })
  ]);
  if (!user) throw apiError("User not found.", 404);
  if (user.status !== "ACTIVE") throw apiError("A subscription request cannot be created for a suspended user.", 409);
  if (!plan) throw apiError("Subscription plan not found.", 404);
  if (!plan.enabled) throw apiError("This plan is disabled. Enable it before creating a new request.", 409);

  let uploaded: Awaited<ReturnType<typeof uploadObject>> | null = null;
  if (proof) uploaded = await uploadObject(proof, "subscription-payment-proofs");

  const request = await prisma.$transaction(async (tx) => {
    const created = await tx.manualSubscriptionRequest.create({
      data: {
        userId: input.userId,
        planId: input.planId,
        txid: input.txid.trim(),
        paymentMethod: input.paymentMethod,
        amount: input.amount,
        currency: input.currency.toUpperCase(),
        notes: input.notes,
        requestedDays: input.requestedDays,
        ...(uploaded ? { proofUrl: uploaded.url, proofName: uploaded.originalName } : {})
      }
    });
    await audit(tx, adminId, "CREATE_MANUAL_REQUEST", created.id, { userId: input.userId, planId: input.planId, hasProof: Boolean(uploaded) });
    return created;
  });
  return requestView(request);
}

export async function verifyManualRequest(id: string, input: VerifyInput, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.manualSubscriptionRequest.findUnique({ where: { id } });
    if (!request) throw apiError("Subscription request not found.", 404);
    if (request.status !== "PENDING") throw apiError("Only pending requests can be verified or rejected.", 409);

    const updated = await tx.manualSubscriptionRequest.update({
      where: { id },
      data: {
        status: input.action === "VERIFY" ? "VERIFIED" : "REJECTED",
        verifiedAt: new Date(),
        verifiedBy: adminId,
        notes: input.note
      }
    });
    await audit(tx, adminId, input.action === "VERIFY" ? "VERIFY_PAYMENT" : "REJECT_PAYMENT", id, { note: input.note });
    const plan = await tx.subscriptionPlan.findUnique({ where: { id: request.planId }, select: { name: true } });
    if (input.action === "VERIFY") {
      await tx.userNotification.create({ data: {
        userId: request.userId,
        title: "Subscription payment proof verified",
        message: `Your payment proof for ${plan?.name ?? "the requested plan"} has been verified. Your plan access will be enabled after the subscription is activated.`,
        type: "SUBSCRIPTION_PAYMENT_VERIFIED",
        href: "/dashboard/subscriptions",
        senderLabel: "Trader Bridge Subscriptions",
        dedupeKey: `subscription-payment-verified:${request.id}`
      } });
    } else {
      await tx.userNotification.create({ data: {
        userId: request.userId,
        title: "Subscription request rejected",
        message: `Your payment request for ${plan?.name ?? "the selected plan"} was rejected. Admin note: ${input.note}`,
        type: "SUBSCRIPTION_REQUEST_REJECTED",
        href: "/dashboard/subscriptions",
        senderLabel: "Trader Bridge Subscriptions",
        dedupeKey: `subscription-request-rejected:${request.id}`
      } });
    }
    return requestView(updated);
  });
}

async function allocatePlanCredits(
  tx: Prisma.TransactionClient,
  args: { userId: string; adminId: string; subscriptionId: string; requestId: string; planName: string; credits: number }
): Promise<void> {
  if (args.credits <= 0) return;

  const idempotencyKey = `subscription:${args.requestId}:credits`;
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

  if (wallet.status !== "ACTIVE") throw apiError("The user's credit wallet is suspended; activate it before approving this plan.", 409);
  if (wallet.balance + args.credits > maxWalletBalance) {
    throw apiError(`Plan credits exceed the configured wallet maximum (${maxWalletBalance}). Increase the credit wallet limit or reduce this plan's credits.`, 409);
  }

  const updated = await tx.creditWallet.update({
    where: { id: wallet.id },
    data: {
      balance: { increment: args.credits },
      lifetimeEarned: { increment: args.credits }
    }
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
      reason: `Subscription plan wallet credits: ${args.planName}`,
      referenceId: args.subscriptionId,
      idempotencyKey,
      adminId: args.adminId
    }
  });
}

export async function approveManualRequest(id: string, input: ApproveInput, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.manualSubscriptionRequest.findUnique({ where: { id } });
    if (!request) throw apiError("Subscription request not found.", 404);
    if (request.status === "APPROVED") return requestView(request);
    if (request.status !== "VERIFIED") throw apiError("Only verified payment requests can be approved.", 409);

    const [plan, user] = await Promise.all([
      tx.subscriptionPlan.findUnique({ where: { id: request.planId } }),
      tx.user.findUnique({ where: { id: request.userId }, select: { id: true, status: true } })
    ]);
    if (!plan) throw apiError("The selected plan no longer exists.", 404);
    if (!user) throw apiError("User not found.", 404);
    if (user.status !== "ACTIVE") throw apiError("A suspended user cannot have a subscription activated.", 409);

    const now = new Date();
    if (hasSubscriberCap(plan.maxSubscribers)) {
      const activeSubscribers = await tx.userSubscription.count({
        where: { planId: plan.id, status: "ACTIVE", expiresAt: { gt: now } }
      });
      if (activeSubscribers >= plan.maxSubscribers) {
        throw apiError("This plan has reached its maximum subscriber limit.", 409);
      }
    }
    const expiresAt = new Date(now.getTime() + input.days * 24 * 60 * 60 * 1000);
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

    const updatedRequest = await tx.manualSubscriptionRequest.update({
      where: { id },
      data: { status: "APPROVED", approvedAt: now, expiresAt, requestedDays: input.days }
    });
    await tx.user.update({
      where: { id: request.userId },
      data: { planLabel: plan.name, subscriptionEndsAt: expiresAt }
    });
    await audit(tx, adminId, "APPROVE_SUBSCRIPTION", id, {
      subscriptionId: subscription.id,
      idempotencyKey: input.idempotencyKey,
      userId: request.userId,
      planId: request.planId,
      expiresAt: expiresAt.toISOString(),
      credited: plan.credits
    });
    await tx.userNotification.create({ data: {
      userId: request.userId, title: `${plan.name} subscription is active`,
      message: `Your ${plan.name} plan is now active until ${expiresAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}. Your included modules are ready to use.`,
      type: "SUBSCRIPTION_ACTIVATED", href: "/dashboard/subscriptions", senderLabel: "Trader Bridge",
      dedupeKey: `subscription-activated:${subscription.id}`
    } });
    return requestView(updatedRequest);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

type EntitlementPlan = { id: string; name: string; tier: string; subscriptionId: string; expiresAt: string };

export async function getUserEntitlements(userId: string) {
  const now = new Date();
  const subscriptions = await prisma.userSubscription.findMany({
    where: { userId, status: "ACTIVE", expiresAt: { gt: now } },
    orderBy: { startAt: "desc" },
    include: { plan: { select: { id: true, name: true, tier: true, modules: true, features: true, enabled: true } } }
  });
  if (!subscriptions.length) {
    return {
      userId,
      active: false,
      plan: null as EntitlementPlan | null,
      plans: [] as EntitlementPlan[],
      modules: [] as string[],
      features: [] as string[]
    };
  }

  const plans = subscriptions.map((subscription) => ({
    id: subscription.plan.id,
    name: subscription.plan.name,
    tier: subscription.plan.tier,
    subscriptionId: subscription.id,
    expiresAt: subscription.expiresAt.toISOString()
  }));
  const modules = [...new Set(subscriptions.flatMap((subscription) => normalizePlanModules(subscription.plan.modules)))];
  const features = [...new Set(subscriptions.flatMap((subscription) => subscription.plan.features))];

  return {
    userId,
    active: true,
    plan: plans[0] ?? null,
    plans,
    modules,
    features
  };
}

const PROOF_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", pdf: "application/pdf" };

export async function getRequestProof(id: string) {
  const request = await prisma.manualSubscriptionRequest.findUnique({
    where: { id },
    select: { proofUrl: true, proofName: true }
  });
  console.log("[proof] requested", { id, hasProofUrl: Boolean(request?.proofUrl), proofName: request?.proofName ?? null });
  if (!request) throw apiError("Subscription request not found.", 404);
  if (!request.proofUrl) throw apiError("No payment proof was uploaded for this request.", 404);
  const object = await fetchStoredObject(request.proofUrl);
  if (!object) throw apiError("The payment proof could not be read from storage.", 502);
  console.log("[proof] served", { id, type: object.contentType, bytes: object.body.length });
  const ext = (request.proofName ?? "").split(".").pop()?.toLowerCase() ?? "";
  const contentType = object.contentType.startsWith("image/") || object.contentType === "application/pdf"
    ? object.contentType
    : PROOF_TYPES[ext] ?? object.contentType;
  return { body: object.body, contentType };
}


export async function sendActiveSubscriptionReminder(
  subscriptionId: string,
  message: string,
  adminId: string,
) {
  const subscription = await prisma.userSubscription.findUnique({
    where: { id: subscriptionId },
    include: { user: { select: { id: true, name: true, email: true, status: true } } },
  });
  if (!subscription) throw apiError("Subscription record not found.", 404);
  if (subscription.status !== "ACTIVE" || subscription.expiresAt <= new Date()) {
    throw apiError("A reminder can only be sent for an active, unexpired subscription.", 409);
  }
  if (subscription.user.status !== "ACTIVE") {
    throw apiError("This user account is suspended. Activate the account before sending a reminder.", 409);
  }

  const notification = await prisma.$transaction(async (tx) => {
    const created = await tx.userNotification.create({
      data: {
        userId: subscription.userId,
        title: `Message from Trader World AI about your ${subscription.planName} plan`,
        message: message.trim(),
        type: "ADMIN_SUBSCRIPTION_REMINDER",
        href: "/dashboard/subscriptions",
        senderLabel: "Trader World AI Admin",
      },
    });
    await tx.adminAuditLog.create({
      data: {
        adminId,
        action: "SEND_SUBSCRIPTION_REMINDER",
        module: "SUBSCRIPTIONS",
        recordKey: subscription.id,
        metadata: {
          notificationId: created.id,
          userId: subscription.userId,
          planName: subscription.planName,
          expiresAt: subscription.expiresAt.toISOString(),
        },
      },
    });
    return created;
  });

  return {
    notification: { ...notification, createdAt: notification.createdAt.toISOString() },
    user: subscription.user,
    subscription: { id: subscription.id, planName: subscription.planName, expiresAt: subscription.expiresAt.toISOString() },
  };
}
