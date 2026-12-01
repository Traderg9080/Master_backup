import { Router } from "express";
import rateLimit from "express-rate-limit";
import { requireUser } from "../../../middleware/auth";
import { createJournalEntryController, deleteJournalEntryController, listJournalEntriesController } from "./journal.controller";

const router = Router();
const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false });
router.use(requireUser);
router.get("/", listJournalEntriesController);
router.post("/", writeLimiter, createJournalEntryController);
router.delete("/:entryId", writeLimiter, deleteJournalEntryController);
export default router;
