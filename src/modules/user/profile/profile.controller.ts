import type { Request, Response, NextFunction } from "express";
import multer from "multer";
import { uploadObject } from "../../../services/storage.service";
import {
  getMyUserProfile,
  updateMyUserAvatar,
  updateMyUserProfile
} from "./profile.service";
import type { UpdateUserProfileInput } from "./profile.validation";

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
    if (!allowed.has(file.mimetype)) {
      callback(new Error("Profile photos must be JPG, PNG or WebP images."));
      return;
    }
    callback(null, true);
  }
});

export function handleProfileAvatarUpload(req: Request, res: Response, next: NextFunction): void {
  avatarUpload.single("file")(req, res, (error: unknown) => {
    if (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Profile photo upload failed."
      });
      return;
    }
    next();
  });
}

function getUserId(req: Request, res: Response): string | null {
  const id = req.user?.sub;
  if (!id) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return id;
}

export async function getMyUserProfileController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  const user = await getMyUserProfile(userId);
  res.json({ success: true, data: { user } });
}

export async function updateMyUserProfileController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  const user = await updateMyUserProfile(userId, req.body as UpdateUserProfileInput);
  res.json({ success: true, message: "Profile updated successfully", data: { user } });
}

export async function uploadMyUserAvatarController(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req, res);
  if (!userId) return;
  if (!req.file) {
    res.status(400).json({ success: false, message: "Choose a profile photo to upload." });
    return;
  }
  const uploaded = await uploadObject(req.file, "user-profile-photos");
  const user = await updateMyUserAvatar(userId, uploaded.key);
  res.status(201).json({ success: true, message: "Profile photo updated", data: { user } });
}
