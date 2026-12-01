import { Router } from "express";
import { listUserPollsController, submitVoteController } from "./polls.controller";

const router = Router();
router.get("/", listUserPollsController);
router.post("/:pollId/vote", submitVoteController);
export default router;
