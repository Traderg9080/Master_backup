import bcrypt from "bcryptjs";
import { prisma } from "../../../../lib/prisma";
import type { RegisterInput } from "./register.validation";

export async function registerUser(input: RegisterInput) {
  const email = input.email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(input.password, 12);

  return prisma.user.create({
    data: {
      name: input.name.trim(),
      email,
      passwordHash,
      status: "ACTIVE"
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
      joinedAt: true,
      createdAt: true
    }
  });
}
