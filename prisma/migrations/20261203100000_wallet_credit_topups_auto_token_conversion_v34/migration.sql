-- V34: manual wallet-credit top-ups + Admin-controlled wallet-credit-to-AI-token conversion.
ALTER TABLE "credit_settings"
  ADD COLUMN IF NOT EXISTS "walletCreditTopupEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "walletCreditsPerTopupPack" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS "walletCreditTopupPriceInr" INTEGER NOT NULL DEFAULT 99,
  ADD COLUMN IF NOT EXISTS "walletCreditTopupInstructions" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "walletCreditAutoTokenConversionEnabled" BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS "wallet_credit_topup_requests" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "creditAmount" INTEGER NOT NULL,
  "packCount" INTEGER NOT NULL,
  "amountPaise" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "paymentMethod" TEXT NOT NULL DEFAULT 'UPI',
  "paymentReference" TEXT NOT NULL DEFAULT '',
  "notes" TEXT NOT NULL DEFAULT '',
  "proofUrl" TEXT,
  "proofName" TEXT,
  "reviewNotes" TEXT,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "wallet_credit_topup_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "wallet_credit_topup_requests_idempotencyKey_key" ON "wallet_credit_topup_requests"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "wallet_credit_topup_requests_userId_status_createdAt_idx" ON "wallet_credit_topup_requests"("userId", "status", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "wallet_credit_topup_requests_one_pending_per_user_key"
  ON "wallet_credit_topup_requests" ("userId") WHERE "status" = 'PENDING';

-- V34 supersedes separate AI-token pack purchases with manual wallet-credit purchases.
UPDATE "credit_settings" SET "aiTokenTopupEnabled" = FALSE;
