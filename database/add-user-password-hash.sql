-- Run only after taking a database backup.
-- Existing accounts receive an empty hash and cannot authenticate until they set a password.
ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "passwordHash" TEXT NOT NULL DEFAULT '';

ALTER TABLE "users"
ALTER COLUMN "passwordHash" DROP DEFAULT;
