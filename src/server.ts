import app from "./app";
import { env } from "./config/env";
import { prisma } from "./lib/prisma";
import { startSubscriptionExpiryReminderScheduler } from "./modules/admin/subscriptions/subscription-expiry-reminder.scheduler";

const server = app.listen(env.PORT, () => {
  console.log(`TraderWorldAI Admin API listening on http://localhost:${env.PORT}`);
});

const stopExpiryReminderScheduler = startSubscriptionExpiryReminderScheduler();

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received; closing server...`);

  stopExpiryReminderScheduler();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
