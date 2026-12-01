import { prisma } from "../../../lib/prisma";

const TWO_DAYS_MS = 48 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Creates one persistent in-app notification per subscription expiry cycle.
 * The unique key includes expiresAt, so a renewed subscription can be reminded
 * again without duplicating reminders for the same expiry date.
 */
export async function runSubscriptionExpiryReminderSweep(now = new Date()): Promise<number> {
  const expiresBefore = new Date(now.getTime() + TWO_DAYS_MS);
  const subscriptions = await prisma.userSubscription.findMany({
    where: {
      status: "ACTIVE",
      expiresAt: { gt: now, lte: expiresBefore },
      user: { is: { status: "ACTIVE" } },
    },
    select: { id: true, userId: true, planName: true, expiresAt: true },
  });

  if (!subscriptions.length) return 0;

  const rows = subscriptions.map((subscription) => {
    const remainingMs = subscription.expiresAt.getTime() - now.getTime();
    const daysLeft = Math.max(1, Math.ceil(remainingMs / 86_400_000));
    const expiryText = subscription.expiresAt.toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    });

    return {
      userId: subscription.userId,
      title: `${subscription.planName} plan expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
      message: `Your ${subscription.planName} plan is scheduled to expire on ${expiryText}. Renew before the expiry time to keep access to your subscribed modules.`,
      type: "SUBSCRIPTION_EXPIRY",
      href: "/dashboard/subscriptions",
      senderLabel: "Trader World AI",
      dedupeKey: `subscription-expiry-2d:${subscription.id}:${subscription.expiresAt.getTime()}`,
    };
  });

  const inserted = await prisma.userNotification.createMany({ data: rows, skipDuplicates: true });
  if (inserted.count > 0) {
    console.log(`[subscription-reminders] created ${inserted.count} expiry reminder(s)`);
  }
  return inserted.count;
}

export function startSubscriptionExpiryReminderScheduler(): () => void {
  let stopped = false;
  const sweep = async () => {
    if (stopped) return;
    try {
      await runSubscriptionExpiryReminderSweep();
    } catch (error) {
      console.error("[subscription-reminders] sweep failed", error);
    }
  };

  void sweep();
  const timer = setInterval(() => void sweep(), SWEEP_INTERVAL_MS);
  timer.unref?.();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
