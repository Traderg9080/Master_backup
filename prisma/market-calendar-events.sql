-- Additive economic-calendar event storage for ShowMyTrades sync.
-- Safe to execute more than once. Does not alter or delete existing records.

CREATE TABLE IF NOT EXISTS "market_calendar_events" (
  "id" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "calendarSourceId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "impact" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "eventAt" TIMESTAMP(3) NOT NULL,
  "forecast" TEXT NOT NULL DEFAULT '',
  "previous" TEXT NOT NULL DEFAULT '',
  "actual" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'scheduled',
  "movedFrom" TEXT NOT NULL DEFAULT '',
  "period" TEXT NOT NULL DEFAULT '',
  "confidence" TEXT NOT NULL DEFAULT '',
  "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "market_calendar_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "market_calendar_events_calendarSourceId_externalId_key"
  ON "market_calendar_events"("calendarSourceId", "externalId");
CREATE INDEX IF NOT EXISTS "market_calendar_events_eventAt_idx"
  ON "market_calendar_events"("eventAt");
CREATE INDEX IF NOT EXISTS "market_calendar_events_currency_eventAt_idx"
  ON "market_calendar_events"("currency", "eventAt");
CREATE INDEX IF NOT EXISTS "market_calendar_events_impact_eventAt_idx"
  ON "market_calendar_events"("impact", "eventAt");

DO $$ BEGIN
  ALTER TABLE "market_calendar_events"
    ADD CONSTRAINT "market_calendar_events_calendarSourceId_fkey"
    FOREIGN KEY ("calendarSourceId") REFERENCES "market_calendar_sources"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
