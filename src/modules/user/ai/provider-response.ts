// Read only user-visible answer text. Never use hidden reasoning/thinking as a reply.
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function visibleText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map(part => {
    if (typeof part === "string") return part;
    const item = record(part);
    if (item.thought === true || (item.type !== undefined && item.type !== "text" && item.type !== "output_text")) return "";
    return typeof item.text === "string" ? item.text : "";
  }).join("");
}

export function inspectProviderResponse(kind: string, value: unknown) {
  const payload = record(value);
  const first = (list: unknown) => record(Array.isArray(list) ? list[0] : undefined);
  let reply = "";
  let finish: unknown;
  let usage: unknown = payload.usage;
  let blocked = false;
  let toolOnly = false;
  if (kind === "ANTHROPIC") {
    reply = visibleText(payload.content);
    finish = payload.stop_reason;
    toolOnly = finish === "tool_use";
  } else if (kind === "GOOGLE") {
    const candidate = first(payload.candidates);
    reply = visibleText(record(candidate.content).parts);
    finish = candidate.finishReason;
    usage = payload.usageMetadata;
    const blockReason = record(payload.promptFeedback).blockReason;
    blocked = typeof blockReason === "string" && blockReason !== "" && blockReason !== "BLOCK_REASON_UNSPECIFIED";
  } else if (kind === "OLLAMA") {
    const message = record(payload.message);
    reply = visibleText(message.content);
    finish = payload.done_reason;
    usage = payload;
    toolOnly = Array.isArray(message.tool_calls) && message.tool_calls.length > 0;
  } else {
    const choice = first(payload.choices);
    const message = record(choice.message);
    reply = visibleText(message.content ?? choice.text);
    finish = choice.finish_reason;
    blocked = typeof message.refusal === "string" && Boolean(message.refusal.trim());
    toolOnly = finish === "tool_calls" || finish === "function_call" || (Array.isArray(message.tool_calls) && message.tool_calls.length > 0);
  }
  // Some compatible providers return reasoning wrapped in a leading <think> block.
  if (kind === "GROQ" || kind === "OPENROUTER" || kind === "CUSTOM" || kind === "OLLAMA") {
    reply = reply.replace(/^\s*<think>[\s\S]*?(?:<\/think>|$)/i, "");
  }
  const reason = typeof finish === "string" ? finish.toLowerCase() : "";
  // Whitelist only known status names for logging; never log provider-supplied free text.
  const exhausted = ["length", "max_tokens", "max_output_tokens"].includes(reason);
  blocked ||= ["content_filter", "safety", "recitation", "blocklist", "prohibited_content", "spii", "refusal", "model_armor", "image_safety"].includes(reason);
  const status: "blocked" | "output_limit" | "tool_only" | "provider_error" | "completed" | "unknown" = blocked ? "blocked" : exhausted ? "output_limit" : toolOnly ? "tool_only" :
    payload.error ? "provider_error" : ["stop", "end_turn", "stop_sequence", "completed"].includes(reason) ? "completed" : "unknown";
  return { reply: blocked || payload.error ? "" : reply.trim(), usage, status };
}

export function isOpenAiReasoningModel(kind: string, modelId: string): boolean {
  return kind === "OPENAI" && /^(?:gpt-5(?:$|[.-])|o[134](?:$|-))/i.test(modelId.trim()) &&
    !/(?:chat-latest|chat-\d|(?:^|-)pro(?:$|-)|codex)/i.test(modelId.trim());
}

// Give known reasoning models extra headroom only when using built-in defaults.
// Explicit Admin module limits, model maximums and all existing budget caps remain authoritative.
export function isGroqGptOss(kind: string, modelId: string): boolean {
  return kind === "GROQ" && /^openai\/gpt-oss-(?:20b|120b)$/i.test(modelId.trim());
}

export function defaultReasoningHeadroom(kind: string, modelId: string, outputLimit: number): number {
  const name = modelId.trim().replace(/^models\//, "");
  const reasoning = isOpenAiReasoningModel(kind, name) || isGroqGptOss(kind, name) ||
    (kind === "OPENROUTER" && /^openai\/gpt-oss-(?:20b|120b)$/i.test(name)) ||
    (kind === "GOOGLE" && /^gemini-(?:2\.5|3)(?:[.-]|$)/i.test(name));
  return reasoning ? Math.max(outputLimit, 2048) : outputLimit;
}
