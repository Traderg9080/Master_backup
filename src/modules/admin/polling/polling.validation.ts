import { z } from "zod";

const optionText = z.string().trim().min(1, "Each option needs a label.").max(160);
const dateInput = z.string().datetime({ offset: true }).nullable().optional();

export const createPollSchema = z.object({
  question: z.string().trim().min(5).max(240),
  description: z.string().trim().max(2000).optional().default(""),
  category: z.string().trim().min(1).max(80).optional().default("General"),
  options: z.array(optionText).min(2).max(10),
  status: z.enum(["DRAFT", "ACTIVE", "CLOSED"]).optional().default("DRAFT"),
  startsAt: dateInput,
  endsAt: dateInput,
  allowMultiple: z.boolean().optional().default(false),
  showResults: z.boolean().optional().default(false),
  bannerImage: z.string().max(2_900_000).nullable().optional(),
  optionImages: z.array(z.string().max(2_900_000).nullable()).max(10).optional(),
  icon: z.string().max(16).optional(),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
}).superRefine((value, context) => {
  if (value.startsAt && value.endsAt && new Date(value.endsAt) <= new Date(value.startsAt)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["endsAt"], message: "End time must be later than start time." });
  }
  if (new Set(value.options.map((option) => option.toLowerCase())).size !== value.options.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["options"], message: "Poll options must be unique." });
  }
});

export const updatePollSchema = z.object({
  question: z.string().trim().min(5).max(240).optional(),
  description: z.string().trim().max(2000).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  options: z.array(optionText).min(2).max(10).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "CLOSED"]).optional(),
  startsAt: dateInput,
  endsAt: dateInput,
  allowMultiple: z.boolean().optional(),
  showResults: z.boolean().optional(),
  bannerImage: z.string().max(2_900_000).nullable().optional(),
  optionImages: z.array(z.string().max(2_900_000).nullable()).max(10).optional(),
  icon: z.string().max(16).optional(),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
}).superRefine((value, context) => {
  if (value.options && new Set(value.options.map((option) => option.toLowerCase())).size !== value.options.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["options"], message: "Poll options must be unique." });
  }
  if (value.startsAt && value.endsAt && new Date(value.endsAt) <= new Date(value.startsAt)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["endsAt"], message: "End time must be later than start time." });
  }
});

export const voteSchema = z.object({
  optionIds: z.array(z.string().uuid()).min(1).max(10)
}).superRefine((value, context) => {
  if (new Set(value.optionIds).size !== value.optionIds.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["optionIds"], message: "Duplicate options are not allowed." });
  }
});
