-- Additive profile fields only. Back up the database before applying.
-- Existing user records are preserved; all new columns are nullable.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "whatsappNumber" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "career" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatarKey" TEXT;
