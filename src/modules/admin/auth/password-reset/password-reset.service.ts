import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import nodemailer from "nodemailer";
import { prisma } from "../../../../lib/prisma";
import { env, smtpConfigured } from "../../../../config/env";

let resetTableReady: Promise<void> | undefined;

export class PasswordResetEmailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PasswordResetEmailError";
  }
}

function getTransporter() {
  if (!smtpConfigured) {
    throw new PasswordResetEmailError(
      "Password reset email is not configured. Set SMTP_USER and SMTP_APP_PASSWORD in the backend .env file."
    );
  }

  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: {
      user: env.SMTP_USER,
      // Google displays App Passwords with spaces; SMTP expects the compact value.
      pass: env.SMTP_APP_PASSWORD.replace(/\s+/g, "")
    }
  });
}

async function ensureResetTable(): Promise<void> {
  if (!resetTableReady) {
    resetTableReady = (async () => {
      await prisma.$executeRaw`
        CREATE TABLE IF NOT EXISTS public."admin_password_reset_tokens" (
          "token_hash" VARCHAR(64) PRIMARY KEY,
          "admin_id" TEXT NOT NULL,
          "expires_at" TIMESTAMPTZ NOT NULL,
          "used_at" TIMESTAMPTZ NULL,
          "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await prisma.$executeRaw`
        CREATE INDEX IF NOT EXISTS "idx_admin_password_reset_tokens_admin_id"
        ON public."admin_password_reset_tokens" ("admin_id")
      `;
      await prisma.$executeRaw`
        CREATE INDEX IF NOT EXISTS "idx_admin_password_reset_tokens_expires_at"
        ON public."admin_password_reset_tokens" ("expires_at")
      `;
    })().catch((error) => {
      resetTableReady = undefined;
      throw error;
    });
  }

  await resetTableReady;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function sendResetEmail(transporter: ReturnType<typeof nodemailer.createTransport>, input: {
  to: string;
  name: string;
  resetUrl: string;
  expiresMinutes: number;
}): Promise<void> {
  try {
    const safeName = escapeHtml(input.name || "Administrator");
    const safeUrl = escapeHtml(input.resetUrl);
    const from = env.MAIL_FROM || env.SMTP_USER;

    await transporter.sendMail({
      from,
      to: input.to,
      subject: "Reset your TraderWorldAI admin password",
      text: [
        `Hello ${input.name || "Administrator"},`,
        "",
        "We received a request to reset your TraderWorldAI administrator password.",
        `Open this secure link to choose a new password: ${input.resetUrl}`,
        "",
        `This link expires in ${input.expiresMinutes} minutes and can only be used once.`,
        "If you did not request this change, you can safely ignore this email."
      ].join("\n"),
      html: `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:32px;background:#f5f7fb;font-family:Arial,Helvetica,sans-serif;color:#172033">
    <table role="presentation" style="width:100%;max-width:560px;margin:0 auto;background:#fff;border:1px solid #e6eaf0;border-radius:16px;padding:32px">
      <tr><td>
        <p style="margin:0 0 24px;font-size:20px;font-weight:700">TraderWorldAI <span style="color:#8490a3">Admin</span></p>
        <h1 style="font-size:24px;margin:0 0 12px">Reset your password</h1>
        <p style="font-size:14px;line-height:1.6;color:#536176">Hello ${safeName}, we received a request to reset your administrator password.</p>
        <p style="margin:28px 0"><a href="${safeUrl}" style="display:inline-block;padding:13px 22px;background:#172033;color:#fff;text-decoration:none;border-radius:9px;font-weight:600">Reset password</a></p>
        <p style="font-size:13px;line-height:1.6;color:#536176">This link expires in <strong>${input.expiresMinutes} minutes</strong> and can only be used once.</p>
        <p style="font-size:12px;line-height:1.6;color:#7c8798">If you did not request this change, you can safely ignore this email. Your password will not change.</p>
        <p style="font-size:11px;line-height:1.5;color:#9aa3b1;word-break:break-all">If the button does not work, copy this link into your browser:<br>${safeUrl}</p>
      </td></tr>
    </table>
  </body>
</html>`
    });
  } catch (error) {
    throw new PasswordResetEmailError(
      error instanceof Error ? error.message : "Unable to send password reset email."
    );
  }
}

export async function requestAdminPasswordReset(emailInput: string): Promise<void> {
  const transporter = getTransporter();
  try {
    // Verify SMTP before looking up the account so configuration failures have
    // the same response for known and unknown email addresses.
    await transporter.verify();
    await ensureResetTable();
    const email = emailInput.trim().toLowerCase();
    const admin = await prisma.admin.findUnique({ where: { email } });

    // A generic response is returned for unknown, inactive, and active accounts.
    if (!admin || admin.status !== "ACTIVE") return;

    const rawToken = randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);
    const expiresMinutes = env.PASSWORD_RESET_TOKEN_TTL_MINUTES;
    const expiresAt = new Date(Date.now() + expiresMinutes * 60 * 1000);

    await prisma.$executeRaw`
      UPDATE public."admin_password_reset_tokens"
      SET "used_at" = NOW()
      WHERE "admin_id" = ${admin.id} AND "used_at" IS NULL
    `;
    await prisma.$executeRaw`
      DELETE FROM public."admin_password_reset_tokens"
      WHERE "expires_at" < NOW() - INTERVAL '7 days'
         OR "used_at" < NOW() - INTERVAL '7 days'
    `;
    await prisma.$executeRaw`
      INSERT INTO public."admin_password_reset_tokens"
        ("token_hash", "admin_id", "expires_at")
      VALUES (${tokenHash}, ${admin.id}, ${expiresAt})
    `;

    const resetUrl = new URL(env.PASSWORD_RESET_URL);
    resetUrl.searchParams.set("token", rawToken);

    try {
      await sendResetEmail(transporter, {
        to: admin.email,
        name: admin.name,
        resetUrl: resetUrl.toString(),
        expiresMinutes
      });
    } catch (error) {
      await prisma.$executeRaw`
        UPDATE public."admin_password_reset_tokens"
        SET "used_at" = NOW()
        WHERE "token_hash" = ${tokenHash} AND "used_at" IS NULL
      `;
      // Keep the same public response for existing and unknown admin emails.
      // Details are written only to backend logs, never returned to the caller.
      console.error("Password reset email delivery failed:", error instanceof Error ? error.message : error);
    }
  } catch (error) {
    if (error instanceof PasswordResetEmailError) throw error;
    throw new PasswordResetEmailError(
      error instanceof Error ? error.message : "Unable to process the password reset request."
    );
  } finally {
    transporter.close();
  }
}

export async function resetAdminPassword(token: string, newPassword: string): Promise<boolean> {
  await ensureResetTable();
  const tokenHash = hashToken(token);
  const passwordHash = await bcrypt.hash(newPassword, 12);

  return prisma.$transaction(async (tx) => {
    const matches = await tx.$queryRaw<Array<{ admin_id: string }>>`
      SELECT "admin_id"
      FROM public."admin_password_reset_tokens"
      WHERE "token_hash" = ${tokenHash}
        AND "used_at" IS NULL
        AND "expires_at" > NOW()
      FOR UPDATE
    `;

    const match = matches[0];
    if (!match) return false;

    const admin = await tx.admin.findUnique({
      where: { id: match.admin_id },
      select: { id: true, status: true }
    });
    if (!admin || admin.status !== "ACTIVE") return false;

    const claimed = await tx.$executeRaw`
      UPDATE public."admin_password_reset_tokens"
      SET "used_at" = NOW()
      WHERE "token_hash" = ${tokenHash}
        AND "used_at" IS NULL
        AND "expires_at" > NOW()
    `;
    if (claimed !== 1) return false;

    await tx.admin.update({
      where: { id: admin.id },
      data: { passwordHash }
    });

    await tx.adminAuditLog.create({
      data: {
        adminId: admin.id,
        action: "UPDATE",
        module: "ADMIN_AUTH",
        recordKey: admin.id,
        metadata: { reason: "PASSWORD_RESET" }
      }
    });

    // Invalidate every other outstanding reset link for this administrator.
    await tx.$executeRaw`
      UPDATE public."admin_password_reset_tokens"
      SET "used_at" = NOW()
      WHERE "admin_id" = ${admin.id} AND "used_at" IS NULL
    `;

    return true;
  });
}
