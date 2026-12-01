import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt, { type SignOptions } from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env";
import { requireAdmin } from "../middleware/auth";

const router = Router();
const loginSchema = z.object({ email:z.string().email(), password:z.string().min(8).max(128) });

router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({success:false,message:"Valid email and password are required"}); return; }
  const { email, password } = parsed.data;
  const emailMatches = email.toLowerCase() === env.ADMIN_EMAIL.toLowerCase();
  const passwordMatches = emailMatches && await bcrypt.compare(password, env.ADMIN_PASSWORD_HASH);
  if (!passwordMatches) { res.status(401).json({success:false,message:"Invalid email or password"}); return; }
  const token = jwt.sign({ email, role:"ADMIN" }, env.JWT_SECRET, { subject:email, expiresIn:env.JWT_EXPIRES_IN as SignOptions["expiresIn"] });
  res.cookie("twai_admin_token", token, { httpOnly:true, secure:env.NODE_ENV === "production", sameSite:"lax", maxAge:8*60*60*1000, path:"/" });
  res.json({success:true,data:{accessToken:token,tokenType:"Bearer",expiresIn:env.JWT_EXPIRES_IN,admin:{email,role:"ADMIN"}}});
});

router.get("/me", requireAdmin, (req,res) => res.json({success:true,data:{email:req.admin?.email,role:req.admin?.role}}));
router.post("/logout", (_req,res) => { res.clearCookie("twai_admin_token", {path:"/"}); res.json({success:true}); });
router.post("/register", (_req,res) => res.status(403).json({success:false,message:"Admin self-registration is disabled. Configure the bootstrap admin through environment variables."}));
router.post("/forgot-password", (_req,res) => res.status(501).json({success:false,message:"Password reset delivery is not configured. Use the secure admin credential rotation procedure."}));
router.post("/reset-password", (_req,res) => res.status(501).json({success:false,message:"Password reset token delivery is not configured. Ask an administrator to rotate the bootstrap credential securely."}));
export default router;
