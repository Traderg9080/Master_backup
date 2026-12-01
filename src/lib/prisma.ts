import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaNeon } from "@prisma/adapter-neon";

/**
 * Use Neon's pooled endpoint for application traffic.
 * Keep DATABASE_URL as the direct endpoint for Prisma CLI/schema operations.
 */
const runtimeConnectionString =
  process.env.DATABASE_URL_POOLED?.trim() || process.env.DATABASE_URL?.trim();

if (!runtimeConnectionString) {
  throw new Error(
    "Database connection is not configured. Set DATABASE_URL and DATABASE_URL_POOLED in backend .env.",
  );
}

if (
  !process.env.DATABASE_URL_POOLED?.trim() &&
  runtimeConnectionString.includes(".neon.tech")
) {
  console.warn(
    "[Prisma] DATABASE_URL_POOLED is not set. Runtime is using DATABASE_URL directly; configure Neon's pooled URL to avoid stale connections after compute suspension.",
  );
}

type PrismaGlobal = typeof globalThis & { prisma?: PrismaClient };
const globalForPrisma = globalThis as PrismaGlobal;

function createPrismaClient(): PrismaClient {
  const adapter = new PrismaNeon({ connectionString: runtimeConnectionString! });

  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
