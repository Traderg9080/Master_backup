import { Router } from "express";
import { validate } from "../../../middleware/validate";
import {
  createFieldController, deleteFieldController, getSubmissionController, handlePassportImageUpload,
  listFieldsController, listSubmissionsController, reorderFieldsController, updateFieldController,
  uploadPassportImageController
} from "./trader-passport.controller";
import { fieldIdParamsSchema, passportFieldSchema, reorderFieldsSchema, submissionListQuerySchema } from "./trader-passport.validation";

const router = Router();
router.get("/fields", listFieldsController);
router.post("/fields", validate(passportFieldSchema), createFieldController);
router.patch("/fields/order", validate(reorderFieldsSchema), reorderFieldsController);
router.patch("/fields/:id", validate(fieldIdParamsSchema, "params"), validate(passportFieldSchema), updateFieldController);
router.delete("/fields/:id", validate(fieldIdParamsSchema, "params"), deleteFieldController);
router.post("/uploads", handlePassportImageUpload, uploadPassportImageController);
router.get("/submissions", validate(submissionListQuerySchema, "query"), listSubmissionsController);
router.get("/submissions/:id", validate(fieldIdParamsSchema, "params"), getSubmissionController);
export default router;
