-- Repair/ensure the Admin-configurable AI request credit price.
-- Additive and idempotent: existing settings and wallet balances are preserved.
CREATE TABLE IF NOT EXISTS "credit_settings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "dailyClaimEnabled" BOOLEAN NOT NULL DEFAULT false,
  "dailyRewardCredits" INTEGER NOT NULL DEFAULT 0,
  "dailyClaimCooldownHours" INTEGER NOT NULL DEFAULT 24,
  "maxWalletBalance" INTEGER NOT NULL DEFAULT 100000,
  "allowNegativeBalances" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credit_settings_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "credit_settings"
  ADD COLUMN IF NOT EXISTS "aiRequestCreditCost" INTEGER NOT NULL DEFAULT 0;
