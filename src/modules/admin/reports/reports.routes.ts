import { Router } from "express";
import { getReportsController } from "./reports.controller";

const router = Router();
router.get("/analytics", getReportsController);
export default router;
