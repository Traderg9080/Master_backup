import { z } from "zod";

export const fieldTypes = ["text", "email", "number", "date", "textarea", "select", "radio", "checkbox", "file"] as const;

export const passportFieldSchema = z.object({
  id: z.string().optional(),
  label: z.string().trim().min(2).max(100),
  key: z.string().trim().min(2).max(64).regex(/^[a-z][a-z0-9_]*$/),
  type: z.enum(fieldTypes),
  required: z.boolean().default(false),
  placeholder: z.string().max(160).default(""),
  options: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  order: z.coerce.number().int().min(0).max(1000).default(0),
  active: z.boolean().default(true),
  imageUrl: z.union([z.string().url(), z.literal(""), z.null()]).optional()
}).strict().superRefine((value, ctx) => {
  if (["select", "radio", "checkbox"].includes(value.type) && value.options.length < 2) {
    ctx.addIssue({ code: "custom", path: ["options"], message: "Select, radio and checkbox fields require at least two options." });
  }
});

export const fieldIdParamsSchema = z.object({ id: z.string().min(1).max(128) });
export const reorderFieldsSchema = z.object({ fieldIds: z.array(z.string().min(1)).min(1).max(200) }).strict();
export const submissionListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(8),
  search: z.string().trim().max(120).optional().default("")
});
export type PassportFieldInput = z.infer<typeof passportFieldSchema>;
export type SubmissionListQuery = z.infer<typeof submissionListQuerySchema>;
