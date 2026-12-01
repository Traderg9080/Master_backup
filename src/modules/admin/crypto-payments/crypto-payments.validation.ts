import { z } from "zod";

const id = z.string().trim().min(1).max(128);

export const walletInputSchema = z.object({
  id: z.string().trim().max(128).optional().default(""),
  name: z.string().trim().min(2).max(120),
  asset: z.string().trim().min(2).max(24),
  network: z.string().trim().min(2).max(80),
  address: z.string().trim().min(10).max(256),
  memo: z.string().max(256).optional().default(""),
  instructions: z.string().max(1000).optional().default(""),
  enabled: z.boolean().default(false),
  minConfirmations: z.number().int().min(1).max(1_000_000),
  minPaymentAmount: z.number().finite().min(0).max(1_000_000_000),
  sortOrder: z.number().int().min(0).max(100_000).default(0)
});

export const manualRequestSchema = z.object({
  userId: id,
  planId: id,
  walletId: id,
  txid: z.string().trim().min(6).max(256),
  reportedAmount: z.number().finite().positive().max(1_000_000_000),
  reviewNotes: z.string().max(2000).optional().default("")
});

export const decisionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
  notes: z.string().trim().min(8).max(2000),
  idempotencyKey: z.string().trim().min(8).max(128)
});

export const idParamsSchema = z.object({ id });

export type WalletInput = z.infer<typeof walletInputSchema>;
export type ManualRequestInput = z.infer<typeof manualRequestSchema>;
export type DecisionInput = z.infer<typeof decisionSchema>;
