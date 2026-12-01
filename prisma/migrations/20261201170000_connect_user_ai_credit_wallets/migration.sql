-- Make the existing credit schema available in every environment and add a configurable AI request charge.
-- Default 0 preserves all existing subscription-based AI request allowances until Admin opts into wallet billing.
DO $$ BEGIN
  CREATE TYPE "WalletStatus" AS ENUM ('ACTIVE', 'SUSPENDED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE TYPE "CreditTransactionType" AS ENUM ('ALLOCATION', 'DEDUCTION', 'BONUS', 'DAILY_REWARD', 'REFUND', 'AI_USAGE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE TYPE "RewardRuleKind" AS ENUM ('DAILY_LOGIN', 'SIGNUP', 'REFERRAL', 'PROMOTION');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
ALTER TYPE "WalletStatus" ADD VALUE IF NOT EXISTS 'ACTIVE';
ALTER TYPE "WalletStatus" ADD VALUE IF NOT EXISTS 'SUSPENDED';
ALTER TYPE "CreditTransactionType" ADD VALUE IF NOT EXISTS 'ALLOCATION';
ALTER TYPE "CreditTransactionType" ADD VALUE IF NOT EXISTS 'DEDUCTION';
ALTER TYPE "CreditTransactionType" ADD VALUE IF NOT EXISTS 'BONUS';
ALTER TYPE "CreditTransactionType" ADD VALUE IF NOT EXISTS 'DAILY_REWARD';
ALTER TYPE "CreditTransactionType" ADD VALUE IF NOT EXISTS 'REFUND';
ALTER TYPE "CreditTransactionType" ADD VALUE IF NOT EXISTS 'AI_USAGE';
ALTER TYPE "RewardRuleKind" ADD VALUE IF NOT EXISTS 'DAILY_LOGIN';
ALTER TYPE "RewardRuleKind" ADD VALUE IF NOT EXISTS 'SIGNUP';
ALTER TYPE "RewardRuleKind" ADD VALUE IF NOT EXISTS 'REFERRAL';
ALTER TYPE "RewardRuleKind" ADD VALUE IF NOT EXISTS 'PROMOTION';

CREATE TABLE IF NOT EXISTS "credit_settings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "dailyClaimEnabled" BOOLEAN NOT NULL DEFAULT false,
  "aiRequestCreditCost" INTEGER NOT NULL DEFAULT 0,
  "dailyRewardCredits" INTEGER NOT NULL DEFAULT 0,
  "dailyClaimCooldownHours" INTEGER NOT NULL DEFAULT 24,
  "maxWalletBalance" INTEGER NOT NULL DEFAULT 100000,
  "allowNegativeBalances" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credit_settings_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "credit_settings" ADD COLUMN IF NOT EXISTS "aiRequestCreditCost" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "credit_wallets" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "lifetimeEarned" INTEGER NOT NULL DEFAULT 0,
  "lifetimeSpent" INTEGER NOT NULL DEFAULT 0,
  "status" "WalletStatus" NOT NULL DEFAULT 'ACTIVE',
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credit_wallets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "credit_wallets_userId_key" ON "credit_wallets"("userId");
CREATE INDEX IF NOT EXISTS "credit_wallets_status_balance_idx" ON "credit_wallets"("status", "balance");
DO $$ BEGIN
  ALTER TABLE "credit_wallets" ADD CONSTRAINT "credit_wallets_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "credit_transactions" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" "CreditTransactionType" NOT NULL,
  "amount" INTEGER NOT NULL,
  "balanceAfter" INTEGER NOT NULL,
  "reason" TEXT NOT NULL DEFAULT '',
  "referenceId" TEXT,
  "idempotencyKey" TEXT,
  "adminId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credit_transactions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "credit_transactions_idempotencyKey_key" ON "credit_transactions"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "credit_transactions_userId_createdAt_idx" ON "credit_transactions"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "credit_transactions_type_createdAt_idx" ON "credit_transactions"("type", "createdAt");
CREATE INDEX IF NOT EXISTS "credit_transactions_referenceId_idx" ON "credit_transactions"("referenceId");
DO $$ BEGIN
  ALTER TABLE "credit_transactions" ADD CONSTRAINT "credit_transactions_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "credit_reward_rules" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" "RewardRuleKind" NOT NULL,
  "credits" INTEGER NOT NULL DEFAULT 0,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "cooldownHours" INTEGER NOT NULL DEFAULT 24,
  "maxClaimsPerUser" INTEGER,
  "startAt" TIMESTAMP(3),
  "endAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "credit_reward_rules_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "credit_reward_rules_enabled_kind_idx" ON "credit_reward_rules"("enabled", "kind");
