import { z } from "zod";

const httpUrlOrBlank = (label: string) =>
  z.string().trim().max(2048, `${label} is too long`).default("").refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:";
    } catch {
      return false;
    }
  }, `${label} must be a valid HTTP or HTTPS URL`);

const stringList = z.array(z.string().trim().min(1).max(160)).max(100).default([]);

export const challengePlanSchema = z.object({
  id: z.string().trim().max(128).optional().default(""),
  name: z.string().trim().max(160).default(""),
  steps: z.string().trim().max(100).default("2-Step"),
  accountSize: z.string().trim().max(100).default(""),
  entryFee: z.string().trim().max(100).default(""),
  currency: z.string().trim().max(12).default("USD"),
  profitTargetPhase1: z.string().trim().max(100).default(""),
  profitTargetPhase2: z.string().trim().max(100).default(""),
  maxDailyDrawdown: z.string().trim().max(100).default(""),
  maxTotalDrawdown: z.string().trim().max(100).default(""),
  drawdownType: z.enum(["Static", "Trailing", "End-of-day", "Not specified"]).default("Not specified"),
  minimumTradingDays: z.string().trim().max(100).default(""),
  maximumTradingDays: z.string().trim().max(100).default(""),
  leverage: z.string().trim().max(100).default(""),
  profitSplit: z.string().trim().max(100).default(""),
  refundableFee: z.boolean().default(false),
  notes: z.string().trim().max(2000).default("")
}).strip();

export const propFirmInputSchema = z.object({
  id: z.string().trim().max(128).optional().default(""),
  name: z.string().trim().max(160).default(""),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).default("DRAFT"),
  isActive: z.boolean().default(false),
  website: httpUrlOrBlank("Official website"),
  referralUrl: httpUrlOrBlank("Referral URL"),
  logoUrl: z.string().trim().max(4096).default(""),
  headquarters: z.string().trim().max(180).default(""),
  foundedYear: z.string().trim().max(20).default(""),
  description: z.string().trim().max(2000).default(""),
  supportEmail: z.string().trim().email().max(254).or(z.literal("")).default(""),
  platformNames: stringList,
  markets: stringList,
  supportedCountries: stringList,
  restrictedCountries: stringList,
  payoutFrequency: z.string().trim().max(120).default(""),
  firstPayoutAfter: z.string().trim().max(120).default(""),
  payoutMethods: stringList,
  minimumPayout: z.string().trim().max(120).default(""),
  scalingPlan: z.string().trim().max(2000).default(""),
  newsTradingAllowed: z.boolean().default(false),
  overnightHoldingAllowed: z.boolean().default(false),
  weekendHoldingAllowed: z.boolean().default(false),
  eaAllowed: z.boolean().default(false),
  copyTradingAllowed: z.boolean().default(false),
  consistencyRule: z.string().trim().max(1000).default(""),
  prohibitedStrategies: z.string().trim().max(2000).default(""),
  kycRequirements: z.string().trim().max(2000).default(""),
  challengePlans: z.array(challengePlanSchema).max(100).default([]),
  bestFor: stringList,
  disclosures: z.string().trim().max(4000).default(""),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional()
}).strip().superRefine((firm, ctx) => {
  if (firm.status !== "PUBLISHED") return;

  if (firm.name.trim().length < 2) {
    ctx.addIssue({ code: "custom", path: ["name"], message: "Published firms need a name of at least 2 characters." });
  }
  if (!firm.website) {
    ctx.addIssue({ code: "custom", path: ["website"], message: "A valid official website is required before publishing." });
  }
  if (firm.challengePlans.length < 1) {
    ctx.addIssue({ code: "custom", path: ["challengePlans"], message: "Add at least one challenge plan before publishing." });
  }
  firm.challengePlans.forEach((plan, index) => {
    for (const field of ["name", "accountSize", "entryFee"] as const) {
      if (!plan[field].trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["challengePlans", index, field],
          message: `Challenge plan ${index + 1} requires ${field}.`
        });
      }
    }
  });
});

export const propFirmListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(8),
  search: z.string().trim().max(200).default(""),
  status: z.enum(["ALL", "DRAFT", "PUBLISHED", "ARCHIVED"]).default("ALL")
}).strip();

export const propFirmIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(128)
});

export const propFirmActivationSchema = z.object({
  isActive: z.boolean()
}).strict();

export type PropFirmInput = z.infer<typeof propFirmInputSchema>;
export type PropFirmListQuery = z.infer<typeof propFirmListQuerySchema>;
export type ChallengePlanInput = z.infer<typeof challengePlanSchema>;
