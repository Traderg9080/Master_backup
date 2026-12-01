import bcrypt from "bcryptjs";
import jwt, { type SignOptions } from "jsonwebtoken";
import { Prisma, type Admin } from "@prisma/client";
import { prisma } from "../../../../lib/prisma";
import { env } from "../../../../config/env";
import type { LoginInput } from "./login.validation";

export interface LoginResult {
  accessToken: string;
  admin: Pick<Admin, "id" | "name" | "email" | "role" | "status" | "lastLoginAt">;
}

const isBcryptHash = (value: string): boolean =>
  /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(value);

async function provisionBootstrapAdmin(email: string, password: string): Promise<Admin | null> {
  if (email !== env.ADMIN_EMAIL.toLowerCase()) return null;
  if (!isBcryptHash(env.ADMIN_PASSWORD_HASH)) return null;

  const currentAdminCount = await prisma.admin.count();
  if (currentAdminCount !== 0) return null;

  const passwordMatches = await bcrypt.compare(password, env.ADMIN_PASSWORD_HASH);
  if (!passwordMatches) return null;

  try {
    return await prisma.admin.create({
      data: {
        name: env.ADMIN_NAME,
        email,
        passwordHash: env.ADMIN_PASSWORD_HASH,
        role: "SUPER_ADMIN",
        status: "ACTIVE"
      }
    });
  } catch (error) {
    // A concurrent first login may have created this bootstrap account.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return prisma.admin.findUnique({ where: { email } });
    }
    throw error;
  }
}

export async function authenticateAdmin(input: LoginInput): Promise<LoginResult | null> {
  const email = input.email.trim().toLowerCase();
  let admin = await prisma.admin.findUnique({ where: { email } });

  if (!admin) {
    admin = await provisionBootstrapAdmin(email, input.password);
  }

  if (!admin || admin.status !== "ACTIVE") return null;

  const passwordMatches = await bcrypt.compare(input.password, admin.passwordHash);
  if (!passwordMatches) return null;

  const updated = await prisma.admin.update({
    where: { id: admin.id },
    data: { lastLoginAt: new Date() },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      lastLoginAt: true
    }
  });

  await prisma.adminAuditLog.create({
    data: {
      adminId: updated.id,
      action: "LOGIN",
      module: "ADMIN_AUTH",
      recordKey: updated.id
    }
  });

  const signOptions: SignOptions = {
    subject: updated.id,
    expiresIn: env.JWT_EXPIRES_IN as SignOptions["expiresIn"]
  };

  const accessToken = jwt.sign(
    { email: updated.email, role: updated.role },
    env.JWT_SECRET,
    signOptions
  );

  return { accessToken, admin: updated };
}
