-- V33: Manual AI token top-ups reviewed by an Admin. No third-party gateway is used.
ALTER TABLE "credit_settings"
  ADD COLUMN IF NOT EXISTS "aiTokenTopupInstructions" TEXT NOT NULL DEFAULT '';

ALTER TABLE "ai_token_purchases"
  ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT NOT NULL DEFAULT 'UPI',
  ADD COLUMN IF NOT EXISTS "paymentReference" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "notes" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "proofUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "proofName" TEXT,
  ADD COLUMN IF NOT EXISTS "reviewNotes" TEXT,
  ADD COLUMN IF NOT EXISTS "reviewedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3);

-- V32 only created unconfirmed checkout orders. Do not present these as paid/manual requests.
UPDATE "ai_token_purchases" SET "status" = 'CANCELLED' WHERE "status" = 'CREATED';

-- Prevent two simultaneous manual top-up requests from being pending for the same user.
CREATE UNIQUE INDEX IF NOT EXISTS "ai_token_purchases_one_pending_per_user_key"
  ON "ai_token_purchases" ("userId")
  WHERE "status" = 'PENDING';
