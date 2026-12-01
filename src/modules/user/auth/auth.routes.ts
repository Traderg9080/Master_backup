import { Router } from "express";
import { requireUser } from "../../../middleware/auth";
import loginRoutes from "./login/login.routes";
import registerRoutes from "./register/register.routes";
import { meController, logoutController } from "./login/login.controller";

const router = Router();

router.use("/register", registerRoutes);
router.use("/login", loginRoutes);
router.get("/me", requireUser, meController);
router.post("/logout", logoutController);

export default router;
