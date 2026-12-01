import { Prisma, type FirmStatus } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import type { ChallengePlanInput, PropFirmInput, PropFirmListQuery } from "./prop-firms.validation";

const propFirmInclude = {
  challengePlans: { orderBy: { sortOrder: "asc" as const } }
} satisfies Prisma.PropFirmInclude;

export type PropFirmRecord = Prisma.PropFirmGetPayload<{ include: typeof propFirmInclude }>;

export interface PropFirmListResult {
  items: PropFirmRecord[];
  total: number;
  page: number;
  pageSize: number;
}

function statusError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function challengePlanCreateData(plans: ChallengePlanInput[]) {
  return plans.map((plan, index) => {
    const { id, ...fields } = plan;
    return {
      ...(id ? { id } : {}),
      ...fields,
      sortOrder: index
    };
  });
}

function getFirmScalarData(input: PropFirmInput) {
  const {
    id: _id,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    challengePlans: _challengePlans,
    ...fields
  } = input;
  return fields;
}

async function audit(
  tx: Prisma.TransactionClient,
  adminId: string,
  action: string,
  firmId: string
): Promise<void> {
  await tx.adminAuditLog.create({
    data: {
      adminId,
      action,
      module: "PROP_FIRMS",
      recordKey: firmId
    }
  });
}

export async function listPropFirms(query: PropFirmListQuery): Promise<PropFirmListResult> {
  const where: Prisma.PropFirmWhereInput = {};

  if (query.status !== "ALL") {
    where.status = query.status as FirmStatus;
  }

  if (query.search) {
    const term = query.search;
    where.OR = [
      { name: { contains: term, mode: "insensitive" } },
      { headquarters: { contains: term, mode: "insensitive" } },
      { description: { contains: term, mode: "insensitive" } },
      { markets: { has: term } },
      { platformNames: { has: term } }
    ];
  }

  const [items, total] = await prisma.$transaction([
    prisma.propFirm.findMany({
      where,
      include: propFirmInclude,
      orderBy: { updatedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize
    }),
    prisma.propFirm.count({ where })
  ]);

  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function getPropFirm(id: string): Promise<PropFirmRecord> {
  const firm = await prisma.propFirm.findUnique({
    where: { id },
    include: propFirmInclude
  });
  if (!firm) throw statusError("Prop firm not found", 404);
  return firm;
}

export async function createPropFirm(input: PropFirmInput, adminId: string): Promise<PropFirmRecord> {
  const data = getFirmScalarData(input);

  return prisma.$transaction(async (tx) => {
    const firm = await tx.propFirm.create({
      data: {
        ...data,
        challengePlans: { create: challengePlanCreateData(input.challengePlans) }
      },
      include: propFirmInclude
    });

    await audit(tx, adminId, "CREATE", firm.id);
    return firm;
  });
}

export async function updatePropFirm(id: string, input: PropFirmInput, adminId: string): Promise<PropFirmRecord> {
  const data = getFirmScalarData(input);

  return prisma.$transaction(async (tx) => {
    const current = await tx.propFirm.findUnique({ where: { id }, select: { id: true } });
    if (!current) throw statusError("Prop firm not found", 404);

    const firm = await tx.propFirm.update({
      where: { id },
      data: {
        ...data,
        challengePlans: {
          deleteMany: {},
          create: challengePlanCreateData(input.challengePlans)
        }
      },
      include: propFirmInclude
    });

    await audit(tx, adminId, "UPDATE", firm.id);
    return firm;
  });
}

export async function setPropFirmActivation(
  id: string,
  isActive: boolean,
  adminId: string
): Promise<PropFirmRecord> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.propFirm.findUnique({
      where: { id },
      select: { id: true, status: true }
    });

    if (!current) throw statusError("Prop firm not found", 404);
    if (current.status === "ARCHIVED" && isActive) {
      throw statusError("Archived prop firms cannot be activated. Restore or edit the firm first.", 409);
    }

    const firm = await tx.propFirm.update({
      where: { id },
      data: { isActive },
      include: propFirmInclude
    });

    await audit(tx, adminId, isActive ? "ACTIVATE" : "DEACTIVATE", firm.id);
    return firm;
  });
}

export async function archivePropFirm(id: string, adminId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const firm = await tx.propFirm.update({
      where: { id },
      data: { status: "ARCHIVED", isActive: false },
      select: { id: true }
    });
    await audit(tx, adminId, "ARCHIVE", firm.id);
  });
}

export async function deletePropFirmPermanently(id: string, adminId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const firm = await tx.propFirm.delete({
      where: { id },
      select: { id: true }
    });
    await audit(tx, adminId, "DELETE_PERMANENT", firm.id);
  });
}
