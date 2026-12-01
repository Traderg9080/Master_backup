import { z } from "zod";

const phoneNumber = z.string().trim().max(30).refine(
  (value) => value === "" || /^\+?[0-9\s().-]{7,30}$/.test(value),
  "Enter a valid phone number."
);

export const updateUserProfileSchema = z.object({
  name: z.string().trim().min(2, "Name must contain at least 2 characters.").max(80).optional(),
  phone: phoneNumber.optional(),
  whatsappNumber: phoneNumber.optional(),
  career: z.string().trim().max(120, "Career must be 120 characters or fewer.").optional(),
  country: z.string().trim().max(80, "Country must be 80 characters or fewer.").optional()
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "Provide at least one profile field to update."
});

export type UpdateUserProfileInput = z.infer<typeof updateUserProfileSchema>;
