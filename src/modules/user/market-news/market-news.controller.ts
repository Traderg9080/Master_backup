import type { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../../../lib/prisma";
import { getLiveNews } from "./market-news.live.service";

const querySchema = z.object({
  category: z.enum(["FOREX", "CRYPTO"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

export async function listMarketNewsController(req: Request, res: Response): Promise<void> {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid news query. Category must be FOREX or CRYPTO and limit must be between 1 and 50." });
    return;
  }

  const where = parsed.data.category ? { category: parsed.data.category } : {};
  const [items, total] = await Promise.all([
    prisma.marketNewsArticle.findMany({
      where,
      orderBy: [{ publishedAt: "desc" }, { fetchedAt: "desc" }],
      take: parsed.data.limit,
      select: {
        id: true,
        category: true,
        title: true,
        description: true,
        snippet: true,
        url: true,
        imageUrl: true,
        language: true,
        publishedAt: true,
        sourceDomain: true,
        sentimentScore: true,
        entities: true,
        fetchedAt: true
      }
    }),
    prisma.marketNewsArticle.count({ where })
  ]);

  res.json({ success: true, category: parsed.data.category ?? "ALL", total, items });
}

const liveSchema = z.object({
  category: z.enum(["FOREX", "CRYPTO"]).optional(),
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40)
});

export async function liveMarketNewsController(req: Request, res: Response): Promise<void> {
  const parsed = liveSchema.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ success: false, message: "Invalid live news query." }); return; }
  res.json({ success: true, data: await getLiveNews(parsed.data) });
}
