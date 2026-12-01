import { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";

export type PassportAnswer = string | string[] | number | boolean | null;
export type PassportAnswers = Record<string, PassportAnswer>;

function badRequest(message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status: 400 });
}

function isAnswered(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  return value !== undefined && value !== null && value !== "";
}

function validateValue(field: { label: string; key: string; type: string; options: string[]; required: boolean }, value: unknown): string | undefined {
  if (!isAnswered(value)) return field.required ? `${field.label} is required.` : undefined;
  switch (field.type) {
    case "text":
    case "textarea":
      if (typeof value !== "string" || value.length > (field.type === "textarea" ? 10000 : 500)) return `${field.label} must be valid text.`;
      break;
    case "email":
      if (typeof value !== "string" || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `${field.label} must be a valid email address.`;
      break;
    case "number":
      if (!(typeof value === "number" && Number.isFinite(value)) && !(typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))) return `${field.label} must be a valid number.`;
      break;
    case "date":
      if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return `${field.label} must be a valid date.`;
      break;
    case "select":
    case "radio":
      if (typeof value !== "string" || !field.options.includes(value)) return `Select a valid option for ${field.label}.`;
      break;
    case "checkbox":
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !field.options.includes(item))) return `Select valid options for ${field.label}.`;
      break;
    case "file":
      if (typeof value !== "string" || value.length > 2048 || !/^https?:\/\//i.test(value)) return `Upload a valid file for ${field.label}.`;
      break;
    default:
      return `${field.label} has an unsupported field type.`;
  }
  return undefined;
}

export async function getUserPassportFields() {
  return prisma.passportField.findMany({
    where: { active: true },
    select: { id: true, label: true, key: true, type: true, required: true, placeholder: true, options: true, order: true, active: true, imageUrl: true },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }]
  });
}

export async function getMyTraderPassport(userId: string) {
  const [passport, submission] = await Promise.all([
    prisma.traderPassport.findUnique({ where: { userId } }),
    prisma.passportSubmission.findFirst({ where: { userId }, orderBy: { submittedAt: "desc" } })
  ]);
  return { passport, submission };
}

function answerFor(answers: PassportAnswers, ...keys: string[]): unknown {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(answers, key) && isAnswered(answers[key])) return answers[key];
  }
  return undefined;
}
function strings(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  if (typeof value === "string" && value.trim()) return value.split(",").map((v) => v.trim()).filter(Boolean);
  return undefined;
}
function enumValue<T extends string>(value: unknown, map: object): T | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.toLowerCase().replace(/[^a-z]/g, "");
  return (map as Record<string, T>)[normalized];
}

export async function submitTraderPassport(userId: string, answers: PassportAnswers) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, status: true }
  });
  if (!user || user.status !== "ACTIVE") throw Object.assign(new Error("User account is unavailable"), { status: 401 });

  const fields = await getUserPassportFields();
  if (!fields.length) throw Object.assign(new Error("Trader Passport form is not configured yet. Please try again later."), { status: 503 });

  const knownKeys = new Set(fields.map((field) => field.key));
  // Ignore stale answers for fields that an administrator removed or deactivated.
  const currentAnswers = Object.fromEntries(Object.entries(answers).filter(([key]) => knownKeys.has(key))) as PassportAnswers;

  for (const field of fields) {
    const message = validateValue(field, currentAnswers[field.key]);
    if (message) throw badRequest(message);
  }

  const normalizedAnswers = currentAnswers as Prisma.InputJsonObject;
  const requiredComplete = fields.filter((field) => field.required).every((field) => isAnswered(currentAnswers[field.key]));
  const experienceMap = {
    beginner: "BEGINNER", intermediate: "INTERMEDIATE", advanced: "ADVANCED", professional: "PROFESSIONAL", expert: "PROFESSIONAL"
  } as const;
  const styleMap = {
    scalping: "SCALPING", daytrading: "DAY_TRADING", swingtrading: "SWING_TRADING", positiontrading: "POSITION_TRADING", investing: "INVESTING"
  } as const;
  const riskMap = {
    low: "CONSERVATIVE", conservative: "CONSERVATIVE", moderate: "MODERATE", medium: "MODERATE", high: "AGGRESSIVE", aggressive: "AGGRESSIVE"
  } as const;

  const experience = enumValue<"BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "PROFESSIONAL">(answerFor(currentAnswers, "experience", "trading_experience"), experienceMap);
  const style = enumValue<"SCALPING" | "DAY_TRADING" | "SWING_TRADING" | "POSITION_TRADING" | "INVESTING">(answerFor(currentAnswers, "style", "trading_style"), styleMap);
  const riskProfile = enumValue<"CONSERVATIVE" | "MODERATE" | "AGGRESSIVE">(answerFor(currentAnswers, "risk", "risk_profile", "risk_tolerance"), riskMap);
  const markets = strings(answerFor(currentAnswers, "markets", "preferred_markets", "markets_you_trade"));
  const instruments = strings(answerFor(currentAnswers, "instruments", "preferred_instruments"));
  const scalar = (value: unknown): string | undefined => typeof value === "string" || typeof value === "number" ? String(value) : undefined;
  const capitalRange = scalar(answerFor(currentAnswers, "capital", "capital_range", "trading_capital", "trading_capital_usd"));
  const preferredSession = scalar(answerFor(currentAnswers, "preferred_session", "session"));
  const timeframe = scalar(answerFor(currentAnswers, "timeframe", "preferred_timeframe"));
  const platform = scalar(answerFor(currentAnswers, "platform", "trading_platform", "preferred_trading_platform"));
  const broker = scalar(answerFor(currentAnswers, "broker", "preferred_broker"));
  const objectives = scalar(answerFor(currentAnswers, "goals", "objectives", "trading_goals", "your_trading_goals"));
  const passportValues = {
    ...(experience ? { experience } : {}),
    ...(markets ? { markets } : {}),
    ...(style ? { style } : {}),
    ...(riskProfile ? { riskProfile } : {}),
    ...(instruments ? { instruments } : {}),
    ...(capitalRange !== undefined ? { capitalRange } : {}),
    ...(preferredSession !== undefined ? { preferredSession } : {}),
    ...(timeframe !== undefined ? { timeframe } : {}),
    ...(platform !== undefined ? { platform } : {}),
    ...(broker !== undefined ? { broker } : {}),
    ...(objectives !== undefined ? { objectives } : {})
  };

  const [submission, passport] = await prisma.$transaction(async (tx) => {
    const createdSubmission = await tx.passportSubmission.create({
      data: { userId, answers: normalizedAnswers }
    });
    const updatedPassport = await tx.traderPassport.upsert({
      where: { userId },
      create: {
        userId, name: user.name, email: user.email,
        status: requiredComplete ? "COMPLETE" : "INCOMPLETE",
        ...passportValues
      },
      update: {
        name: user.name, email: user.email,
        status: requiredComplete ? "COMPLETE" : "INCOMPLETE",
        ...passportValues
      }
    });
    return [createdSubmission, updatedPassport] as const;
  });

  await prisma.userNotification.create({ data: {
    userId, title: requiredComplete ? "Trader Passport completed" : "Trader Passport updated",
    message: requiredComplete ? "Your Trader Passport profile is complete and saved." : "Your Trader Passport answers have been saved. Complete the remaining required fields when ready.",
    type: "TRADER_PASSPORT_UPDATED", href: "/dashboard/trader-passport", senderLabel: "Trader Bridge"
  } });
  return { submission, passport };
}
