import type { Request, Response } from "express";
import { z } from "zod";
import { getCalendar } from "./market-calendar.service";

const schema = z.object({
  from: z.coerce.date(), to: z.coerce.date(),
  impact: z.enum(["HIGH", "MEDIUM", "LOW", "HOLIDAY"]).optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).optional()
});

export async function marketCalendarController(req: Request, res: Response): Promise<void> {
  const parsed = schema.safeParse(req.query);
  if (!parsed.success || parsed.data.to <= parsed.data.from || parsed.data.to.getTime() - parsed.data.from.getTime() > 15 * 86_400_000) {
    res.status(400).json({ success: false, message: "Provide a valid from/to window of up to 15 days." });
    return;
  }
  res.json({ success: true, data: await getCalendar(parsed.data) });
}
