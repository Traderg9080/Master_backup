import { z } from "zod";

export const loginSchema = z.object({
  email: z.email().trim().toLowerCase().max(254),
  password: z.string().min(8).max(128)
}).strict();

export type LoginInput = z.infer<typeof loginSchema>;
