import { Router } from "express";
import rateLimit from "express-rate-limit";
import { getSupportTicketController, listSupportAssigneesController, listSupportTicketsController, replySupportTicketController, updateSupportTicketController } from "./support.controller";

const router = Router();
const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 50, standardHeaders: "draft-8", legacyHeaders: false, message: { success: false, message: "Too many support changes. Please slow down." } });
router.get("/assignees", listSupportAssigneesController);
router.get("/tickets", listSupportTicketsController);
router.get("/tickets/:id", getSupportTicketController);
router.post("/tickets/:id/messages", writeLimiter, replySupportTicketController);
router.patch("/tickets/:id", writeLimiter, updateSupportTicketController);
export default router;
