import { Router } from "express";
import { registerUserRateLimiter } from "../../../../middleware/rate-limit";
import { validate } from "../../../../middleware/validate";
import { registerController } from "./register.controller";
import { registerSchema } from "./register.validation";

const router = Router();

router.post("/", registerUserRateLimiter, validate(registerSchema), registerController);

export default router;
