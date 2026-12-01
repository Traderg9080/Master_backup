import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma";

const db = prisma as any;

export const SUPPORT_CATEGORIES = ["ACCOUNT", "BILLING", "SUBSCRIPTION", "TRADING", "TECHNICAL", "OTHER"] as const;
export const SUPPORT_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_FOR_USER", "RESOLVED", "CLOSED"] as const;
export const SUPPORT_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

export type SupportAttachment = { name: string; mimeType: string; size: number; data: string };

export function supportError(message: string, status = 400): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function requiredText(value: unknown, label: string, max: number): string {
  const result = typeof value === "string" ? value.trim() : "";
  if (!result) throw supportError(`${label} is required.`);
  if (result.length > max) throw supportError(`${label} must be ${max} characters or fewer.`);
  return result;
}

function optionalEnum<T extends readonly string[]>(value: unknown, values: T, fallback: T[number]): T[number] {
  return typeof value === "string" && values.some((option) => option === value) ? value as T[number] : fallback;
}

export function normalizeSupportAttachments(value: unknown): SupportAttachment[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw supportError("Attachments must be a list.");
  if (value.length > 3) throw supportError("You can attach up to 3 files.");

  const allowed = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf", "text/plain"]);
  let total = 0;
  return value.map((raw, index) => {
    const item = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const name = requiredText(item.name, `Attachment ${index + 1} name`, 140);
    const mimeType = typeof item.mimeType === "string" ? item.mimeType.toLowerCase() : "";
    const data = typeof item.data === "string" ? item.data : "";
    const size = Number(item.size);
    if (!allowed.has(mimeType)) throw supportError(`File type is not supported for ${name}.`);
    if (!Number.isFinite(size) || size < 1 || size > 1_500_000) throw supportError(`${name} must be 1.5 MB or smaller.`);
    if (!data.startsWith(`data:${mimeType};base64,`)) throw supportError(`Attachment data is invalid for ${name}.`);
    const encoded = data.split(",", 2)[1] ?? "";
    const actualSize = Math.floor(encoded.length * 3 / 4) - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
    if (actualSize > 1_500_000 || Math.abs(actualSize - size) > 32) throw supportError(`Attachment size validation failed for ${name}.`);
    total += actualSize;
    return { name, mimeType, size: actualSize, data };
  }).filter((item) => {
    if (total > 3_500_000) throw supportError("The total attachment size must be 3.5 MB or smaller.");
    return true;
  });
}

