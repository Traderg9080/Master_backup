import { z } from "zod";

const providerCategory = z.enum(["PRICES", "NEWS", "CALENDAR", "MULTI"]);
const marketKind = z.enum(["FOREX", "CRYPTO", "STOCKS", "INDICES", "COMMODITIES", "FUTURES"]);

const httpUrlOrBlank = (label: string) =>
  z.string().trim().max(2048).default("").refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }, `${label} must be a valid HTTP or HTTPS URL.`);

const idInput = z.string().trim().max(128).optional().default("");
const nameInput = z.string().trim().min(1).max(180);
const enabledInput = z.boolean().default(false);

export const providerInputSchema = z.object({
  id: idInput,
  name: nameInput,
  category: providerCategory,
  vendor: z.string().trim().min(1).max(120).default("Custom"),
  baseUrl: httpUrlOrBlank("Base API URL"),
  enabled: enabledInput,
  apiKey: z.string().trim().max(4096).optional().default(""),
  rateLimitPerMinute: z.number().int().min(1).max(100000).default(60),
  refreshSeconds: z.number().int().min(1).max(86400).default(60),
  priority: z.number().int().min(1).max(100000).default(1)
}).strip();

export const instrumentInputSchema = z.object({
  id: idInput,
  symbol: z.string().trim().min(1).max(80).transform((v) => v.toUpperCase()),
  name: nameInput,
  market: marketKind,
  baseCurrency: z.string().trim().max(16).default(""),
  quoteCurrency: z.string().trim().max(16).default(""),
  providerId: z.string().trim().min(1).max(128),
  enabled: enabledInput,
  priceDecimals: z.number().int().min(0).max(12).default(5),
  refreshSeconds: z.number().int().min(1).max(86400).default(30)
}).strip();

export const newsSourceInputSchema = z.object({
  id: idInput,
  name: nameInput,
  providerId: z.string().trim().min(1).max(128),
  category: z.string().trim().min(1).max(120).default("Markets"),
  language: z.string().trim().min(2).max(16).default("en"),
  region: z.string().trim().min(1).max(100).default("Global"),
  feedUrl: httpUrlOrBlank("Feed URL"),
  enabled: enabledInput,
  refreshMinutes: z.number().int().min(1).max(10080).default(15)
}).strip();

export const calendarSourceInputSchema = z.object({
  id: idInput,
  name: nameInput,
  providerId: z.string().trim().min(1).max(128),
  countries: z.array(z.string().trim().min(2).max(8).transform((v) => v.toUpperCase())).max(100).default([]),
  impactLevels: z.array(z.string().trim().min(2).max(20).transform((v) => v.toUpperCase())).max(20).default(["HIGH", "MEDIUM"]),
  timezone: z.string().trim().min(1).max(100).default("UTC"),
  enabled: enabledInput,
  refreshMinutes: z.number().int().min(1).max(10080).default(60)
}).strip().superRefine((source, ctx) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: source.timezone });
  } catch {
    ctx.addIssue({ code: "custom", path: ["timezone"], message: "Timezone must be a valid IANA timezone." });
  }
});

export const assetSearchQuerySchema = z.object({
  providerId: z.string().trim().min(1).max(128),
  market: marketKind,
  mode: z.enum(["single", "base", "quote"]).default("single"),
  q: z.string().trim().max(64).default(""),
  base: z.string().trim().max(32).default(""),
  limit: z.coerce.number().int().min(1).max(50).default(25)
});

export const pairResolveQuerySchema = z.object({
  providerId: z.string().trim().min(1).max(128),
  market: marketKind,
  base: z.string().trim().min(1).max(32),
  quote: z.string().trim().min(1).max(32)
});

export const marketIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(128)
});

export const marketKindParamsSchema = z.object({
  kind: z.enum(["providers", "instruments", "news-sources", "calendar-sources"]),
  id: z.string().trim().min(1).max(128)
});

export const syncKindParamsSchema = z.object({
  kind: z.enum(["prices", "news", "calendar"])
});

export type ProviderInput = z.infer<typeof providerInputSchema>;
export type InstrumentInput = z.infer<typeof instrumentInputSchema>;
export type NewsSourceInput = z.infer<typeof newsSourceInputSchema>;
export type CalendarSourceInput = z.infer<typeof calendarSourceInputSchema>;
export type MarketKind = "providers" | "instruments" | "news-sources" | "calendar-sources";
export type SyncKind = "prices" | "news" | "calendar";
