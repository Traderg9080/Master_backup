import { z } from "zod";

export const createPriceAlertSchema = z.object({
  instrumentId: z.string().trim().min(1).max(191),
  targetPrice: z.number().finite().positive().max(100_000_000),
  targetCurrency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()),
  direction: z.enum(["ABOVE", "BELOW"]).nullable().optional()
});

export type CreatePriceAlertInput = z.infer<typeof createPriceAlertSchema>;
