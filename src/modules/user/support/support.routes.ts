import { Router } from "express";
import rateLimit from "express-rate-limit";
import { createMyTicketController, getMyTicketController, listMyTicketsController, replyMyTicketController } from "./support.controller";

const router = Router();
const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 12, standardHeaders: "draft-8", legacyHeaders: false, message: { success: false, message: "Too many support requests. Please try again shortly." } });
router.get("/tickets", listMyTicketsController);
router.post("/tickets", writeLimiter, createMyTicketController);
router.get("/tickets/:id", getMyTicketController);
router.post("/tickets/:id/messages", writeLimiter, replyMyTicketController);
export default router;
