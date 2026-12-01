import { z } from "zod";

export const createSavedAnalysisSchema = z.object({
  title: z.string().trim().min(1).max(160),
  symbol: z.string().trim().max(40).optional().nullable(),
  market: z.string().trim().max(40).optional().nullable(),
  content: z.string().trim().min(1).max(20000)
});

export type CreateSavedAnalysisInput = z.infer<typeof createSavedAnalysisSchema>;
