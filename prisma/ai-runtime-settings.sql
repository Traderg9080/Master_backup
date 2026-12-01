-- Additive change only: stores which enabled AI model/prompt handles user text generation.
-- Existing providers, models, prompts, tools, users and usage logs are untouched.
CREATE TABLE IF NOT EXISTS "ai_runtime_settings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "textGenerationEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "defaultModelId" TEXT,
  "defaultPromptId" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_runtime_settings_pkey" PRIMARY KEY ("id")
);
