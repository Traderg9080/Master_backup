CREATE TYPE "PriceAlertDirection" AS ENUM ('ABOVE', 'BELOW');

CREATE TABLE "user_price_alerts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "instrumentId" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT,
    "targetPrice" DOUBLE PRECISION NOT NULL,
    "targetCurrency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "direction" "PriceAlertDirection",
    "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "triggeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_price_alerts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "user_price_alerts_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "user_price_alerts_userId_isActive_createdAt_idx"
  ON "user_price_alerts"("userId", "isActive", "createdAt");

CREATE INDEX "user_price_alerts_instrumentId_idx"
  ON "user_price_alerts"("instrumentId");
