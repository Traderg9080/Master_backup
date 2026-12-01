-- Additive Marketaux news storage table. Safe to run more than once.
-- This script does not alter, drop, or reset existing tables or records.

CREATE TABLE IF NOT EXISTS "market_news_articles" (
  "id" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "newsSourceId" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "snippet" TEXT NOT NULL DEFAULT '',
  "url" TEXT NOT NULL,
  "imageUrl" TEXT NOT NULL DEFAULT '',
  "language" TEXT NOT NULL DEFAULT 'en',
  "publishedAt" TIMESTAMP(3),
  "sourceDomain" TEXT NOT NULL DEFAULT '',
  "sentimentScore" DOUBLE PRECISION,
  "entities" JSONB,
  "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "market_news_articles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "market_news_articles_newsSourceId_externalId_key"
  ON "market_news_articles"("newsSourceId", "externalId");
CREATE INDEX IF NOT EXISTS "market_news_articles_category_publishedAt_idx"
  ON "market_news_articles"("category", "publishedAt");
CREATE INDEX IF NOT EXISTS "market_news_articles_newsSourceId_publishedAt_idx"
  ON "market_news_articles"("newsSourceId", "publishedAt");
CREATE INDEX IF NOT EXISTS "market_news_articles_providerId_idx"
  ON "market_news_articles"("providerId");

DO $$ BEGIN
  ALTER TABLE "market_news_articles"
    ADD CONSTRAINT "market_news_articles_providerId_fkey"
    FOREIGN KEY ("providerId") REFERENCES "market_data_providers"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "market_news_articles"
    ADD CONSTRAINT "market_news_articles_newsSourceId_fkey"
    FOREIGN KEY ("newsSourceId") REFERENCES "market_news_sources"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
