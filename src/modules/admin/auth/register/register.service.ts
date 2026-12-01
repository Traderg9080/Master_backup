import bcrypt from "bcryptjs";
import { prisma } from "../../../../lib/prisma";
import type { RegisterInput } from "./register.validation";

export async function registerAdmin(input: RegisterInput, createdById: string) {
  const email = input.email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(input.password, 12);

  return prisma.$transaction(async (tx) => {
    const admin = await tx.admin.create({
      data: {
        name: input.name.trim(),
        email,
        passwordHash,
        role: "ADMIN",
        status: "ACTIVE",
        createdById
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        createdAt: true
      }
    });

    await tx.adminAuditLog.create({
      data: {
        adminId: createdById,
        action: "CREATE_ADMIN",
        module: "ADMIN_AUTH",
        recordKey: admin.id,
        metadata: { createdAdminEmail: admin.email }
      }
    });

    return admin;
  });
}
