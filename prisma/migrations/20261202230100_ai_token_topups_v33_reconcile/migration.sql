-- V32 foundation: purchased AI token wallet tables and Admin pack pricing; V33 switches order processing to manual review.
ALTER TABLE "credit_settings"
  ADD COLUMN IF NOT EXISTS "aiTokenTopupEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "aiTokensPerTopupPack" INTEGER NOT NULL DEFAULT 10000,
  ADD COLUMN IF NOT EXISTS "aiTokenTopupPriceInr" INTEGER NOT NULL DEFAULT 99;

CREATE TABLE IF NOT EXISTS "ai_token_wallets" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "lifetimePurchased" INTEGER NOT NULL DEFAULT 0,
  "lifetimeUsed" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_token_wallets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ai_token_wallets_userId_key" ON "ai_token_wallets"("userId");

CREATE TABLE IF NOT EXISTS "ai_token_purchases" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "paymentId" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "tokenAmount" INTEGER NOT NULL,
  "packCount" INTEGER NOT NULL,
  "amountPaise" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "status" TEXT NOT NULL DEFAULT 'CREATED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paidAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_token_purchases_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ai_token_purchases_orderId_key" ON "ai_token_purchases"("orderId");
CREATE UNIQUE INDEX IF NOT EXISTS "ai_token_purchases_paymentId_key" ON "ai_token_purchases"("paymentId");
CREATE UNIQUE INDEX IF NOT EXISTS "ai_token_purchases_idempotencyKey_key" ON "ai_token_purchases"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "ai_token_purchases_userId_status_createdAt_idx" ON "ai_token_purchases"("userId", "status", "createdAt");

CREATE TABLE IF NOT EXISTS "ai_token_usages" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "tokens" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_token_usages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ai_token_usages_requestId_key" ON "ai_token_usages"("requestId");
CREATE INDEX IF NOT EXISTS "ai_token_usages_userId_createdAt_idx" ON "ai_token_usages"("userId", "createdAt");