function newTicketNumber(): string {
  const date = new Date();
  const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
  return `TB-${stamp}-${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

const messageInclude = { orderBy: { createdAt: "asc" } };

export async function listUserSupportTickets(userId: string) {
  const tickets = await db.supportTicket.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: { messages: { take: 1, orderBy: { createdAt: "desc" } }, _count: { select: { messages: true } } },
  });
  return { success: true, data: { tickets } };
}

export async function createUserSupportTicket(userId: string, input: Record<string, unknown>) {
  const subject = requiredText(input.subject, "Subject", 180);
  const body = requiredText(input.message, "Message", 8000);
  if (body.length < 10) throw supportError("Please provide at least 10 characters in the message.");
  const category = optionalEnum(input.category, SUPPORT_CATEGORIES, "OTHER");
  const attachments = normalizeSupportAttachments(input.attachments);
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true } });
  if (!user) throw supportError("Your account could not be found.", 404);

  const ticket = await db.supportTicket.create({
    data: {
      ticketNumber: newTicketNumber(), userId, subject, category, priority: "MEDIUM", status: "OPEN",
      messages: { create: { senderType: "USER", senderId: userId, senderName: user.name, body, attachments: attachments.length ? attachments : undefined } },
    },
    include: { user: { select: { id: true, name: true, email: true } }, messages: messageInclude },
  });
  return { success: true, message: "Your support request has been submitted.", data: { ticket } };
}

export async function getUserSupportTicket(userId: string, ticketId: string) {
  const ticket = await db.supportTicket.findFirst({
    where: { id: ticketId, userId },
    include: { messages: messageInclude },
  });
  if (!ticket) throw supportError("Support ticket not found.", 404);
  return { success: true, data: { ticket } };
}

export async function replyToUserSupportTicket(userId: string, ticketId: string, input: Record<string, unknown>) {
  const body = requiredText(input.message, "Reply", 8000);
  if (body.length < 2) throw supportError("Please enter a longer reply.");
  const attachments = normalizeSupportAttachments(input.attachments);
  const ticket = await db.supportTicket.findFirst({ where: { id: ticketId, userId }, include: { user: { select: { name: true } } } });
  if (!ticket) throw supportError("Support ticket not found.", 404);
  if (ticket.status === "CLOSED") throw supportError("This ticket is closed. Open a new ticket to continue.", 409);

  await db.$transaction([
    db.supportMessage.create({ data: { ticketId, senderType: "USER", senderId: userId, senderName: ticket.user.name, body, attachments: attachments.length ? attachments : undefined } }),
    db.supportTicket.update({ where: { id: ticketId }, data: { status: "IN_PROGRESS", closedAt: null } }),
  ]);
  return getUserSupportTicket(userId, ticketId);
}

export async function listAdminSupportTickets(filters: { status?: string; priority?: string; search?: string }) {
  const where: Record<string, unknown> = {};
  if (SUPPORT_STATUSES.includes(filters.status as any)) where.status = filters.status;
  if (SUPPORT_PRIORITIES.includes(filters.priority as any)) where.priority = filters.priority;
  const search = (filters.search ?? "").trim().slice(0, 120);
  if (search) {
    where.OR = [
      { ticketNumber: { contains: search, mode: "insensitive" } },
      { subject: { contains: search, mode: "insensitive" } },
      { user: { is: { name: { contains: search, mode: "insensitive" } } } },
      { user: { is: { email: { contains: search, mode: "insensitive" } } } },
    ];
  }
  const tickets = await db.supportTicket.findMany({
    where, orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }], take: 250,
    include: {
      user: { select: { id: true, name: true, email: true, phone: true } },
      messages: { take: 1, orderBy: { createdAt: "desc" } },
      _count: { select: { messages: true } },
    },
  });
  const [total, open, waiting, resolved] = await Promise.all([
    db.supportTicket.count(),
    db.supportTicket.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
    db.supportTicket.count({ where: { status: "WAITING_FOR_USER" } }),
    db.supportTicket.count({ where: { status: "RESOLVED" } }),
  ]);
  return { success: true, data: { tickets, stats: { total, open, waiting, resolved } } };
}


export async function listSupportAssignees() {
  const admins = await db.admin.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true } });
  return { success: true, data: { admins } };
}

export async function getAdminSupportTicket(ticketId: string) {
  const ticket = await db.supportTicket.findUnique({
    where: { id: ticketId },
    include: { user: { select: { id: true, name: true, email: true, phone: true, country: true, createdAt: true } }, messages: messageInclude },
  });
  if (!ticket) throw supportError("Support ticket not found.", 404);
  return { success: true, data: { ticket } };
}

export async function replyAsAdmin(adminId: string, ticketId: string, input: Record<string, unknown>) {
  const body = requiredText(input.message, "Reply", 8000);
  if (body.length < 2) throw supportError("Please enter a longer reply.");
  const attachments = normalizeSupportAttachments(input.attachments);
  const [ticket, admin] = await Promise.all([
    db.supportTicket.findUnique({ where: { id: ticketId }, select: { id: true, userId: true, status: true } }),
    db.admin.findUnique({ where: { id: adminId }, select: { id: true, name: true, email: true } }),
  ]);
  if (!ticket) throw supportError("Support ticket not found.", 404);
  if (!admin) throw supportError("Admin account could not be found.", 404);
  await db.$transaction([
    db.supportMessage.create({ data: { ticketId, senderType: "ADMIN", senderId: adminId, senderName: admin.name, body, attachments: attachments.length ? attachments : undefined } }),
    db.supportTicket.update({ where: { id: ticketId }, data: { status: "WAITING_FOR_USER", closedAt: null } }),
    db.userNotification.create({ data: { userId: ticket.userId, title: "Support team replied", message: "Our support team has replied. Open Help & Support to continue your conversation.", type: "SUPPORT_REPLY", href: "/dashboard", senderLabel: "Trader Bridge Support" } }),
  ]);
  return getAdminSupportTicket(ticketId);
}

export async function updateAdminSupportTicket(ticketId: string, input: Record<string, unknown>) {
  const existing = await db.supportTicket.findUnique({ where: { id: ticketId }, select: { id: true } });
  if (!existing) throw supportError("Support ticket not found.", 404);
  const data: Record<string, unknown> = {};
  if (typeof input.status === "string") {
    if (!SUPPORT_STATUSES.includes(input.status as any)) throw supportError("Invalid support status.");
    data.status = input.status;
    data.closedAt = input.status === "CLOSED" || input.status === "RESOLVED" ? new Date() : null;
  }
  if (typeof input.priority === "string") {
    if (!SUPPORT_PRIORITIES.includes(input.priority as any)) throw supportError("Invalid support priority.");
    data.priority = input.priority;
  }
  if (Object.prototype.hasOwnProperty.call(input, "assignedAdminId")) {
    const id = typeof input.assignedAdminId === "string" ? input.assignedAdminId.trim() : "";
    if (id) {
      const admin = await db.admin.findUnique({ where: { id }, select: { id: true } });
      if (!admin) throw supportError("The selected admin does not exist.");
      data.assignedAdminId = id;
    } else data.assignedAdminId = null;
  }
  if (!Object.keys(data).length) throw supportError("No support ticket changes were supplied.");
  await db.supportTicket.update({ where: { id: ticketId }, data });
  return getAdminSupportTicket(ticketId);
}
