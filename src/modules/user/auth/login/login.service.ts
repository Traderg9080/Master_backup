import bcrypt from "bcryptjs";
import jwt, { type SignOptions } from "jsonwebtoken";
import { prisma } from "../../../../lib/prisma";
import { env } from "../../../../config/env";
import type { LoginInput } from "./login.validation";

export async function authenticateUser(input: LoginInput) {
  const email = input.email.trim().toLowerCase();

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.status !== "ACTIVE") return null;

  const passwordMatches = await bcrypt.compare(input.password, user.passwordHash);
  if (!passwordMatches) return null;

  const updatedUser = await prisma.user.update({
    where: { id: user.id },
    data: {
      lastLoginAt: new Date(),
      lastActiveAt: new Date()
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      country: true,
      status: true,
      planLabel: true,
      credits: true,
      emailVerified: true,
      lastLoginAt: true,
      joinedAt: true
    }
  });

  const signOptions: SignOptions = {
    subject: updatedUser.id,
    expiresIn: env.JWT_EXPIRES_IN as SignOptions["expiresIn"]
  };

  const accessToken = jwt.sign(
    { email: updatedUser.email, role: "USER" },
    env.JWT_SECRET,
    signOptions
  );

  return { accessToken, user: updatedUser };
}
