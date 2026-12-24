import { z } from "zod";

const historyMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(4000)
}).strict();

export const AI_MODES = ["general", "chart", "signal", "risk", "news", "calendar", "brief", "broker", "journal"] as const;
export type AiMode = (typeof AI_MODES)[number];
export const MODULES = [...AI_MODES, "overview", "watchlist", "calculator", "checklist", "moving", "central", "impact", "prediction"] as const;
export type ModuleKey = (typeof MODULES)[number];

export const userAiChatSchema = z.object({
  message: z.string().trim().min(3).max(4000),
  context: z.string().trim().max(5000).optional().default(""),
  history: z.array(historyMessageSchema).max(12).optional().default([]),
  mode: z.enum(AI_MODES).optional(),
  module: z.enum(MODULES).optional(),
  signalSetup: z.object({
    instrumentId: z.string().trim().min(1).max(191),
    timeframe: z.enum(["1m", "5m", "15m", "30m", "1H", "4H", "1D", "1W"]),
    strategy: z.enum(["Trend", "Breakout", "Pullback", "Scalping", "SMC", "ICT", "Price Action", "Supply & Demand"]),
    session: z.enum(["Any", "Asian", "London", "New York"])
  }).strict().optional(),
  // Optional chart screenshot as a data URL (the browser downsizes it first; the API body limit is 2 MB).
  image: z.string().max(1_800_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/).optional()
}).strict();

export type UserAiChatInput = z.infer<typeof userAiChatSchema>;
