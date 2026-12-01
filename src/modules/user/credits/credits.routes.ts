import { Router } from "express";
import { requireUser } from "../../../middleware/auth";
import { getMyCreditsOverviewController } from "./credits.controller";

const router = Router();
router.use(requireUser);
router.get("/", getMyCreditsOverviewController);
export default router;
