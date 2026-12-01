import type { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { getStoredObjectUrl } from "../../../services/storage.service";
import type { UserListQuery, UserStatusInput } from "./users.validation";

function notFound(): Error & { status: number } {
  return Object.assign(new Error("User not found"), { status: 404 });
}

async function toAdminUser(user: {
  id: string; name: string; email: string; phone: string | null; whatsappNumber: string | null; career: string | null; avatarKey: string | null; country: string | null;
  status: string; planLabel: string; joinedAt: Date; lastLoginAt: Date | null;
  subscriptionEndsAt: Date | null; credits: number; aiRequests: number;
  lastActiveAt: Date | null; emailVerified: boolean;
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    whatsappNumber: user.whatsappNumber,
    career: user.career,
    avatarUrl: user.avatarKey ? await getStoredObjectUrl(user.avatarKey).catch(() => null) : null,
    country: user.country,
    status: user.status,
    plan: user.planLabel,
    joinedAt: user.joinedAt,
    lastLoginAt: user.lastLoginAt,
    subscriptionEndsAt: user.subscriptionEndsAt,
    credits: user.credits,
    aiRequests: user.aiRequests,
    lastActiveAt: user.lastActiveAt,
    emailVerified: user.emailVerified
  };
}

const userSelect = {
  id: true, name: true, email: true, phone: true, whatsappNumber: true, career: true, avatarKey: true, country: true, status: true,
  planLabel: true, joinedAt: true, lastLoginAt: true, subscriptionEndsAt: true,
  credits: true, aiRequests: true, lastActiveAt: true, emailVerified: true
} as const;

export async function listUsers(query: UserListQuery) {
  const where: Prisma.UserWhereInput = {};
  if (query.status !== "ALL") where.status = query.status;
  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: "insensitive" } },
      { email: { contains: query.search, mode: "insensitive" } },
      { id: { contains: query.search, mode: "insensitive" } }
    ];
  }

  const [rows, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      select: userSelect,
      orderBy: { joinedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize
    }),
    prisma.user.count({ where })
  ]);

  return { items: await Promise.all(rows.map(toAdminUser)), total, page: query.page, pageSize: query.pageSize };
}

export async function getUser(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: userSelect });
  if (!user) throw notFound();
  return toAdminUser(user);
}

export async function setUserStatus(id: string, input: UserStatusInput, adminId: string) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.user.findUnique({ where: { id }, select: { status: true } });
    if (!before) throw notFound();
    const user = await tx.user.update({ where: { id }, data: { status: input.status }, select: userSelect });
    await tx.adminAuditLog.create({
      data: {
        adminId,
        action: `SET_STATUS_${input.status}`,
        module: "USERS",
        recordKey: user.id,
        reason: input.reason,
        metadata: { email: user.email, previousStatus: before.status, newStatus: input.status }
      }
    });
    return toAdminUser(user);
  });
}
