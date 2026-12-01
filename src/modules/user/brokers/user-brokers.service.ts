import type { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";

const brokerInclude = {
  accountTypes: { orderBy: { sortOrder: "asc" as const } },
  regulations: { orderBy: { sortOrder: "asc" as const } }
} satisfies Prisma.BrokerInclude;

export type PublicBroker = Prisma.BrokerGetPayload<{ include: typeof brokerInclude }>;

export interface BrokerCatalogQuery {
  page: number;
  pageSize: number;
  search: string;
  market: string;
}

export interface BrokerCatalogResult {
  items: PublicBroker[];
  total: number;
  page: number;
  pageSize: number;
  source: "ADMIN_PUBLISHED_CATALOG";
}

export async function listPublishedBrokers(query: BrokerCatalogQuery): Promise<BrokerCatalogResult> {
  const where: Prisma.BrokerWhereInput = {
    status: "PUBLISHED",
    isActive: true
  };

  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: "insensitive" } },
      { description: { contains: query.search, mode: "insensitive" } },
      { headquarters: { contains: query.search, mode: "insensitive" } },
      { markets: { has: query.search } },
      { platforms: { has: query.search } }
    ];
  }
  if (query.market && query.market !== "ALL") {
    where.markets = { has: query.market };
  }

  const [items, total] = await prisma.$transaction([
    prisma.broker.findMany({
      where,
      include: brokerInclude,
      orderBy: [{ updatedAt: "desc" }, { name: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize
    }),
    prisma.broker.count({ where })
  ]);

  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize,
    source: "ADMIN_PUBLISHED_CATALOG"
  };
}

export async function getPublishedBroker(id: string): Promise<PublicBroker> {
  const broker = await prisma.broker.findFirst({
    where: { id, status: "PUBLISHED", isActive: true },
    include: brokerInclude
  });
  if (!broker) throw Object.assign(new Error("Published broker not found"), { status: 404 });
  return broker;
}
