import type { Prisma } from "@prisma/client";
import { prisma } from "../../../lib/prisma";

const propFirmInclude = {
  challengePlans: { orderBy: { sortOrder: "asc" as const } }
} satisfies Prisma.PropFirmInclude;

export type PublicPropFirm = Prisma.PropFirmGetPayload<{ include: typeof propFirmInclude }>;

export interface PropFirmCatalogQuery {
  page: number;
  pageSize: number;
  search: string;
  market: string;
}

export interface PropFirmCatalogResult {
  items: PublicPropFirm[];
  total: number;
  page: number;
  pageSize: number;
  source: "ADMIN_PUBLISHED_CATALOG";
}

export async function listPublishedPropFirms(query: PropFirmCatalogQuery): Promise<PropFirmCatalogResult> {
  const where: Prisma.PropFirmWhereInput = {
    status: "PUBLISHED",
    isActive: true
  };

  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: "insensitive" } },
      { description: { contains: query.search, mode: "insensitive" } },
      { headquarters: { contains: query.search, mode: "insensitive" } },
      { markets: { has: query.search } },
      { platformNames: { has: query.search } }
    ];
  }
  if (query.market && query.market !== "ALL") {
    where.markets = { has: query.market };
  }

  const [items, total] = await prisma.$transaction([
    prisma.propFirm.findMany({
      where,
      include: propFirmInclude,
      orderBy: [{ updatedAt: "desc" }, { name: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize
    }),
    prisma.propFirm.count({ where })
  ]);

  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize,
    source: "ADMIN_PUBLISHED_CATALOG"
  };
}

export async function getPublishedPropFirm(id: string): Promise<PublicPropFirm> {
  const firm = await prisma.propFirm.findFirst({
    where: { id, status: "PUBLISHED", isActive: true },
    include: propFirmInclude
  });
  if (!firm) throw Object.assign(new Error("Published prop firm not found"), { status: 404 });
  return firm;
}
