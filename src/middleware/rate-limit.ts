import rateLimit from "express-rate-limit";
import { env } from "../config/env";

export const apiRateLimiter = rateLimit({
  windowMs: env.API_RATE_LIMIT_WINDOW_MS,
  limit: env.API_RATE_LIMIT_MAX,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  // Dashboard read endpoints poll for market/news/calendar state. They already have
  // authenticated access and provider-side caches, so do not let background GETs
  // consume the shared write/API budget used by an explicit AI chat submission.
  // AI chat has its own authenticated limiter and Admin-configured AI quotas.
  skip: (req) => {
    const path = req.path || "";
    const userRead = req.method === "GET" && path.startsWith("/api/user/");
    const aiChat = req.method === "POST" && (path === "/api/user/ai/chat" || path === "/api/ai/chat");
    return userRead || aiChat;
  },
  message: { success: false, message: "Too many requests. Please try again later." }
});

export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many login attempts. Try again in 15 minutes." }
});

export const registerRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many administrator registration attempts." }
});

export const loginUserRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many login attempts. Try again in 15 minutes." }
});

export const registerUserRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many registration attempts. Try again later." }
});
export const passwordResetRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many password reset attempts. Please try again in 15 minutes." }
});

