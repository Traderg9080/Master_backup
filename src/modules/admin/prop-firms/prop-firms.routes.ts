import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { requireAdmin, requireSuperAdmin } from "../../../middleware/auth";
import { validate } from "../../../middleware/validate";
import {
  propFirmActivationSchema,
  propFirmIdParamsSchema,
  propFirmInputSchema,
  propFirmListQuerySchema
} from "./prop-firms.validation";
import {
  activatePropFirmController,
  archivePropFirmController,
  createPropFirmController,
  deletePropFirmPermanentlyController,
  getPropFirmController,
  listPropFirmsController,
  updatePropFirmController,
  uploadPropFirmLogoController
} from "./prop-firms.controller";

const router = Router();

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set(["image/png", "image/jpeg", "image/webp"]);
    if (!allowed.has(file.mimetype)) {
      callback(new Error("Upload PNG, JPEG or WebP logo files only."));
      return;
    }
    callback(null, true);
  }
});

function handleLogoUpload(req: Request, res: Response, next: NextFunction): void {
  logoUpload.single("logo")(req, res, (error: unknown) => {
    if (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Logo upload failed"
      });
      return;
    }
    next();
  });
}

router.post("/uploads", requireAdmin, handleLogoUpload, uploadPropFirmLogoController);
router.get("/", requireAdmin, validate(propFirmListQuerySchema, "query"), listPropFirmsController);
router.get("/:id", requireAdmin, validate(propFirmIdParamsSchema, "params"), getPropFirmController);
router.post("/", requireAdmin, validate(propFirmInputSchema), createPropFirmController);
router.patch("/:id/activation", requireAdmin, validate(propFirmIdParamsSchema, "params"), validate(propFirmActivationSchema), activatePropFirmController);
router.patch("/:id", requireAdmin, validate(propFirmIdParamsSchema, "params"), validate(propFirmInputSchema), updatePropFirmController);
router.delete("/:id/permanent", requireAdmin, requireSuperAdmin, validate(propFirmIdParamsSchema, "params"), deletePropFirmPermanentlyController);
router.delete("/:id", requireAdmin, validate(propFirmIdParamsSchema, "params"), archivePropFirmController);

export default router;
