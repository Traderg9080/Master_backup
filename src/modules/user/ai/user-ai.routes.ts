import { Router } from "express";
import rateLimit from "express-rate-limit";
import { validate } from "../../../middleware/validate";
import { userAiChatSchema } from "./user-ai.validation";
import { userAiChatController } from "./user-ai.controller";

const router = Router();

const userAiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  // requireUser is mounted before this router, so each account receives its own
  // request bucket instead of one shared bucket for everyone behind the same IP.
  keyGenerator: (req) => req.user?.sub ? `user:${req.user.sub}` : "user:unauthenticated",
  message: { success: false, message: "This account has sent too many AI requests in the last minute. Please wait briefly and try again." }
});

router.post("/chat", userAiLimiter, validate(userAiChatSchema), userAiChatController);

export default router;
