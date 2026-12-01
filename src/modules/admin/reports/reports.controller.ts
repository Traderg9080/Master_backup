import type { Request, Response } from "express";
import { getReports } from "./reports.service";

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

function todayInReportingTimezone(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export async function getReportsController(req: Request, res: Response): Promise<void> {
  const from = parseDate(req.query.from);
  const toDate = parseDate(req.query.to);
  if (!from || !toDate || from > toDate) {
    res.status(400).json({ success: false, message: "Provide valid from and to dates in YYYY-MM-DD format." });
    return;
  }
  const toDay = toDate.toISOString().slice(0, 10);
  if (toDay > todayInReportingTimezone()) {
    res.status(400).json({ success: false, message: "The report end date cannot be in the future." });
    return;
  }
  const to = new Date(toDate);
  to.setUTCHours(23, 59, 59, 999);
  const data = await getReports({ from, to });
  res.json(data);
}
