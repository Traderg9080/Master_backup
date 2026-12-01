import { z } from "zod";

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must contain at least 2 characters").max(60),
  email: z.email().trim().toLowerCase().max(254),
  password: z.string().min(8, "Password must contain at least 8 characters").max(128)
}).strict();

export type RegisterInput = z.infer<typeof registerSchema>;
