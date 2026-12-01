import type { AiProvider } from "@prisma/client";
import { decryptProviderApiKey } from "./ai-provider-crypto.service";

const defaults: Record<AiProvider["kind"], string> = {
  OPENAI: "https://api.openai.com/v1",
  ANTHROPIC: "https://api.anthropic.com/v1",
  GOOGLE: "https://generativelanguage.googleapis.com/v1beta",
  GROQ: "https://api.groq.com/openai/v1",
  OPENROUTER: "https://openrouter.ai/api/v1",
  OLLAMA: "http://127.0.0.1:11434",
  CUSTOM: ""
};

function joinEndpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

export async function testProviderConnection(provider: AiProvider): Promise<{
  ok: boolean;
  message: string;
  latencyMs?: number;
}> {
  const started = Date.now();
  const baseUrl = provider.baseUrl.trim() || defaults[provider.kind];

  if (!baseUrl) {
    return { ok: false, message: "Set a base URL before testing this custom provider." };
  }

  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return { ok: false, message: "Provider base URL is invalid." };
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    return { ok: false, message: "Only HTTP and HTTPS provider URLs are supported." };
  }

  let apiKey = "";
  if (provider.apiKeyCiphertext) {
    try {
      apiKey = decryptProviderApiKey(provider.apiKeyCiphertext);
    } catch {
      return { ok: false, message: "Unable to decrypt the stored provider credential. Check AI_PROVIDER_ENCRYPTION_KEY." };
    }
  }

  if (provider.kind !== "OLLAMA" && !apiKey) {
    return { ok: false, message: "No API key is configured for this provider." };
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  let endpoint: string;

  switch (provider.kind) {
    case "ANTHROPIC":
      endpoint = joinEndpoint(baseUrl, "models?limit=1");
      if (apiKey) headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-06-01";
      break;
    case "GOOGLE":
      endpoint = joinEndpoint(baseUrl, "models");
      break;
    case "OLLAMA":
      endpoint = joinEndpoint(baseUrl, "api/tags");
      break;
    default:
      endpoint = joinEndpoint(baseUrl, "models");
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      if (provider.kind === "OPENROUTER") {
        headers["HTTP-Referer"] = process.env.OPENROUTER_SITE_URL || "https://traderworldai.local";
        headers["X-Title"] = "TraderWorldAI Admin";
      }
      break;
  }

  if (provider.kind === "GOOGLE") {
    const url = new URL(endpoint);
    url.searchParams.set("key", apiKey);
    endpoint = url.toString();
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers,
      signal: controller.signal
    });

    const latencyMs = Date.now() - started;
    if (!response.ok) {
      // Do not return provider response bodies: they may contain sensitive diagnostic content.
      return {
        ok: false,
        message: `Provider returned HTTP ${response.status}. Check the API key, base URL and provider permissions.`,
        latencyMs
      };
    }

    return {
      ok: true,
      message: `Connection successful (${provider.kind}).`,
      latencyMs
    };
  } catch (error) {
    const isAbort = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      message: isAbort ? "Provider connection timed out after 12 seconds." : "Could not reach provider. Check the base URL and server network access.",
      latencyMs: Date.now() - started
    };
  } finally {
    clearTimeout(timeout);
  }
}
