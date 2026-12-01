import { Router } from "express";
import { requireUser } from "../../../middleware/auth";
import { listMarketNewsController, liveMarketNewsController } from "./market-news.controller";

const router = Router();
router.use(requireUser);
router.get("/live", liveMarketNewsController);
router.get("/", listMarketNewsController);

export default router;
