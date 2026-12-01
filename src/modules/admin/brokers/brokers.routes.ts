import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { requireAdmin, requireSuperAdmin } from "../../../middleware/auth";
import { validate } from "../../../middleware/validate";
import {
  brokerActivationSchema,
  brokerIdParamsSchema,
  brokerInputSchema,
  brokerListQuerySchema
} from "./brokers.validation";
import {
  archiveBrokerController,
  createBrokerController,
  deleteBrokerPermanentlyController,
  getBrokerController,
  listBrokersController,
  setBrokerActivationController,
  updateBrokerController,
  uploadBrokerLogoController
} from "./brokers.controller";

const router = Router();
const allowedLogoTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!allowedLogoTypes.has(file.mimetype)) {
      callback(new Error("Upload PNG, JPEG or WebP logo files only."));
      return;
    }
    callback(null, true);
  }
});

function handleLogoUpload(req: Request, res: Response, next: NextFunction): void {
  logoUpload.single("logo")(req, res, (error: unknown) => {
    if (error) {
      const message = error instanceof Error ? error.message : "Logo upload failed";
      res.status(400).json({ success: false, message });
      return;
    }
    next();
  });
}

// Keep logo upload under /admin/brokers/uploads to match the existing frontend service.
router.post("/uploads", requireAdmin, handleLogoUpload, uploadBrokerLogoController);

router.get("/", requireAdmin, validate(brokerListQuerySchema, "query"), listBrokersController);
router.get("/:id", requireAdmin, validate(brokerIdParamsSchema, "params"), getBrokerController);
router.post("/", requireAdmin, validate(brokerInputSchema), createBrokerController);
router.patch("/:id/activation", requireAdmin, validate(brokerIdParamsSchema, "params"), validate(brokerActivationSchema), setBrokerActivationController);
router.patch("/:id", requireAdmin, validate(brokerIdParamsSchema, "params"), validate(brokerInputSchema), updateBrokerController);

// Archiving is the frontend's DELETE /admin/brokers/:id action.
router.delete("/:id/permanent", requireAdmin, requireSuperAdmin, validate(brokerIdParamsSchema, "params"), deleteBrokerPermanentlyController);
router.delete("/:id", requireAdmin, validate(brokerIdParamsSchema, "params"), archiveBrokerController);

export default router;
