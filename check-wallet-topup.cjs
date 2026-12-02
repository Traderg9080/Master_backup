const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

console.log(
  "WalletTopup model:",
  Boolean(prisma.walletCreditTopupRequest)
);

prisma.$disconnect().catch(console.error);
