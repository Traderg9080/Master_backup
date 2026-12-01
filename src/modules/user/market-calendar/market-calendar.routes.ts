import { Router } from "express";
import { requireUser } from "../../../middleware/auth";
import { marketCalendarController } from "./market-calendar.controller";

const router = Router();
router.use(requireUser);
router.get("/", marketCalendarController);
export default router;
