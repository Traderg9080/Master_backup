import { USER_VISIBLE_MARKETS } from "../market-data/market-types";
import { prisma } from "../../../lib/prisma";
import type { CreatePriceAlertInput } from "./price-alerts.validation";

function httpError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function presentPriceAlert(alert: {
  id: string;
  instrumentId: string;
  symbol: string;
  name: string | null;
  targetPrice: number;
  targetCurrency: string;
  direction: "ABOVE" | "BELOW" | null;
  isActive: boolean;
  triggeredAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: alert.id,
    instrumentId: alert.instrumentId,
    symbol: alert.symbol,
    name: alert.name ?? undefined,
    price: alert.targetPrice,
    currency: alert.targetCurrency,
    direction: alert.direction?.toLowerCase() as "above" | "below" | undefined,
    isActive: alert.isActive,
    triggeredAt: alert.triggeredAt,
    createdAt: alert.createdAt
  };
}

export async function getUserPriceAlerts(userId: string) {
  const alerts = await prisma.priceAlert.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      instrumentId: true,
      symbol: true,
      name: true,
      targetPrice: true,
      targetCurrency: true,
      direction: true,
      isActive: true,
      triggeredAt: true,
      createdAt: true
    }
  });

  return alerts.map(presentPriceAlert);
}

export async function createUserPriceAlert(userId: string, input: CreatePriceAlertInput) {
  // Standard instruments are owned by the shared market catalogue. Custom instruments
  // must belong to the currently authenticated user.
  const standardInstrument = await prisma.marketInstrument.findFirst({
    where: {
      id: input.instrumentId,
      enabled: true,
      market: { in: [...USER_VISIBLE_MARKETS] },
      provider: { is: { enabled: true, category: { in: ["PRICES", "MULTI"] } } }
    },
    select: { id: true, symbol: true, name: true }
  });

  const customInstrument = standardInstrument
    ? null
    : await prisma.userCustomMarketInstrument.findFirst({
        where: { id: input.instrumentId, userId },
        select: { id: true, symbol: true, name: true }
      });

  const instrument = standardInstrument ?? customInstrument;
  if (!instrument) {
    throw httpError("This market instrument is unavailable for your account.", 404);
  }

  const alert = await prisma.priceAlert.create({
    data: {
      userId,
      instrumentId: instrument.id,
      symbol: instrument.symbol,
      name: instrument.name,
      targetPrice: input.targetPrice,
      targetCurrency: input.targetCurrency,
      direction: input.direction ?? null
    },
    select: {
      id: true,
      instrumentId: true,
      symbol: true,
      name: true,
      targetPrice: true,
      targetCurrency: true,
      direction: true,
      isActive: true,
      triggeredAt: true,
      createdAt: true
    }
  });

  await prisma.userNotification.create({ data: {
    userId, title: `Price alert created for ${alert.symbol}`,
    message: `Your ${alert.direction ? alert.direction.toLowerCase() : "price"} alert for ${alert.symbol} is set at ${alert.targetPrice} ${alert.targetCurrency}.`,
    type: "PRICE_ALERT_CREATED", href: "/dashboard/alerts", senderLabel: "Trader Bridge Alerts"
  } });
  return presentPriceAlert(alert);
}

export async function deleteUserPriceAlert(userId: string, alertId: string): Promise<void> {
  const result = await prisma.priceAlert.deleteMany({ where: { id: alertId, userId } });
  if (result.count === 0) {
    throw httpError("Price alert not found.", 404);
  }
}
