CREATE TABLE "user_saved_analyses" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "symbol" VARCHAR(40),
    "market" VARCHAR(40),
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "user_saved_analyses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "user_saved_analyses_userId_createdAt_idx"
ON "user_saved_analyses"("userId", "createdAt");

ALTER TABLE "user_saved_analyses"
ADD CONSTRAINT "user_saved_analyses_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
