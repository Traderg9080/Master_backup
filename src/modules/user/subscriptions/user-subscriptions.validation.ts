import { z } from "zod";

export const subscriptionRequestMetadataSchema = z.object({
  planId: z.string().trim().min(1).max(100),
  paymentMethod: z.enum(["CRYPTO", "BANK", "UPI", "OTHER"]),
  txid: z.string().trim().min(3).max(300),
  notes: z.string().max(3000).default(""),
  hasProof: z.boolean().optional(),
});

export const userSubscriptionRequestParamsSchema = z.object({
  id: z.string().trim().min(1).max(100),
});


export const walletPurchaseSchema = z.object({
  planId: z.string().trim().min(1).max(100),
  idempotencyKey: z.string().trim().min(8).max(160),
}).strict();
