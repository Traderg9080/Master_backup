import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import type { z } from "zod";
import type { createPollSchema, updatePollSchema } from "./polling.validation";

type CreatePollInput = z.infer<typeof createPollSchema>;
type UpdatePollInput = z.infer<typeof updatePollSchema>;
type PollRow = {
  id: string; question: string; description: string; category: string; status: string;
  banner_image: string | null; icon: string | null; theme_color: string | null;
  starts_at: Date | null; ends_at: Date | null; allow_multiple: boolean; show_results: boolean;
  created_by: string; created_at: Date; updated_at: Date;
};
type OptionRow = { id: string; poll_id: string; label: string; position: number; votes: number; image_data: string | null };
type VoteRow = { poll_id: string; option_id: string };

let pollingTablesReady: Promise<void> | undefined;

function apiError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

/** Additive PostgreSQL setup. The supplied backend uses Neon/PostgreSQL and this
 * follows the existing password-reset service's create-table-if-missing pattern. */
export async function ensurePollingTables(): Promise<void> {
  if (!pollingTablesReady) {
    pollingTablesReady = (async () => {
      await prisma.$executeRaw`
        CREATE TABLE IF NOT EXISTS public."polls" (
          "id" TEXT PRIMARY KEY,
          "question" VARCHAR(240) NOT NULL,
          "description" TEXT NOT NULL DEFAULT '',
          "category" VARCHAR(80) NOT NULL DEFAULT 'General',
          "status" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
          "starts_at" TIMESTAMPTZ NULL,
          "ends_at" TIMESTAMPTZ NULL,
          "allow_multiple" BOOLEAN NOT NULL DEFAULT FALSE,
          "show_results" BOOLEAN NOT NULL DEFAULT FALSE,
          "created_by" TEXT NOT NULL,
          "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await prisma.$executeRaw`
        CREATE TABLE IF NOT EXISTS public."poll_options" (
          "id" TEXT PRIMARY KEY,
          "poll_id" TEXT NOT NULL REFERENCES public."polls"("id") ON DELETE CASCADE,
          "label" VARCHAR(160) NOT NULL,
          "position" INTEGER NOT NULL DEFAULT 0
        )
      `;
      await prisma.$executeRaw`
        CREATE TABLE IF NOT EXISTS public."poll_ballots" (
          "id" TEXT PRIMARY KEY,
          "poll_id" TEXT NOT NULL REFERENCES public."polls"("id") ON DELETE CASCADE,
          "user_id" TEXT NOT NULL,
          "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT "poll_ballots_poll_user_unique" UNIQUE ("poll_id", "user_id")
        )
      `;
      await prisma.$executeRaw`
        CREATE TABLE IF NOT EXISTS public."poll_ballot_options" (
          "id" TEXT PRIMARY KEY,
          "ballot_id" TEXT NOT NULL REFERENCES public."poll_ballots"("id") ON DELETE CASCADE,
          "option_id" TEXT NOT NULL REFERENCES public."poll_options"("id") ON DELETE CASCADE,
          CONSTRAINT "poll_ballot_options_ballot_option_unique" UNIQUE ("ballot_id", "option_id")
        )
      `;
      await prisma.$executeRaw`ALTER TABLE public."polls" ADD COLUMN IF NOT EXISTS "banner_image" TEXT NULL`;
      await prisma.$executeRaw`ALTER TABLE public."polls" ADD COLUMN IF NOT EXISTS "icon" VARCHAR(16) NULL`;
      await prisma.$executeRaw`ALTER TABLE public."polls" ADD COLUMN IF NOT EXISTS "theme_color" VARCHAR(16) NULL`;
      await prisma.$executeRaw`ALTER TABLE public."poll_options" ADD COLUMN IF NOT EXISTS "image_data" TEXT NULL`;
      await prisma.$executeRaw`CREATE INDEX IF NOT EXISTS "idx_polls_status_dates" ON public."polls" ("status", "starts_at", "ends_at")`;
      await prisma.$executeRaw`CREATE INDEX IF NOT EXISTS "idx_poll_options_poll_position" ON public."poll_options" ("poll_id", "position")`;
      await prisma.$executeRaw`CREATE INDEX IF NOT EXISTS "idx_poll_ballots_poll" ON public."poll_ballots" ("poll_id", "created_at" DESC)`;
    })().catch((error) => {
      pollingTablesReady = undefined;
      throw error;
    });
  }
  await pollingTablesReady;
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

async function notifyUsersPollPublished(pollId: string, question: string): Promise<void> {
  const users = await prisma.user.findMany({ where: { status: "ACTIVE" }, select: { id: true } });
  if (!users.length) return;
  await prisma.userNotification.createMany({
    data: users.map((user) => ({
      userId: user.id,
      title: "A new Trader Bridge poll is available",
      message: question,
      type: "POLL_PUBLISHED",
      href: "/dashboard/polls-voting",
      senderLabel: "Trader Bridge Polls",
      dedupeKey: `poll-published:${pollId}:${user.id}`,
    })),
    skipDuplicates: true,
  });
}

async function getPollRows(where: Prisma.Sql): Promise<PollRow[]> {
  await ensurePollingTables();
  return prisma.$queryRaw<PollRow[]>(Prisma.sql`
    SELECT p."id", p."question", p."description", p."category", p."status",
      p."starts_at", p."ends_at", p."allow_multiple", p."show_results",
      p."banner_image", p."icon", p."theme_color", p."created_by", p."created_at", p."updated_at"
    FROM public."polls" p ${where}
    ORDER BY p."created_at" DESC
  `);
}

async function getOptionRows(pollIds: string[]): Promise<OptionRow[]> {
  if (!pollIds.length) return [];
  return prisma.$queryRaw<OptionRow[]>(Prisma.sql`
    SELECT o."id", o."poll_id", o."label", o."position", o."image_data",
      COUNT(bo."id")::int AS "votes"
    FROM public."poll_options" o
    LEFT JOIN public."poll_ballot_options" bo ON bo."option_id" = o."id"
    WHERE o."poll_id" IN (${Prisma.join(pollIds)})
    GROUP BY o."id", o."poll_id", o."label", o."position", o."image_data"
    ORDER BY o."poll_id", o."position" ASC
  `);
}

function presentPoll(row: PollRow, options: OptionRow[], extras: {
  totalVotes: number; hasVoted?: boolean; myOptionIds?: string[]; voterCount?: number;
} = { totalVotes: 0 }) {
  const pollOptions = options.filter((option) => option.poll_id === row.id).map((option) => ({
    id: option.id, label: option.label, position: option.position, votes: Number(option.votes),
    imageData: option.image_data
  }));
  return {
    id: row.id,
    question: row.question,
    description: row.description,
    category: row.category,
    status: row.status,
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    allowMultiple: row.allow_multiple,
    showResults: row.show_results,
    bannerImage: row.banner_image,
    icon: row.icon,
    themeColor: row.theme_color,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    totalVotes: extras.totalVotes,
    voterCount: extras.voterCount ?? extras.totalVotes,
    options: pollOptions,
    hasVoted: extras.hasVoted ?? false,
    myOptionIds: extras.myOptionIds ?? [],
    resultsVisible: row.show_results || (extras.hasVoted ?? false)
  };
}

export async function listAdminPolls() {
  const rows = await getPollRows(Prisma.empty);
  const options = await getOptionRows(rows.map((row) => row.id));
  const ballotCounts = rows.length ? await prisma.$queryRaw<Array<{ poll_id: string; total: number }>>(Prisma.sql`
    SELECT "poll_id", COUNT(*)::int AS "total" FROM public."poll_ballots"
    WHERE "poll_id" IN (${Prisma.join(rows.map((row) => row.id))}) GROUP BY "poll_id"
  `) : [];
  const counts = new Map(ballotCounts.map((item) => [item.poll_id, Number(item.total)]));
  return { success: true, data: { polls: rows.map((row) => presentPoll(row, options, { totalVotes: counts.get(row.id) ?? 0 })) } };
}

export async function getAdminPoll(pollId: string) {
  const rows = await getPollRows(Prisma.sql`WHERE p."id" = ${pollId}`);
  if (!rows[0]) throw apiError("Poll not found.", 404);
  const options = await getOptionRows([pollId]);
  const counts = await prisma.$queryRaw<Array<{ total: number }>>`
    SELECT COUNT(*)::int AS "total" FROM public."poll_ballots" WHERE "poll_id" = ${pollId}
  `;
  return presentPoll(rows[0], options, { totalVotes: Number(counts[0]?.total ?? 0) });
}

export async function createAdminPoll(input: CreatePollInput, adminId: string) {
  await ensurePollingTables();
  const id = randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO public."polls" (
        "id", "question", "description", "category", "status", "starts_at", "ends_at",
        "allow_multiple", "show_results", "banner_image", "icon", "theme_color", "created_by"
      ) VALUES (
        ${id}, ${input.question}, ${input.description ?? ""}, ${input.category ?? "General"},
        ${input.status ?? "DRAFT"}, ${input.startsAt ? new Date(input.startsAt) : null},
        ${input.endsAt ? new Date(input.endsAt) : null}, ${input.allowMultiple ?? false},
        ${input.showResults ?? false}, ${input.bannerImage ?? null}, ${input.icon ?? null},
        ${input.themeColor ?? null}, ${adminId}
      )
    `;
    for (const [position, label] of input.options.entries()) {
      await tx.$executeRaw`INSERT INTO public."poll_options" ("id", "poll_id", "label", "position", "image_data") VALUES (${randomUUID()}, ${id}, ${label.trim()}, ${position}, ${input.optionImages?.[position] ?? null})`;
    }
  });
  await prisma.adminAuditLog.create({ data: { adminId, action: "CREATE", module: "POLLING", recordKey: id, metadata: { question: input.question } } });
  if ((input.status ?? "DRAFT") === "ACTIVE") await notifyUsersPollPublished(id, input.question);
  return { success: true, data: { poll: await getAdminPoll(id) } };
}

export async function updateAdminPoll(pollId: string, input: UpdatePollInput, adminId: string) {
  const currentRows = await getPollRows(Prisma.sql`WHERE p."id" = ${pollId}`);
  const current = currentRows[0];
  if (!current) throw apiError("Poll not found.", 404);

  const question = input.question ?? current.question;
  const description = input.description ?? current.description;
  const category = input.category ?? current.category;
  const status = input.status ?? current.status;
  const startsAt = input.startsAt === undefined ? current.starts_at : input.startsAt ? new Date(input.startsAt) : null;
  const endsAt = input.endsAt === undefined ? current.ends_at : input.endsAt ? new Date(input.endsAt) : null;
  const allowMultiple = input.allowMultiple ?? current.allow_multiple;
  const showResults = input.showResults ?? current.show_results;
  const bannerImage = input.bannerImage === undefined ? current.banner_image : input.bannerImage;
  const icon = input.icon === undefined ? current.icon : input.icon;
  const themeColor = input.themeColor === undefined ? current.theme_color : input.themeColor;
  if (startsAt && endsAt && endsAt <= startsAt) throw apiError("End time must be later than start time.", 400);

  await prisma.$transaction(async (tx) => {
    if (input.options) {
      const ballots = await tx.$queryRaw<Array<{ total: number }>>`
        SELECT COUNT(*)::int AS "total" FROM public."poll_ballots" WHERE "poll_id" = ${pollId}
      `;
      if (Number(ballots[0]?.total ?? 0) > 0) throw apiError("Options cannot be changed after users have voted. Create a new poll for new choices.", 409);
      await tx.$executeRaw`DELETE FROM public."poll_options" WHERE "poll_id" = ${pollId}`;
      for (const [position, label] of input.options.entries()) {
        await tx.$executeRaw`INSERT INTO public."poll_options" ("id", "poll_id", "label", "position", "image_data") VALUES (${randomUUID()}, ${pollId}, ${label.trim()}, ${position}, ${input.optionImages?.[position] ?? null})`;
      }
    }
    await tx.$executeRaw`
      UPDATE public."polls" SET
        "question" = ${question}, "description" = ${description}, "category" = ${category},
        "status" = ${status}, "starts_at" = ${startsAt}, "ends_at" = ${endsAt},
        "allow_multiple" = ${allowMultiple}, "show_results" = ${showResults},
        "banner_image" = ${bannerImage}, "icon" = ${icon}, "theme_color" = ${themeColor}, "updated_at" = NOW()
      WHERE "id" = ${pollId}
    `;
  });
  await prisma.adminAuditLog.create({ data: { adminId, action: "UPDATE", module: "POLLING", recordKey: pollId, metadata: { question, status } } });
  if (current.status !== "ACTIVE" && status === "ACTIVE") await notifyUsersPollPublished(pollId, question);
  return { success: true, data: { poll: await getAdminPoll(pollId) } };
}

export async function archiveAdminPoll(pollId: string, adminId: string) {
  await ensurePollingTables();
  const updated = await prisma.$executeRaw`
    UPDATE public."polls" SET "status" = 'ARCHIVED', "updated_at" = NOW() WHERE "id" = ${pollId}
  `;
  if (updated === 0) throw apiError("Poll not found.", 404);
  await prisma.adminAuditLog.create({ data: { adminId, action: "ARCHIVE", module: "POLLING", recordKey: pollId } });
  return { success: true, message: "Poll archived." };
}

export async function listUserPolls(userId: string) {
  const rows = await getPollRows(Prisma.sql`
    WHERE p."status" = 'ACTIVE'
      AND (p."starts_at" IS NULL OR p."starts_at" <= NOW())
      AND (p."ends_at" IS NULL OR p."ends_at" > NOW())
  `);
  const ids = rows.map((row) => row.id);
  const options = await getOptionRows(ids);
  const ballots = ids.length ? await prisma.$queryRaw<VoteRow[]>(Prisma.sql`
    SELECT b."poll_id", bo."option_id"
    FROM public."poll_ballots" b
    JOIN public."poll_ballot_options" bo ON bo."ballot_id" = b."id"
    WHERE b."user_id" = ${userId} AND b."poll_id" IN (${Prisma.join(ids)})
  `) : [];
  const selectedByPoll = new Map<string, string[]>();
  for (const ballot of ballots) selectedByPoll.set(ballot.poll_id, [...(selectedByPoll.get(ballot.poll_id) ?? []), ballot.option_id]);
  const ballotCounts = ids.length ? await prisma.$queryRaw<Array<{ poll_id: string; total: number }>>(Prisma.sql`
    SELECT "poll_id", COUNT(*)::int AS "total" FROM public."poll_ballots"
    WHERE "poll_id" IN (${Prisma.join(ids)}) GROUP BY "poll_id"
  `) : [];
  const counts = new Map(ballotCounts.map((item) => [item.poll_id, Number(item.total)]));
  return {
    success: true,
    data: {
      polls: rows.map((row) => {
        const myOptionIds = selectedByPoll.get(row.id) ?? [];
        return presentPoll(row, options, {
          totalVotes: counts.get(row.id) ?? 0,
          hasVoted: myOptionIds.length > 0,
          myOptionIds
        });
      })
    }
  };
}

export async function submitUserVote(pollId: string, userId: string, optionIdsInput: string[]) {
  await ensurePollingTables();
  const optionIds = [...new Set(optionIdsInput)];
  const poll = await prisma.$transaction(async (tx) => {
    const polls = await tx.$queryRaw<Array<PollRow>>`
      SELECT "id", "question", "description", "category", "status", "starts_at", "ends_at",
        "allow_multiple", "show_results", "banner_image", "icon", "theme_color", "created_by", "created_at", "updated_at"
      FROM public."polls" WHERE "id" = ${pollId} FOR UPDATE
    `;
    const current = polls[0];
    if (!current || current.status !== "ACTIVE") throw apiError("This poll is not available for voting.", 404);
    const now = Date.now();
    if (current.starts_at && current.starts_at.getTime() > now) throw apiError("Voting has not started yet.", 409);
    if (current.ends_at && current.ends_at.getTime() <= now) throw apiError("Voting has closed.", 409);
    if (!current.allow_multiple && optionIds.length !== 1) throw apiError("Select exactly one option for this poll.", 400);

    const existing = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM public."poll_ballots" WHERE "poll_id" = ${pollId} AND "user_id" = ${userId} LIMIT 1
    `;
    if (existing.length) throw apiError("You have already voted in this poll.", 409);

    const validOptions = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM public."poll_options" WHERE "poll_id" = ${pollId} AND "id" IN (${Prisma.join(optionIds)})
    `);
    if (validOptions.length !== optionIds.length) throw apiError("One or more selected options do not belong to this poll.", 400);

    const ballotId = randomUUID();
    await tx.$executeRaw`INSERT INTO public."poll_ballots" ("id", "poll_id", "user_id") VALUES (${ballotId}, ${pollId}, ${userId})`;
    for (const optionId of optionIds) {
      await tx.$executeRaw`INSERT INTO public."poll_ballot_options" ("id", "ballot_id", "option_id") VALUES (${randomUUID()}, ${ballotId}, ${optionId})`;
    }
    return current;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  await prisma.userNotification.createMany({ data: [{
    userId, title: "Your poll vote was recorded",
    message: `Your vote for “${poll.question}” has been saved successfully.`,
    type: "POLL_VOTE_RECORDED", href: "/dashboard/polls-voting", senderLabel: "Trader Bridge Polls",
    dedupeKey: `poll-vote:${pollId}:${userId}`
  }], skipDuplicates: true });
  const userPolls = await listUserPolls(userId);
  const saved = userPolls.data.polls.find((item: { id: string }) => item.id === pollId);
  return { success: true, message: "Your vote has been recorded.", data: { poll: saved ?? { id: poll.id, hasVoted: true } } };
}

export async function getAdminPollVoters(pollId: string, page = 1, limit = 25) {
  await ensurePollingTables();
  const pollExists = await prisma.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM public."polls" WHERE "id" = ${pollId}`;
  if (!pollExists.length) throw apiError("Poll not found.", 404);
  const offset = (page - 1) * limit;
  const ballots = await prisma.$queryRaw<Array<{ id: string; user_id: string; created_at: Date }>>`
    SELECT "id", "user_id", "created_at" FROM public."poll_ballots"
    WHERE "poll_id" = ${pollId} ORDER BY "created_at" DESC LIMIT ${limit} OFFSET ${offset}
  `;
  const ballotIds = ballots.map((ballot) => ballot.id);
  const choices = ballotIds.length ? await prisma.$queryRaw<Array<{ ballot_id: string; option_id: string; label: string }>>(Prisma.sql`
    SELECT bo."ballot_id", o."id" AS "option_id", o."label"
    FROM public."poll_ballot_options" bo JOIN public."poll_options" o ON o."id" = bo."option_id"
    WHERE bo."ballot_id" IN (${Prisma.join(ballotIds)}) ORDER BY o."position"
  `) : [];
  const userIds = [...new Set(ballots.map((ballot) => ballot.user_id))];
  const users = userIds.length ? await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, name: true, email: true }
  }) : [];
  const userMap = new Map(users.map((user) => [user.id, { name: user.name, email: user.email }]));
  const choicesMap = new Map<string, Array<{ id: string; label: string }>>();
  for (const choice of choices) choicesMap.set(choice.ballot_id, [...(choicesMap.get(choice.ballot_id) ?? []), { id: choice.option_id, label: choice.label }]);
  const totals = await prisma.$queryRaw<Array<{ total: number }>>`SELECT COUNT(*)::int AS "total" FROM public."poll_ballots" WHERE "poll_id" = ${pollId}`;
  return {
    success: true,
    data: {
      voters: ballots.map((ballot) => ({
        id: ballot.id,
        userId: ballot.user_id,
        name: userMap.get(ballot.user_id)?.name ?? "User",
        email: userMap.get(ballot.user_id)?.email ?? null,
        choices: choicesMap.get(ballot.id) ?? [],
        votedAt: ballot.created_at.toISOString()
      })),
      page,
      limit,
      total: Number(totals[0]?.total ?? 0)
    }
  };
}

/**
 * Permanently removes a poll and all related options, ballots and voter choices.
 * The foreign keys created by ensurePollingTables use ON DELETE CASCADE.
 */
export async function permanentlyDeleteAdminPoll(pollId: string, adminId: string) {
  await ensurePollingTables();
  const existing = await prisma.$queryRaw<Array<{ question: string }>>`
    SELECT "question" FROM public."polls" WHERE "id" = ${pollId} LIMIT 1
  `;
  if (!existing[0]) throw apiError("Poll not found.", 404);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`DELETE FROM public."polls" WHERE "id" = ${pollId}`;
    await tx.adminAuditLog.create({
      data: {
        adminId,
        action: "DELETE",
        module: "POLLING",
        recordKey: pollId,
        metadata: { question: existing[0].question, permanent: true }
      }
    });
  });
  return { success: true, message: "Poll and all associated vote records permanently deleted." };
}
