import type { Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";

export function notFound(req: Request, res: Response): void {
  res.status(404).json({ success:false, message:`Route not found: ${req.method} ${req.originalUrl}` });
}
export function errorHandler(error: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) { next(error); return; }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const status = error.code === "P2002" ? 409 : error.code === "P2025" ? 404 : 400;
    res.status(status).json({ success:false, message: status === 409 ? "A record with this value already exists" : status === 404 ? "Record not found" : "Database request failed", code:error.code });
    return;
  }
  const candidate = error as { status?: number; statusCode?: number; message?: string; code?: string; details?: unknown };
  const status = candidate.status || candidate.statusCode || 500;
  // Expected, safe-to-show AI availability errors (for example "AI is not switched on yet") keep their real message.
  const safeAiError = (status === 503 || status === 502) && typeof candidate.code === "string" && (candidate.code.startsWith("AI_") || candidate.code === "EMPTY_AI_RESPONSE");
  const publicAiCode = typeof candidate.code === "string" && /^AI_[A-Z0-9_]+$/.test(candidate.code);
  if (status >= 500 && !safeAiError) console.error(error);
  res.status(status).json({
    success:false,
    message: status >= 500 && !safeAiError ? "Internal server error" : candidate.message || "Request failed",
    ...(publicAiCode ? { code: candidate.code } : {}),
    ...(publicAiCode && candidate.details && typeof candidate.details === "object" ? { details: candidate.details } : {}),
    ...(process.env.NODE_ENV === "development" && status >= 500 && !safeAiError ? { detail:candidate.message } : {})
  });
}
