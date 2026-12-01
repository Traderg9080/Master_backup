import { Prisma, type AiProviderKind } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import type {
  LimitsInput,
  ModelInput,
  PromptInput,
  ProviderInput,
  ToolInput,
  UsagePeriod,
  TextGenerationSettingsInput
} from "./ai-tools.validation";
import { encryptProviderApiKey } from "./ai-provider-crypto.service";

const providerKinds: Record<ProviderInput["kind"], AiProviderKind> = {
  OpenAI: "OPENAI",
  Anthropic: "ANTHROPIC",
  Google: "GOOGLE",
  Groq: "GROQ",
  OpenRouter: "OPENROUTER",
  Ollama: "OLLAMA",
  Custom: "CUSTOM"
};

const providerKindLabels: Record<AiProviderKind, ProviderInput["kind"]> = {
  OPENAI: "OpenAI",
  ANTHROPIC: "Anthropic",
  GOOGLE: "Google",
  GROQ: "Groq",
  OPENROUTER: "OpenRouter",
  OLLAMA: "Ollama",
  CUSTOM: "Custom"
};

const defaultLimits: LimitsInput = {
  requestsPerMinute: 20,
  requestsPerUserDay: 50,
  tokensPerUserDay: 100000,
  tokensPerUserMonth: 2000000,
  monthlyBudgetUsd: 100,
  maxConcurrentRequests: 3
};

function iso(date: Date): string {
  return date.toISOString();
}

function toProviderView(provider: {
  id: string;
  name: string;
  kind: AiProviderKind;
  baseUrl: string;
  enabled: boolean;
  apiKeyCiphertext: string | null;
  updatedAt: Date;
}) {
  return {
    id: provider.id,
    name: provider.name,
    kind: providerKindLabels[provider.kind],
    baseUrl: provider.baseUrl,
    enabled: provider.enabled,
    apiKeyConfigured: Boolean(provider.apiKeyCiphertext),
    updatedAt: iso(provider.updatedAt)
  };
}

function toModelView(model: {
  id: string;
  providerId: string;
  modelId: string;
  displayName: string;
  enabled: boolean;
  contextTokens: number;
  maxOutputTokens: number;
  inputCostPerMillion: string;
  outputCostPerMillion: string;
  tasks: string[];
}) {
  return { ...model };
}

function toPromptView(prompt: {
  id: string;
  name: string;
  purpose: string;
  version: number;
  content: string;
  enabled: boolean;
  updatedAt: Date;
}) {
  return { ...prompt, updatedAt: iso(prompt.updatedAt) };
}

function toToolView(tool: {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  modelId: string | null;
  timeoutMs: number;
  maxCallsPerUserDay: number;
}) {
  return { ...tool, modelId: tool.modelId ?? "" };
}

async function audit(
  tx: Prisma.TransactionClient,
  adminId: string,
  action: string,
  recordKey: string,
  metadata?: Prisma.InputJsonValue
): Promise<void> {
  await tx.adminAuditLog.create({
    data: {
      adminId,
      action,
      module: "AI_TOOLS",
      recordKey,
      ...(metadata ? { metadata } : {})
    }
  });
}

