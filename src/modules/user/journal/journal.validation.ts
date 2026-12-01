import { z } from "zod";

export const createJournalEntrySchema = z.object({
  text: z.string().trim().min(3, "Write at least 3 characters.").max(2000, "Keep your entry under 2,000 characters.")
});
