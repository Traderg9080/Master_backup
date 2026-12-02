-- Admin-controlled wallet denomination, credit-to-token conversion and wallet subscription checkout.
-- Safe additive migration: existing balances remain unchanged and existing wallets retain INR/1.0 defaults.
ALTER TABLE "credit_settings"
  ADD COLUMN IF NOT EXISTS "aiRequestCreditCost" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "walletCurrency" TEXT NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS "currencyPerCredit" DOUBLE PRECISION NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "usdToInrRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "aiCreditPricingMode" TEXT NOT NULL DEFAULT 'OFF',
  ADD COLUMN IF NOT EXISTS "aiTokensPerCredit" INTEGER NOT NULL DEFAULT 100;

ALTER TABLE "credit_wallets"
  ADD COLUMN IF NOT EXISTS "currencyCode" TEXT NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS "currencyPerCredit" DOUBLE PRECISION NOT NULL DEFAULT 1;

ALTER TABLE "credit_transactions"
  ADD COLUMN IF NOT EXISTS "currencyCode" TEXT,
  ADD COLUMN IF NOT EXISTS "currencyPerCredit" DOUBLE PRECISION;

ALTER TYPE "SubscriptionSource" ADD VALUE IF NOT EXISTS 'WALLET';
