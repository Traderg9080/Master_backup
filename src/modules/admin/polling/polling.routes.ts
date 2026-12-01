import { Router } from "express";
import rateLimit from "express-rate-limit";
import {
  archivePollController,
  createPollController,
  getPollController,
  getPollResultsController,
  listPollsController,
  permanentDeletePollController,
  pollVotersController,
  updatePollController
} from "./polling.controller";

const router = Router();
const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many polling changes. Please slow down." }
});

router.get("/", listPollsController);
router.post("/", writeLimiter, createPollController);
router.get("/:id/voters", pollVotersController);
router.get("/:id/results", getPollResultsController);
router.get("/:id", getPollController);
router.patch("/:id", writeLimiter, updatePollController);
router.delete("/:id/permanent", writeLimiter, permanentDeletePollController);
router.delete("/:id", writeLimiter, archivePollController);

export default router;
