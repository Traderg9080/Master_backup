import { prisma } from "../../../lib/prisma";
import type { CreateSavedAnalysisInput } from "./saved-analysis.validation";

export async function listSavedAnalyses(userId: string) {
  return prisma.userSavedAnalysis.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      symbol: true,
      market: true,
      content: true,
      createdAt: true,
      updatedAt: true
    }
  });
}

export async function createSavedAnalysis(userId: string, input: CreateSavedAnalysisInput) {
  return prisma.userSavedAnalysis.create({
    data: {
      userId,
      title: input.title,
      symbol: input.symbol || null,
      market: input.market || null,
      content: input.content
    },
    select: {
      id: true,
      title: true,
      symbol: true,
      market: true,
      content: true,
      createdAt: true,
      updatedAt: true
    }
  });
}

export async function deleteSavedAnalysis(userId: string, id: string): Promise<boolean> {
  const result = await prisma.userSavedAnalysis.deleteMany({ where: { id, userId } });
  return result.count > 0;
}
