import { prisma } from "../../../lib/prisma";

function serviceError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

/** Send a manually composed, persistent in-app message to an active subscriber. */
export async function sendActiveSubscriptionReminder(
  subscriptionId: string,
  message: string,
  adminId: string,
) {
  const subscription = await prisma.userSubscription.findUnique({
    where: { id: subscriptionId },
    include: {
      user: { select: { id: true, name: true, email: true, status: true } },
    },
  });

  if (!subscription) throw serviceError("Subscription record not found.", 404);
  if (subscription.status !== "ACTIVE" || subscription.expiresAt <= new Date()) {
    throw serviceError("A reminder can only be sent for an active, unexpired subscription.", 409);
  }
  if (subscription.user.status !== "ACTIVE") {
    throw serviceError("This user account is not active, so an in-app reminder cannot be delivered.", 409);
  }

  const cleanMessage = message.trim();
  if (cleanMessage.length < 5 || cleanMessage.length > 2000) {
    throw serviceError("Reminder message must contain 5–2000 characters.", 400);
  }

  const notification = await prisma.$transaction(async (tx) => {
    const created = await tx.userNotification.create({
      data: {
        userId: subscription.userId,
        title: `Message from Trader World AI about your ${subscription.planName} plan`,
        message: cleanMessage,
        type: "ADMIN_SUBSCRIPTION_REMINDER",
        href: "/dashboard/subscriptions",
        senderLabel: "Trader World AI Admin",
      },
    });

    await tx.adminAuditLog.create({
      data: {
        adminId,
        action: "SEND_SUBSCRIPTION_REMINDER",
        module: "SUBSCRIPTIONS",
        recordKey: subscription.id,
        metadata: {
          notificationId: created.id,
          userId: subscription.userId,
          planName: subscription.planName,
          expiresAt: subscription.expiresAt.toISOString(),
        },
      },
    });

    return created;
  });

  return {
    notification: { id: notification.id, createdAt: notification.createdAt.toISOString() },
    user: subscription.user,
    subscription: {
      id: subscription.id,
      planName: subscription.planName,
      expiresAt: subscription.expiresAt.toISOString(),
    },
  };
}
