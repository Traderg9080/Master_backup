CREATE TABLE "user_market_watchlists" (
    "userId" TEXT NOT NULL,
    "instrumentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_market_watchlists_pkey" PRIMARY KEY ("userId", "instrumentId"),
    CONSTRAINT "user_market_watchlists_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "user_market_watchlists_instrumentId_fkey"
      FOREIGN KEY ("instrumentId") REFERENCES "market_instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "user_market_watchlists_userId_createdAt_idx"
  ON "user_market_watchlists"("userId", "createdAt");
