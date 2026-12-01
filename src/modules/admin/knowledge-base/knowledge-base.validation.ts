import { z } from "zod";

const knowledgeTypes = ["PDF", "DOCX", "TXT", "MD", "ARTICLE", "FAQ", "URL"] as const;
const languages = ["English", "Hindi", "Gujarati", "Arabic", "Other"] as const;

const httpUrlOrNull = z.union([
  z.string().trim().url().max(2048).refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }, "Source URL must use HTTP or HTTPS."),
  z.null()
]).default(null);

const tagsSchema = z.array(z.string().trim().min(1).max(80)).max(100).default([]);

export const knowledgeItemInputSchema = z.object({
  title: z.string().trim().min(1).max(240),
  type: z.enum(knowledgeTypes),
  category: z.string().trim().min(1).max(120).default("Trading Basics"),
  description: z.string().max(200000).default(""),
  language: z.enum(languages).default("English"),
  tags: tagsSchema,
  sourceUrl: httpUrlOrNull
}).strict().superRefine((value, ctx) => {
  if (value.type === "URL" && !value.sourceUrl) {
    ctx.addIssue({ code: "custom", path: ["sourceUrl"], message: "A source URL is required for URL knowledge entries." });
  }
  if (["PDF", "DOCX", "TXT", "MD", "FAQ"].includes(value.type)) {
    ctx.addIssue({ code: "custom", path: ["type"], message: "Use the upload endpoint for files and the FAQ endpoint for FAQs." });
  }
});

export const knowledgeFaqInputSchema = z.object({
  question: z.string().trim().min(1).max(10000),
  answer: z.string().trim().min(1).max(50000),
  category: z.string().trim().min(1).max(120).default("Trading Basics"),
  language: z.enum(languages).default("English"),
  tags: tagsSchema,
  published: z.boolean().default(false)
}).strict();

export const publishSchema = z.object({
  published: z.boolean()
}).strict();

export const knowledgeIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(128)
});

export const knowledgeDeleteParamsSchema = z.object({
  kind: z.enum(["items", "faqs"]),
  id: z.string().trim().min(1).max(128)
});

export type KnowledgeItemInput = z.infer<typeof knowledgeItemInputSchema>;
export type KnowledgeFaqInput = z.infer<typeof knowledgeFaqInputSchema>;
export type KnowledgeType = (typeof knowledgeTypes)[number];
