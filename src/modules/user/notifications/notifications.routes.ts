import { Router } from "express";
import { requireUser } from "../../../middleware/auth";
import {
  listNotificationsController,
  markAllNotificationsReadController,
  markNotificationReadController,
} from "./notifications.controller";

const router = Router();
router.use(requireUser);
router.get("/", listNotificationsController);
router.post("/read-all", markAllNotificationsReadController);
router.post("/:id/read", markNotificationReadController);

export default router;
