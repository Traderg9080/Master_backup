import { prisma } from "../../../lib/prisma";

export async function createUserNotification(input: { userId: string; title: string; message: string; type: string; href?: string; senderLabel?: string; dedupeKey?: string }) {
  const data = { ...input, href: input.href ?? null, senderLabel: input.senderLabel ?? "Trader Bridge", dedupeKey: input.dedupeKey ?? null };
  if (data.dedupeKey) {
    await prisma.userNotification.createMany({ data: [data], skipDuplicates: true });
    return;
  }
  await prisma.userNotification.create({ data });
}

export async function listUserNotifications(userId: string) {
  const [notifications, unreadCount] = await Promise.all([
    prisma.userNotification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { id: true, title: true, message: true, type: true, href: true, senderLabel: true, readAt: true, createdAt: true },
    }),
    prisma.userNotification.count({ where: { userId, readAt: null } }),
  ]);
  return {
    notifications: notifications.map((item) => ({ ...item, createdAt: item.createdAt.toISOString(), readAt: item.readAt?.toISOString() ?? null })),
    unreadCount,
  };
}

export async function markUserNotificationRead(userId: string, id: string) {
  const result = await prisma.userNotification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updated: result.count > 0 };
}

export async function markAllUserNotificationsRead(userId: string) {
  const result = await prisma.userNotification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updatedCount: result.count };
}
