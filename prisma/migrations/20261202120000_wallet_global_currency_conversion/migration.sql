-- V31: Admin-controlled global wallet currency conversion and wallet checkout toggle.
-- Additive and safe for existing rows: wallet checkout remains enabled to preserve V30 behavior.
ALTER TABLE "credit_settings"
  ADD COLUMN IF NOT EXISTS "walletCheckoutEnabled" BOOLEAN NOT NULL DEFAULT TRUE;