function todayStart(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function getAiConfig() {
  const [providers, models, prompts, tools, savedLimits, usage, runtimeSettings] = await Promise.all([
    prisma.aiProvider.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.aiModel.findMany({ orderBy: { displayName: "asc" } }),
    prisma.aiPrompt.findMany({ orderBy: [{ name: "asc" }, { version: "desc" }] }),
    prisma.aiTool.findMany({ orderBy: { name: "asc" } }),
    prisma.aiLimits.findUnique({ where: { id: "default" } }),
    getTodayUsageSummary(),
    prisma.aiRuntimeSettings.findUnique({ where: { id: "default" } })
  ]);

  return {
    providers: providers.map(toProviderView),
    models: models.map(toModelView),
    prompts: prompts.map(toPromptView),
    tools: tools.map(toToolView),
    textGeneration: runtimeSettings ? {
      enabled: runtimeSettings.textGenerationEnabled,
      modelId: runtimeSettings.defaultModelId ?? "",
      promptId: runtimeSettings.defaultPromptId ?? ""
    } : { enabled: false, modelId: "", promptId: "" },
    limits: savedLimits ? {
      requestsPerMinute: savedLimits.requestsPerMinute,
      requestsPerUserDay: savedLimits.requestsPerUserDay,
      tokensPerUserDay: savedLimits.tokensPerUserDay,
      tokensPerUserMonth: savedLimits.tokensPerUserMonth,
      monthlyBudgetUsd: savedLimits.monthlyBudgetUsd,
      maxConcurrentRequests: savedLimits.maxConcurrentRequests
    } : defaultLimits,
    usage
  };
}

export async function saveProvider(input: ProviderInput, adminId: string) {
  const data: Prisma.AiProviderUncheckedCreateInput = {
    name: input.name,
    kind: providerKinds[input.kind],
    baseUrl: input.baseUrl,
    enabled: input.enabled
  };

  // Blank key on edit means preserve the current encrypted value.
  if (input.apiKey?.trim()) {
    data.apiKeyCiphertext = encryptProviderApiKey(input.apiKey.trim());
  }

  const provider = input.id
    ? await prisma.aiProvider.update({
        where: { id: input.id },
        data: {
          name: data.name,
          kind: data.kind,
          baseUrl: data.baseUrl,
          enabled: data.enabled,
          ...(data.apiKeyCiphertext ? { apiKeyCiphertext: data.apiKeyCiphertext } : {})
        }
      })
    : await prisma.aiProvider.create({ data });

  await prisma.adminAuditLog.create({
    data: {
      adminId,
      action: input.id ? "UPDATE_PROVIDER" : "CREATE_PROVIDER",
      module: "AI_TOOLS",
      recordKey: provider.id,
      metadata: { kind: provider.kind, enabled: provider.enabled, apiKeyConfigured: Boolean(provider.apiKeyCiphertext) }
    }
  });

  return toProviderView(provider);
}

export async function getProviderForTest(id: string) {
  const provider = await prisma.aiProvider.findUnique({ where: { id } });
  if (!provider) {
    throw Object.assign(new Error("AI provider not found"), { status: 404 });
  }
  return provider;
}

export async function saveModel(input: ModelInput, adminId: string) {
  const data = {
    providerId: input.providerId,
    modelId: input.modelId,
    displayName: input.displayName,
    enabled: input.enabled,
    contextTokens: input.contextTokens,
    maxOutputTokens: input.maxOutputTokens,
    inputCostPerMillion: input.inputCostPerMillion || "0",
    outputCostPerMillion: input.outputCostPerMillion || "0",
    tasks: input.tasks
  };

  const model = input.id
    ? await prisma.aiModel.update({ where: { id: input.id }, data })
    : await prisma.aiModel.create({ data });

  await prisma.adminAuditLog.create({
    data: {
      adminId,
      action: input.id ? "UPDATE_MODEL" : "CREATE_MODEL",
      module: "AI_TOOLS",
      recordKey: model.id,
      metadata: { providerId: model.providerId, modelId: model.modelId, enabled: model.enabled }
    }
  });

  return toModelView(model);
}

export async function savePrompt(input: PromptInput, adminId: string) {
  return prisma.$transaction(async (tx) => {
    let saved;
    if (input.id) {
      const previous = await tx.aiPrompt.findUnique({ where: { id: input.id } });
      if (!previous) throw Object.assign(new Error("AI prompt not found"), { status: 404 });

      const nextVersion = previous.version + 1;
      saved = await tx.aiPrompt.update({
        where: { id: input.id },
        data: {
          name: input.name,
          purpose: input.purpose,
          content: input.content,
          enabled: input.enabled,
          version: nextVersion
        }
      });

      // Keep the previous content in the audit metadata so every prompt update is version-auditable.
      await audit(tx, adminId, "VERSION_PROMPT", saved.id, {
        previousVersion: previous.version,
        newVersion: nextVersion,
        previousName: previous.name,
        previousPurpose: previous.purpose,
        previousContent: previous.content,
        previousEnabled: previous.enabled
      } as Prisma.InputJsonValue);
    } else {
      saved = await tx.aiPrompt.create({
        data: {
          name: input.name,
          purpose: input.purpose,
          content: input.content,
          enabled: input.enabled,
          version: 1
        }
      });
      await audit(tx, adminId, "CREATE_PROMPT", saved.id, { version: 1, name: saved.name });
    }

    return toPromptView(saved);
  });
}

export async function saveTool(input: ToolInput, adminId: string) {
  const data = {
    name: input.name,
    description: input.description,
    enabled: input.enabled,
    modelId: input.modelId,
    timeoutMs: input.timeoutMs,
    maxCallsPerUserDay: input.maxCallsPerUserDay
  };

  const tool = input.id
    ? await prisma.aiTool.update({ where: { id: input.id }, data })
    : await prisma.aiTool.create({ data });

  await prisma.adminAuditLog.create({
    data: {
      adminId,
      action: input.id ? "UPDATE_TOOL" : "CREATE_TOOL",
      module: "AI_TOOLS",
      recordKey: tool.id,
      metadata: { modelId: tool.modelId, enabled: tool.enabled }
    }
  });

  return toToolView(tool);
}

export async function saveAiLimits(input: LimitsInput, adminId: string) {
  const saved = await prisma.aiLimits.upsert({
    where: { id: "default" },
    create: { id: "default", ...input },
    update: input
  });

  await prisma.adminAuditLog.create({
    data: {
      adminId,
      action: "UPDATE_LIMITS",
      module: "AI_TOOLS",
      recordKey: saved.id,
      metadata: input as Prisma.InputJsonValue
    }
  });

  return {
    requestsPerMinute: saved.requestsPerMinute,
    requestsPerUserDay: saved.requestsPerUserDay,
    tokensPerUserDay: saved.tokensPerUserDay,
    tokensPerUserMonth: saved.tokensPerUserMonth,
    monthlyBudgetUsd: saved.monthlyBudgetUsd,
    maxConcurrentRequests: saved.maxConcurrentRequests
  };
}


export async function saveTextGenerationSettings(input: TextGenerationSettingsInput, adminId: string) {
  let modelId = input.modelId || null;
  let promptId = input.promptId || null;

  if (input.enabled) {
    if (!modelId) throw Object.assign(new Error("Choose the default text-generation model before enabling user AI."), { status: 400 });
    const model = await prisma.aiModel.findUnique({ where: { id: modelId }, include: { provider: true } });
    if (!model || !model.enabled || !model.provider.enabled) {
      throw Object.assign(new Error("The selected model and its provider must both be enabled."), { status: 400 });
    }
    if (model.provider.kind !== "OLLAMA" && !model.provider.apiKeyCiphertext) {
      throw Object.assign(new Error("Save an API key for the selected provider before enabling user text generation."), { status: 400 });
    }
    if (promptId) {
      const prompt = await prisma.aiPrompt.findUnique({ where: { id: promptId } });
      if (!prompt || !prompt.enabled) throw Object.assign(new Error("Choose an enabled prompt or leave the prompt selection blank."), { status: 400 });
    }
  }

  const saved = await prisma.aiRuntimeSettings.upsert({
    where: { id: "default" },
    create: { id: "default", textGenerationEnabled: input.enabled, defaultModelId: modelId, defaultPromptId: promptId, updatedAt: new Date() },
    update: { textGenerationEnabled: input.enabled, defaultModelId: modelId, defaultPromptId: promptId }
  });

  await prisma.adminAuditLog.create({
    data: {
      adminId,
      action: "UPDATE_TEXT_GENERATION_RUNTIME",
      module: "AI_TOOLS",
      recordKey: saved.id,
      metadata: { enabled: saved.textGenerationEnabled, modelId: saved.defaultModelId, promptId: saved.defaultPromptId }
    }
  });

  return { enabled: saved.textGenerationEnabled, modelId: saved.defaultModelId ?? "", promptId: saved.defaultPromptId ?? "" };
}

export async function getTodayUsageSummary() {
  const start = todayStart();
  const where = { createdAt: { gte: start } };

  const [aggregate, failedToday, users, providerGroups] = await Promise.all([
    prisma.aiUsageLog.aggregate({
      where,
      _sum: {
        requestCount: true,
        inputTokens: true,
        outputTokens: true,
        estimatedCostUsd: true
      }
    }),
    prisma.aiUsageLog.count({ where: { ...where, succeeded: false } }),
    prisma.aiUsageLog.findMany({
      where: { ...where, userId: { not: null } },
      distinct: ["userId"],
      select: { userId: true }
    }),
    prisma.aiUsageLog.groupBy({
      by: ["providerId"],
      where: { ...where, providerId: { not: null } },
      _sum: { requestCount: true, inputTokens: true, outputTokens: true }
    })
  ]);

  return {
    requestsToday: aggregate._sum.requestCount ?? 0,
    tokensToday: (aggregate._sum.inputTokens ?? 0) + (aggregate._sum.outputTokens ?? 0),
    estimatedCostTodayUsd: aggregate._sum.estimatedCostUsd ?? 0,
    failedToday,
    activeUsersToday: users.length,
    providerStats: providerGroups.map((entry) => ({
      providerId: entry.providerId ?? "",
      requests: entry._sum.requestCount ?? 0,
      tokens: (entry._sum.inputTokens ?? 0) + (entry._sum.outputTokens ?? 0)
    }))
  };
}

function usageStart(period: UsagePeriod): Date {
  if (period === "today") return todayStart();
  const days = period === "7d" ? 7 : 30;
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

export async function getUserAiUsage(period: UsagePeriod) {
  const grouped = await prisma.aiUsageLog.groupBy({
    by: ["userId"],
    where: {
      createdAt: { gte: usageStart(period) },
      userId: { not: null }
    },
    _sum: {
      requestCount: true,
      inputTokens: true,
      outputTokens: true,
      estimatedCostUsd: true
    },
    _max: { createdAt: true }
  });

  const userIds = grouped.map((entry) => entry.userId).filter((id): id is string => Boolean(id));
  if (!userIds.length) return [];

  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, email: true }
  });
  const emailById = new Map(users.map((user) => [user.id, user.email]));

  return grouped
    .filter((entry) => Boolean(entry.userId && emailById.has(entry.userId)))
    .map((entry) => ({
      userId: entry.userId as string,
      email: emailById.get(entry.userId as string) as string,
      requests: entry._sum.requestCount ?? 0,
      inputTokens: entry._sum.inputTokens ?? 0,
      outputTokens: entry._sum.outputTokens ?? 0,
      estimatedCostUsd: entry._sum.estimatedCostUsd ?? 0,
      lastUsedAt: entry._max.createdAt ? iso(entry._max.createdAt) : ""
    }))
    .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd);
}
