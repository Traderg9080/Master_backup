import { Router } from "express";
import { validate } from "../../../middleware/validate";
import { getUserController, listUsersController, setUserStatusController } from "./users.controller";
import { userIdParamsSchema, userListQuerySchema, userStatusSchema } from "./users.validation";

const router = Router();
router.get("/", validate(userListQuerySchema, "query"), listUsersController);
router.get("/:id", validate(userIdParamsSchema, "params"), getUserController);
router.patch("/:id/status", validate(userIdParamsSchema, "params"), validate(userStatusSchema), setUserStatusController);
export default router;
