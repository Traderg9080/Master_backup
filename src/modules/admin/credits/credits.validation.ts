import { z } from "zod";

export const adjustCreditsSchema = z.object({
  userId: z.string().trim().min(1).max(128),
  type: z.enum(["ALLOCATION", "DEDUCTION", "BONUS", "REFUND"]),
  amount: z.number().int().min(1).max(1_000_000),
  reason: z.string().trim().min(8).max(500),
  referenceId: z.string().trim().max(150).optional().default(""),
  idempotencyKey: z.string().trim().min(8).max(150)
}).strict().superRefine((value, ctx) => {
  if (value.type === "REFUND" && !value.referenceId) {
    ctx.addIssue({
      code: "custom",
      path: ["referenceId"],
      message: "The original transaction reference is required for refunds."
    });
  }
});

const nullableDate = z.union([
  z.string().datetime({ offset: true }),
  z.null()
]);

export const rewardRuleInputSchema = z.object({
  name: z.string().trim().min(2).max(160),
  kind: z.enum(["DAILY_LOGIN", "SIGNUP", "REFERRAL", "PROMOTION"]),
  credits: z.number().int().min(0).max(1_000_000),
  enabled: z.boolean(),
  cooldownHours: z.number().int().min(0).max(8760),
  maxClaimsPerUser: z.number().int().min(1).max(1_000_000).nullable(),
  startAt: nullableDate,
  endAt: nullableDate
}).strict().superRefine((value, ctx) => {
  if (value.startAt && value.endAt && new Date(value.startAt) >= new Date(value.endAt)) {
    ctx.addIssue({
      code: "custom",
      path: ["endAt"],
      message: "End date must be later than start date."
    });
  }
});

export const creditSettingsSchema = z.object({
  dailyClaimEnabled: z.boolean(),
  aiRequestCreditCost: z.number().int().min(0).max(1_000_000),
  dailyRewardCredits: z.number().int().min(0).max(1_000_000),
  dailyClaimCooldownHours: z.number().int().min(1).max(8760),
  maxWalletBalance: z.number().int().min(1).max(2_000_000_000),
  allowNegativeBalances: z.boolean()
}).strict();

export const userIdParamsSchema = z.object({
  userId: z.string().trim().min(1).max(128)
});

export const rewardRuleIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(128)
});

export type AdjustCreditsInput = z.infer<typeof adjustCreditsSchema>;
export type RewardRuleInput = z.infer<typeof rewardRuleInputSchema>;
export type CreditSettingsInput = z.infer<typeof creditSettingsSchema>;


export const walletStatusSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED"])
}).strict();

export type WalletStatusInput = z.infer<typeof walletStatusSchema>;
