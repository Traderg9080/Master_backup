import { Router } from "express";
import { requireUser } from "../../../middleware/auth";
import { validate } from "../../../middleware/validate";
import {
  getMyUserProfileController,
  handleProfileAvatarUpload,
  updateMyUserProfileController,
  uploadMyUserAvatarController
} from "./profile.controller";
import { updateUserProfileSchema } from "./profile.validation";

const router = Router();
router.use(requireUser);
router.get("/", getMyUserProfileController);
router.patch("/", validate(updateUserProfileSchema), updateMyUserProfileController);
router.post("/avatar", handleProfileAvatarUpload, uploadMyUserAvatarController);
export default router;
