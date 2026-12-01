import { z } from "zod";

const httpUrlOrBlank = (label: string) =>
  z.string().trim().max(2048, `${label} is too long`).default("").refine((value) => {
    if (!value) return true;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, `${label} must be a valid HTTP or HTTPS URL`);

const stringList = z.array(z.string().trim().min(1).max(120)).max(100).default([]);

export const brokerAccountTypeSchema = z.object({
  id: z.string().trim().max(128).optional(),
  name: z.string().trim().max(120).default(""),
  minDeposit: z.string().trim().max(120).default(""),
  spreadFrom: z.string().trim().max(120).default(""),
  commissionPerLot: z.string().trim().max(120).default(""),
  leverage: z.string().trim().max(120).default(""),
  notes: z.string().trim().max(2000).default("")
}).strip();

export const brokerRegulationSchema = z.object({
  id: z.string().trim().max(128).optional(),
  authority: z.string().trim().max(160).default(""),
  jurisdiction: z.string().trim().max(160).default(""),
  licenseNumber: z.string().trim().max(160).default(""),
  legalEntity: z.string().trim().max(200).default(""),
  verificationUrl: httpUrlOrBlank("Verification URL")
}).strip();

export const brokerInputSchema = z.object({
  // Frontend sends an empty id for new records and a real id for updates.
  id: z.string().trim().max(128).optional().default(""),
  name: z.string().trim().max(160).default(""),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).default("DRAFT"),
  isActive: z.boolean().default(false),
  website: httpUrlOrBlank("Website"),
  referralUrl: httpUrlOrBlank("Referral URL"),
  logoUrl: z.string().trim().max(4096).default(""),
  headquarters: z.string().trim().max(180).default(""),
  foundedYear: z.string().trim().max(20).default(""),
  description: z.string().trim().max(10000).default(""),
  bestFor: stringList,
  markets: stringList,
  platforms: stringList,
  supportedCountries: stringList,
  restrictedCountries: stringList,
  baseCurrencies: stringList,
  depositMethods: stringList,
  withdrawalMethods: stringList,
  depositFee: z.string().trim().max(500).default(""),
  withdrawalFee: z.string().trim().max(500).default(""),
  inactivityFee: z.string().trim().max(500).default(""),
  swapFee: z.string().trim().max(500).default(""),
  executionModel: z.string().trim().max(160).default(""),
  negativeBalanceProtection: z.boolean().default(false),
  segregatedFunds: z.boolean().default(false),
  demoAccount: z.boolean().default(false),
  islamicAccount: z.boolean().default(false),
  copyTrading: z.boolean().default(false),
  accountTypes: z.array(brokerAccountTypeSchema).max(100).default([]),
  regulations: z.array(brokerRegulationSchema).max(100).default([]),
  supportChannels: stringList,
  supportHours: z.string().trim().max(300).default(""),
  kycRequirements: z.string().trim().max(2000).default(""),
  disclosures: z.string().trim().max(4000).default(""),
  // Frontend sends timestamps on edit/save; the server remains authoritative.
  createdAt: z.string().optional(),
  updatedAt: z.string().optional()
}).strip().superRefine((value, ctx) => {
  // Mirrors the frontend's publish rules: name + valid website + >= 1 account type + >= 1 regulation.
  if (value.status !== "PUBLISHED") return;

  if (value.name.trim().length < 2) {
    ctx.addIssue({ code: "custom", path: ["name"], message: "Published brokers need a name of at least 2 characters." });
  }
  if (!value.website) {
    ctx.addIssue({ code: "custom", path: ["website"], message: "Published brokers need a valid website URL." });
  }
  if (value.accountTypes.length < 1) {
    ctx.addIssue({ code: "custom", path: ["accountTypes"], message: "Add at least one account type before publishing." });
  }
  if (value.regulations.length < 1) {
    ctx.addIssue({ code: "custom", path: ["regulations"], message: "Add at least one regulation record before publishing." });
  }
});

export const brokerListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(8),
  search: z.string().trim().max(200).default(""),
  status: z.enum(["ALL", "DRAFT", "PUBLISHED", "ARCHIVED"]).default("ALL")
}).strip();

export const brokerIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(128)
});

export const brokerActivationSchema = z.object({
  isActive: z.boolean()
}).strict();

export type BrokerInput = z.infer<typeof brokerInputSchema>;
export type BrokerListQuery = z.infer<typeof brokerListQuerySchema>;
