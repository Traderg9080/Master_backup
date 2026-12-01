import { Router } from "express";
import { requireUser } from "../../../middleware/auth";
import {
  getMyPassportController, handleUserPassportUpload, listUserPassportFieldsController,
  submitMyPassportController, uploadUserPassportFileController
} from "./trader-passport.controller";

const router = Router();
router.get("/fields", requireUser, listUserPassportFieldsController);
router.get("/me", requireUser, getMyPassportController);
router.post("/submissions", requireUser, submitMyPassportController);
router.post("/uploads", requireUser, handleUserPassportUpload, uploadUserPassportFileController);
export default router;
