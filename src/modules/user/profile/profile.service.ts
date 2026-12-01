import { prisma } from "../../../lib/prisma";
import { getStoredObjectUrl } from "../../../services/storage.service";
import type { UpdateUserProfileInput } from "./profile.validation";

function httpError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

const profileSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  whatsappNumber: true,
  career: true,
  avatarKey: true,
  country: true,
  status: true,
  planLabel: true,
  credits: true,
  aiRequests: true,
  emailVerified: true,
  joinedAt: true,
  lastLoginAt: true
} as const;

async function presentProfile(user: {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  whatsappNumber: string | null;
  career: string | null;
  avatarKey: string | null;
  country: string | null;
  status: string;
  planLabel: string;
  credits: number;
  aiRequests: number;
  emailVerified: boolean;
  joinedAt: Date;
  lastLoginAt: Date | null;
}) {
  let avatarUrl: string | null = null;
  if (user.avatarKey) {
    try {
      avatarUrl = await getStoredObjectUrl(user.avatarKey);
    } catch {
      // A missing S3 configuration must not prevent users editing text fields.
      avatarUrl = null;
    }
  }
  const { avatarKey: _avatarKey, ...safeUser } = user;
  return { ...safeUser, avatarUrl };
}

export async function getMyUserProfile(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: profileSelect });
  if (!user || user.status !== "ACTIVE") throw httpError("User account is unavailable", 401);
  return presentProfile(user);
}

export async function updateMyUserProfile(userId: string, input: UpdateUserProfileInput) {
  const current = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true } });
  if (!current || current.status !== "ACTIVE") throw httpError("User account is unavailable", 401);

  const data: {
    name?: string;
    phone?: string | null;
    whatsappNumber?: string | null;
    career?: string | null;
    country?: string | null;
  } = {};
  if (input.name !== undefined) data.name = input.name.trim();
  if (input.phone !== undefined) data.phone = input.phone.trim() || null;
  if (input.whatsappNumber !== undefined) data.whatsappNumber = input.whatsappNumber.trim() || null;
  if (input.career !== undefined) data.career = input.career.trim() || null;
  if (input.country !== undefined) data.country = input.country.trim() || null;

  const updated = await prisma.user.update({ where: { id: userId }, data, select: profileSelect });
  return presentProfile(updated);
}

export async function updateMyUserAvatar(userId: string, avatarKey: string) {
  const current = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true } });
  if (!current || current.status !== "ACTIVE") throw httpError("User account is unavailable", 401);
  const updated = await prisma.user.update({
    where: { id: userId },
    data: { avatarKey },
    select: profileSelect
  });
  return presentProfile(updated);
}
