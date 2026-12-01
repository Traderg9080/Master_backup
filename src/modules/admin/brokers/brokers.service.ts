import type { Prisma, BrokerStatus } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import type { BrokerInput, BrokerListQuery } from "./brokers.validation";

const brokerInclude = {
  accountTypes: { orderBy: { sortOrder: "asc" as const } },
  regulations: { orderBy: { sortOrder: "asc" as const } }
} satisfies Prisma.BrokerInclude;

export type BrokerRecord = Prisma.BrokerGetPayload<{ include: typeof brokerInclude }>;
export interface BrokerListResult {
  items: BrokerRecord[];
  total: number;
  page: number;
  pageSize: number;
}

function notFoundError(): Error & { status: number } {
  return Object.assign(new Error("Broker not found"), { status: 404 });
}

function splitInput(input: BrokerInput) {
  const {
    id: _id,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    accountTypes,
    regulations,
    ...fields
  } = input;
  return { fields, accountTypes, regulations };
}

function accountTypeCreates(values: BrokerInput["accountTypes"]) {
  return values.map((value, index) => ({
    ...(value.id ? { id: value.id } : {}),
    name: value.name,
    minDeposit: value.minDeposit,
    spreadFrom: value.spreadFrom,
    commissionPerLot: value.commissionPerLot,
    leverage: value.leverage,
    notes: value.notes,
    sortOrder: index
  }));
}

function regulationCreates(values: BrokerInput["regulations"]) {
  return values.map((value, index) => ({
    ...(value.id ? { id: value.id } : {}),
    authority: value.authority,
    jurisdiction: value.jurisdiction,
    licenseNumber: value.licenseNumber,
    legalEntity: value.legalEntity,
    verificationUrl: value.verificationUrl,
    sortOrder: index
  }));
}

async function writeAudit(
  tx: Prisma.TransactionClient,
  adminId: string,
  action: string,
  recordKey: string
): Promise<void> {
  await tx.adminAuditLog.create({
    data: {
      adminId,
      action,
      module: "BROKERS",
      recordKey
    }
  });
}

export async function listBrokers(query: BrokerListQuery): Promise<BrokerListResult> {
  const where: Prisma.BrokerWhereInput = {};

  if (query.status !== "ALL") {
    where.status = query.status as BrokerStatus;
  }

  if (query.search) {
    const search = query.search;
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { headquarters: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
      { markets: { has: search } },
      { platforms: { has: search } }
    ];
  }

  const [items, total] = await prisma.$transaction([
    prisma.broker.findMany({
      where,
      include: brokerInclude,
      orderBy: { updatedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize
    }),
    prisma.broker.count({ where })
  ]);

  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function getBroker(id: string): Promise<BrokerRecord> {
  const broker = await prisma.broker.findUnique({
    where: { id },
    include: brokerInclude
  });
  if (!broker) throw notFoundError();
  return broker;
}

export async function createBroker(input: BrokerInput, adminId: string): Promise<BrokerRecord> {
  const { fields, accountTypes, regulations } = splitInput(input);

  return prisma.$transaction(async (tx) => {
    const broker = await tx.broker.create({
      data: {
        ...fields,
        accountTypes: { create: accountTypeCreates(accountTypes) },
        regulations: { create: regulationCreates(regulations) }
      },
      include: brokerInclude
    });
    await writeAudit(tx, adminId, "CREATE", broker.id);
    return broker;
  });
}

export async function updateBroker(id: string, input: BrokerInput, adminId: string): Promise<BrokerRecord> {
  const { fields, accountTypes, regulations } = splitInput(input);

  return prisma.$transaction(async (tx) => {
    const broker = await tx.broker.update({
      where: { id },
      data: {
        ...fields,
        accountTypes: {
          deleteMany: {},
          create: accountTypeCreates(accountTypes)
        },
        regulations: {
          deleteMany: {},
          create: regulationCreates(regulations)
        }
      },
      include: brokerInclude
    });
    await writeAudit(tx, adminId, "UPDATE", broker.id);
    return broker;
  });
}

export async function archiveBroker(id: string, adminId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const broker = await tx.broker.update({
      where: { id },
      data: { status: "ARCHIVED", isActive: false },
      select: { id: true }
    });
    await writeAudit(tx, adminId, "ARCHIVE", broker.id);
  });
}

export async function setBrokerActivation(id: string, isActive: boolean, adminId: string): Promise<BrokerRecord> {
  return prisma.$transaction(async (tx) => {
    const broker = await tx.broker.update({
      where: { id },
      data: { isActive },
      include: brokerInclude
    });
    await writeAudit(tx, adminId, isActive ? "ACTIVATE" : "DEACTIVATE", broker.id);
    return broker;
  });
}

export async function deleteBrokerPermanently(id: string, adminId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const broker = await tx.broker.delete({
      where: { id },
      select: { id: true }
    });
    await writeAudit(tx, adminId, "DELETE_PERMANENT", broker.id);
  });
}
