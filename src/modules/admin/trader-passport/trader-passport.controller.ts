import type { Request, Response, NextFunction } from "express";
import multer from "multer";
import { uploadObject } from "../../../services/storage.service";
import {
  createPassportField, deletePassportField, getPassportSubmission,
  listPassportFields, listPassportSubmissions, reorderPassportFields, updatePassportField
} from "./trader-passport.service";
import type { PassportFieldInput, SubmissionListQuery } from "./trader-passport.validation";

export async function listFieldsController(_req: Request, res: Response): Promise<void> {
  res.json(await listPassportFields());
}
export async function createFieldController(req: Request, res: Response): Promise<void> {
  res.status(201).json(await createPassportField(req.body as PassportFieldInput));
}
export async function updateFieldController(req: Request, res: Response): Promise<void> {
  res.json(await updatePassportField(String(req.params.id), req.body as PassportFieldInput));
}
export async function deleteFieldController(req: Request, res: Response): Promise<void> {
  await deletePassportField(String(req.params.id));
  res.status(204).send();
}
export async function reorderFieldsController(req: Request, res: Response): Promise<void> {
  await reorderPassportFields((req.body as { fieldIds: string[] }).fieldIds);
  res.json({ success: true });
}
export async function listSubmissionsController(req: Request, res: Response): Promise<void> {
  res.json(await listPassportSubmissions(req.query as unknown as SubmissionListQuery));
}
export async function getSubmissionController(req: Request, res: Response): Promise<void> {
  res.json(await getPassportSubmission(String(req.params.id)));
}

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.mimetype)) {
      callback(new Error("Upload PNG, JPEG or WebP images only."));
      return;
    }
    callback(null, true);
  }
});
export function handlePassportImageUpload(req: Request, res: Response, next: NextFunction): void {
  imageUpload.single("image")(req, res, (error: unknown) => {
    if (error) {
      res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Image upload failed" });
      return;
    }
    next();
  });
}
export async function uploadPassportImageController(req: Request, res: Response): Promise<void> {
  if (!req.file) {
    res.status(400).json({ success: false, message: "Image file is required" });
    return;
  }
  const uploaded = await uploadObject(req.file, "passport-fields");
  res.status(201).json({ url: uploaded.url, key: uploaded.key });
}
