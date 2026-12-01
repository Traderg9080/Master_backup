CREATE TABLE "user_journal_entries" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" VARCHAR(2000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "user_journal_entries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "user_journal_entries_userId_createdAt_idx"
ON "user_journal_entries"("userId", "createdAt");

ALTER TABLE "user_journal_entries"
ADD CONSTRAINT "user_journal_entries_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
