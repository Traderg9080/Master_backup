import type { Request, Response, NextFunction } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { env } from "../config/env";

type AdminRole = "SUPER_ADMIN" | "ADMIN";

function getToken(req: Request): string | undefined {
  const authorization = req.headers.authorization;
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
  return bearer || req.cookies?.twai_admin_token;
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = getToken(req);
  if (!token) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      (payload.role !== "SUPER_ADMIN" && payload.role !== "ADMIN")
    ) {
      res.status(401).json({ success: false, message: "Invalid admin session" });
      return;
    }

    req.admin = {
      sub: payload.sub,
      email: payload.email,
      role: payload.role as AdminRole
    };
    next();
  } catch {
    res.status(401).json({ success: false, message: "Invalid or expired token" });
  }
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.admin?.role !== "SUPER_ADMIN") {
    res.status(403).json({ success: false, message: "Super administrator access required" });
    return;
  }
  next();
}

export function requireUser(req: Request, res: Response, next: NextFunction): void {
  const authorization = req.headers.authorization;
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
  const token = bearer || req.cookies?.twai_user_token;

  if (!token) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      payload.role !== "USER"
    ) {
      res.status(401).json({ success: false, message: "Invalid user session" });
      return;
    }

    req.user = { sub: payload.sub, email: payload.email, role: "USER" };
    next();
  } catch {
    res.status(401).json({ success: false, message: "Invalid or expired token" });
  }
}

