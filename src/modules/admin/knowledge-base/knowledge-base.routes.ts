import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { validate } from "../../../middleware/validate";
import {
  knowledgeDeleteParamsSchema,
  knowledgeFaqInputSchema,
  knowledgeIdParamsSchema,
  knowledgeItemInputSchema,
  publishSchema
} from "./knowledge-base.validation";
import {
  createKnowledgeFaqController,
  createKnowledgeItemController,
  deleteKnowledgeRecordController,
  getKnowledgeConfigController,
  reprocessKnowledgeItemController,
  setKnowledgePublicationController,
  updateKnowledgeFaqController,
  updateKnowledgeItemController,
  uploadKnowledgeDocumentController
} from "./knowledge-base.controller";

const router = Router();
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many document uploads. Please try again later." }
});

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 1, parts: 2 },
  fileFilter: (_req, file, callback) => {
    const allowedMimeTypes = new Set([
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "text/plain",
      "text/markdown",
      "application/octet-stream"
    ]);
    const allowedExtensions = new Set(["pdf", "docx", "txt", "md"]);
    const extension = file.originalname.split(".").pop()?.toLowerCase() ?? "";

    if (!allowedExtensions.has(extension) || !allowedMimeTypes.has(file.mimetype)) {
      callback(new Error("Only PDF, DOCX, TXT and MD documents are supported."));
      return;
    }
    callback(null, true);
  }
});

function handleDocumentUpload(req: Request, res: Response, next: NextFunction): void {
  documentUpload.single("file")(req, res, (error: unknown) => {
    if (error) {
      const message = error instanceof Error ? error.message : "Document upload failed.";
      const status = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      res.status(status).json({ success: false, message });
      return;
    }
    next();
  });
}

const reprocessLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many reprocess requests." }
});

router.get("/config", getKnowledgeConfigController);

router.post("/items", validate(knowledgeItemInputSchema), createKnowledgeItemController);
router.patch("/items/:id", validate(knowledgeIdParamsSchema, "params"), validate(knowledgeItemInputSchema), updateKnowledgeItemController);

router.post("/upload", uploadLimiter, handleDocumentUpload, uploadKnowledgeDocumentController);

router.post("/items/:id/reprocess", reprocessLimiter, validate(knowledgeIdParamsSchema, "params"), reprocessKnowledgeItemController);

router.post("/faqs", validate(knowledgeFaqInputSchema), createKnowledgeFaqController);
router.patch("/faqs/:id", validate(knowledgeIdParamsSchema, "params"), validate(knowledgeFaqInputSchema), updateKnowledgeFaqController);

router.patch("/:kind/:id/publication",
  validate(knowledgeDeleteParamsSchema, "params"),
  validate(publishSchema),
  setKnowledgePublicationController
);

router.delete("/:kind/:id", validate(knowledgeDeleteParamsSchema, "params"), deleteKnowledgeRecordController);

export default router;
