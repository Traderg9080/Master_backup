import { prisma } from "../../../lib/prisma";
import type { PassportFieldInput, SubmissionListQuery } from "./trader-passport.validation";

function notFound(message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status: 404 });
}

export async function listPassportFields() {
  return prisma.passportField.findMany({ orderBy: [{ order: "asc" }, { createdAt: "asc" }] });
}

export async function createPassportField(input: PassportFieldInput) {
  const duplicate = await prisma.passportField.findUnique({ where: { key: input.key }, select: { id: true } });
  if (duplicate) throw Object.assign(new Error("A passport field with this key already exists"), { status: 409 });
  const { id: _id, ...data } = input;
  return prisma.passportField.create({ data: { ...data, imageUrl: data.imageUrl || null } });
}

export async function updatePassportField(id: string, input: PassportFieldInput) {
  const existing = await prisma.passportField.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw notFound("Passport field not found");
  const duplicate = await prisma.passportField.findFirst({ where: { key: input.key, NOT: { id } }, select: { id: true } });
  if (duplicate) throw Object.assign(new Error("A passport field with this key already exists"), { status: 409 });
  const { id: _bodyId, ...data } = input;
  return prisma.passportField.update({ where: { id }, data: { ...data, imageUrl: data.imageUrl === undefined ? undefined : data.imageUrl || null } });
}

export async function deletePassportField(id: string) {
  const field = await prisma.passportField.findUnique({ where: { id }, select: { id: true } });
  if (!field) throw notFound("Passport field not found");
  // Answers are stored as JSON on submissions; deleting this definition does not erase historical answers.
  await prisma.passportField.delete({ where: { id } });
}

export async function reorderPassportFields(fieldIds: string[]) {
  const unique = [...new Set(fieldIds)];
  if (unique.length !== fieldIds.length) throw Object.assign(new Error("Duplicate field IDs are not allowed"), { status: 400 });
  const rows = await prisma.passportField.findMany({ where: { id: { in: unique } }, select: { id: true } });
  if (rows.length !== unique.length) throw Object.assign(new Error("One or more passport fields do not exist"), { status: 400 });
  await prisma.$transaction(unique.map((id, order) => prisma.passportField.update({ where: { id }, data: { order } })));
}

export async function listPassportSubmissions(query: SubmissionListQuery) {
  let userIds: string[] | undefined;
  if (query.search) {
    const matching = await prisma.user.findMany({
      where: { OR: [
        { name: { contains: query.search, mode: "insensitive" } },
        { email: { contains: query.search, mode: "insensitive" } },
        { id: { contains: query.search, mode: "insensitive" } }
      ] },
      select: { id: true }
    });
    userIds = matching.map((u) => u.id);
  }

  const where = userIds ? { userId: { in: userIds } } : {};
  const [rows, total] = await prisma.$transaction([
    prisma.passportSubmission.findMany({
      where,
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { submittedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize
    }),
    prisma.passportSubmission.count({ where })
  ]);

  return {
    items: rows.map((row) => ({
      id: row.id, userId: row.userId, userName: row.user.name, email: row.user.email,
      submittedAt: row.submittedAt, updatedAt: row.updatedAt, answers: row.answers
    })),
    total, page: query.page, pageSize: query.pageSize
  };
}

export async function getPassportSubmission(id: string) {
  const row = await prisma.passportSubmission.findUnique({
    where: { id }, include: { user: { select: { id: true, name: true, email: true } } }
  });
  if (!row) throw notFound("Passport submission not found");
  return {
    id: row.id, userId: row.userId, userName: row.user.name, email: row.user.email,
    submittedAt: row.submittedAt, updatedAt: row.updatedAt, answers: row.answers
  };
}
