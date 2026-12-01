CREATE TABLE "user_custom_market_instruments" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "symbol" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "market" "InstrumentMarket" NOT NULL,
  "baseCurrency" TEXT NOT NULL DEFAULT '',
  "quoteCurrency" TEXT NOT NULL DEFAULT '',
  "providerId" TEXT,
  "lastPrice" DOUBLE PRECISION,
  "priceUpdatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "user_custom_market_instruments_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "user_custom_market_price_history" (
  "id" TEXT NOT NULL,
  "instrumentId" TEXT NOT NULL,
  "price" DOUBLE PRECISION NOT NULL,
  "sampledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_custom_market_price_history_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_custom_market_instruments_userId_symbol_market_key" ON "user_custom_market_instruments"("userId","symbol","market");
CREATE INDEX "user_custom_market_instruments_userId_createdAt_idx" ON "user_custom_market_instruments"("userId","createdAt");
CREATE INDEX "user_custom_market_price_history_instrumentId_sampledAt_idx" ON "user_custom_market_price_history"("instrumentId","sampledAt");
ALTER TABLE "user_custom_market_instruments" ADD CONSTRAINT "user_custom_market_instruments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_custom_market_instruments" ADD CONSTRAINT "user_custom_market_instruments_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "market_data_providers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "user_custom_market_price_history" ADD CONSTRAINT "user_custom_market_price_history_instrumentId_fkey" FOREIGN KEY ("instrumentId") REFERENCES "user_custom_market_instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
