import { z } from "zod";

const planFieldSchema = z.object({
  id: z.string().max(100).optional(),
  label: z.string().trim().min(1).max(120),
  type: z.enum(["TEXT", "NUMBER", "BOOLEAN", "SELECT"]),
  value: z.string().max(2000).default(""),
  options: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  showOnCard: z.boolean().default(false)
});

export const planInputSchema = z.object({
  id: z.string().trim().max(100).optional(),
  name: z.string().trim().min(2).max(120),
  tier: z.enum(["STARTER", "TRADER_PRO", "ELITE", "ULTIMATE", "MODULE", "CUSTOM"]),
  description: z.string().max(2000).default(""),
  price: z.number().finite().min(0).max(1_000_000_000),
  currency: z.enum(["INR", "USD"]),
  durationDays: z.number().int().min(1).max(3650),
  trialDays: z.number().int().min(0).max(365).default(0),
  credits: z.number().int().min(0).max(100_000_000).default(0),
  isDefaultFree: z.boolean().default(false),
  aiAnalysesPerDay: z.number().int().min(1).max(10_000_000).nullable().optional(),
  aiTokensPerDay: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
  aiTokensPerMonth: z.number().int().min(1).max(10_000_000_000).nullable().optional(),
  aiMonthlyBudgetUsd: z.number().finite().min(0.01).max(1_000_000_000).nullable().optional(),
  modules: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  features: z.array(z.string().trim().min(1).max(300)).max(100).default([]),
  fields: z.array(planFieldSchema).max(100).default([]),
  enabled: z.boolean().default(false),
  featured: z.boolean().default(false),
  compareAtPrice: z.number().finite().min(0).max(1_000_000_000).nullable().optional(),
  badgeText: z.string().max(80).nullable().optional(),
  badgeColor: z.string().max(32).nullable().optional(),
  accentColor: z.string().max(32).nullable().optional(),
  ctaLabel: z.string().max(80).nullable().optional(),
  customCategory: z.string().max(120).nullable().optional(),
  highlightText: z.string().max(200).nullable().optional(),
  maxSubscribers: z.number().int().min(0).max(100_000_000).nullable().optional(),
  sortOrder: z.number().int().min(-100_000).max(100_000).default(0)
}).superRefine((plan, ctx) => {
  if (plan.isDefaultFree && (plan.price !== 0 || plan.aiAnalysesPerDay !== 2 || !plan.enabled)) {
    ctx.addIssue({ code: "custom", path: ["isDefaultFree"], message: "The default Free plan must be enabled, cost 0 and allow exactly 2 AI analyses per day." });
  }
});

export const planIdParamsSchema = z.object({ id: z.string().trim().min(1).max(100) });
export const userIdParamsSchema = z.object({ userId: z.string().trim().min(1).max(100) });

export const manualRequestSchema = z.object({
  userId: z.string().trim().min(1).max(100),
  planId: z.string().trim().min(1).max(100),
  txid: z.string().trim().min(3).max(300),
  paymentMethod: z.enum(["CRYPTO", "BANK", "UPI", "OTHER"]),
  amount: z.number().finite().min(0).max(1_000_000_000),
  currency: z.string().trim().min(1).max(10),
  notes: z.string().max(3000).default(""),
  requestedDays: z.number().int().min(1).max(3650)
});

export const verifyRequestSchema = z.object({
  action: z.enum(["VERIFY", "REJECT"]),
  note: z.string().trim().min(8).max(3000)
});

export const approveRequestSchema = z.object({
  days: z.number().int().min(1).max(3650),
  idempotencyKey: z.string().trim().min(8).max(200)
});
