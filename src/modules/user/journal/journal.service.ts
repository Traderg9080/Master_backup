import { prisma } from "../../../lib/prisma";

function httpError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

async function ensureActiveUser(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true } });
  if (!user || user.status !== "ACTIVE") throw httpError("User account is unavailable.", 401);
}

export async function listJournalEntries(userId: string) {
  await ensureActiveUser(userId);
  const rows = await prisma.userJournalEntry.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, text: true, createdAt: true }
  });
  return rows.map((row) => ({ id: row.id, text: row.text, date: row.createdAt.toISOString() }));
}

export async function createJournalEntry(userId: string, text: string) {
  await ensureActiveUser(userId);
  const row = await prisma.userJournalEntry.create({
    data: { userId, text: text.trim() },
    select: { id: true, text: true, createdAt: true }
  });
  return { id: row.id, text: row.text, date: row.createdAt.toISOString() };
}

export async function deleteJournalEntry(userId: string, entryId: string): Promise<void> {
  await ensureActiveUser(userId);
  const result = await prisma.userJournalEntry.deleteMany({ where: { id: entryId, userId } });
  if (result.count === 0) throw httpError("Journal entry not found.", 404);
}
