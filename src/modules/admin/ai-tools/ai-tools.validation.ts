import { z } from "zod";

const providerKinds = ["OpenAI", "Anthropic", "Google", "Groq", "OpenRouter", "Ollama", "Custom"] as const;

const httpUrlOrBlank = z.string().trim().max(2048).default("").refine((value) => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}, "Base URL must be a valid HTTP or HTTPS URL.");

export const providerInputSchema = z.object({
  id: z.string().trim().max(128).optional().default(""),
  name: z.string().trim().min(2).max(160),
  kind: z.enum(providerKinds),
  baseUrl: httpUrlOrBlank,
  enabled: z.boolean().default(false),
  // Write-only: blank means retain an existing encrypted key.
  apiKey: z.string().max(4096).optional().default("")
}).strip();

export const modelInputSchema = z.object({
  id: z.string().trim().max(128).optional().default(""),
  providerId: z.string().trim().min(1).max(128),
  modelId: z.string().trim().min(1).max(200),
  displayName: z.string().trim().min(1).max(160),
  enabled: z.boolean().default(false),
  contextTokens: z.number().int().min(1).max(10_000_000),
  maxOutputTokens: z.number().int().min(1).max(2_000_000),
  inputCostPerMillion: z.string().trim().max(40).default(""),
  outputCostPerMillion: z.string().trim().max(40).default(""),
  tasks: z.array(z.string().trim().min(1).max(100)).max(100).default([])
}).strip().superRefine((model, ctx) => {
  for (const field of ["inputCostPerMillion", "outputCostPerMillion"] as const) {
    const value = model[field];
    if (value && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
      ctx.addIssue({ code: "custom", path: [field], message: "Cost must be a nonnegative number." });
    }
  }
});

export const promptInputSchema = z.object({
  id: z.string().trim().max(128).optional().default(""),
  name: z.string().trim().min(2).max(160),
  purpose: z.string().trim().max(500).default(""),
  version: z.number().int().min(0).optional().default(0),
  content: z.string().trim().min(1).max(20000),
  enabled: z.boolean().default(false),
  updatedAt: z.string().optional().default("")
}).strip();

export const toolInputSchema = z.object({
  id: z.string().trim().max(128).optional().default(""),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).default(""),
  enabled: z.boolean().default(false),
  modelId: z.string().trim().min(1).max(128),
  timeoutMs: z.number().int().min(1000).max(300000).default(30000),
  maxCallsPerUserDay: z.number().int().min(0).max(1_000_000).default(10)
}).strip();

export const limitsInputSchema = z.object({
  requestsPerMinute: z.number().int().min(1).max(1_000_000),
  requestsPerUserDay: z.number().int().min(0).max(10_000_000),
  tokensPerUserDay: z.number().int().min(0).max(1_000_000_000),
  tokensPerUserMonth: z.number().int().min(0).max(10_000_000_000),
  monthlyBudgetUsd: z.number().min(0).max(1_000_000_000),
  maxConcurrentRequests: z.number().int().min(1).max(100_000)
}).strict();

export const usagePeriodSchema = z.object({
  period: z.enum(["today", "7d", "30d"]).default("today")
}).strip();

export const providerIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(128)
});

export type ProviderInput = z.infer<typeof providerInputSchema>;
export type ModelInput = z.infer<typeof modelInputSchema>;
export type PromptInput = z.infer<typeof promptInputSchema>;
export type ToolInput = z.infer<typeof toolInputSchema>;
export type LimitsInput = z.infer<typeof limitsInputSchema>;
export type UsagePeriod = z.infer<typeof usagePeriodSchema>["period"];


export const textGenerationSettingsSchema = z.object({
  enabled: z.boolean(),
  modelId: z.string().trim().max(128).optional().default(""),
  promptId: z.string().trim().max(128).optional().default("")
}).strict();

export type TextGenerationSettingsInput = z.infer<typeof textGenerationSettingsSchema>;
