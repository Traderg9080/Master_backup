import { Router } from "express";
import { validate } from "../../../../middleware/validate";
import { loginUserRateLimiter } from "../../../../middleware/rate-limit";
import { loginController } from "./login.controller";
import { loginSchema } from "./login.validation";

const router = Router();

router.post("/", loginUserRateLimiter, validate(loginSchema), loginController);

export default router;
