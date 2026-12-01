import type { Request, Response, NextFunction } from "express";
import multer from "multer";
import { uploadObject } from "../../../services/storage.service";
import { getMyTraderPassport, getUserPassportFields, submitTraderPassport, type PassportAnswers } from "./trader-passport.service";

function userId(req: Request, res: Response): string | null {
  const id = req.user?.sub;
  if (!id) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return id;
}

export async function listUserPassportFieldsController(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: { fields: await getUserPassportFields() } });
}

export async function getMyPassportController(req: Request, res: Response): Promise<void> {
  const id = userId(req, res);
  if (!id) return;
  res.json({ success: true, data: await getMyTraderPassport(id) });
}

export async function submitMyPassportController(req: Request, res: Response): Promise<void> {
  const id = userId(req, res);
  if (!id) return;
  const body = req.body as { answers?: PassportAnswers };
  if (!body.answers || typeof body.answers !== "object" || Array.isArray(body.answers)) {
    res.status(400).json({ success: false, message: "An answers object is required" });
    return;
  }
  const result = await submitTraderPassport(id, body.answers);
  res.status(201).json({ success: true, message: "Trader Passport submitted successfully", data: result });
}

const fileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);
    if (!allowed.has(file.mimetype)) {
      callback(new Error("Upload a PNG, JPEG, WebP or PDF file."));
      return;
    }
    callback(null, true);
  }
});

export function handleUserPassportUpload(req: Request, res: Response, next: NextFunction): void {
  fileUpload.single("file")(req, res, (error: unknown) => {
    if (error) {
      res.status(400).json({ success: false, message: error instanceof Error ? error.message : "File upload failed" });
      return;
    }
    next();
  });
}

export async function uploadUserPassportFileController(req: Request, res: Response): Promise<void> {
  const id = userId(req, res);
  if (!id) return;
  if (!req.file) {
    res.status(400).json({ success: false, message: "A file is required" });
    return;
  }
  const uploaded = await uploadObject(req.file, "user-passport-files");
  res.status(201).json({ success: true, data: { url: uploaded.url, key: uploaded.key, originalName: uploaded.originalName, size: uploaded.size } });
}
