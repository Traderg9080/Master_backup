import { z } from "zod";

export const userListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional().default(""),
  status: z.enum(["ALL", "ACTIVE", "INACTIVE", "SUSPENDED"]).default("ALL")
});

export const userIdParamsSchema = z.object({ id: z.string().min(1).max(128) });

export const userStatusSchema = z.object({
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]),
  reason: z.string().trim().min(5, "Enter an audit reason of at least 5 characters.").max(500)
}).strict();

export type UserListQuery = z.infer<typeof userListQuerySchema>;
export type UserStatusInput = z.infer<typeof userStatusSchema>;
