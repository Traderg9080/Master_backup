export const USER_VISIBLE_MARKETS = ["FOREX", "CRYPTO", "STOCKS", "INDICES", "COMMODITIES", "FUTURES"] as const;
export type UserMarket = typeof USER_VISIBLE_MARKETS[number];

export function supportsPairs(market: string) {
  return market === "FOREX" || market === "CRYPTO";
}

export function marketDisplay(item: {market: string; symbol: string; quoteCurrency?: string | null; baseCurrency?: string | null}) {
  const [base, quote] = item.symbol.split("/");
  const pair = supportsPairs(item.market) && Boolean(quote || item.quoteCurrency);
  const commodity = item.market === "COMMODITIES";
  return {
    kind: pair ? "PAIR" as const : "SINGLE" as const,
    selectionMode: supportsPairs(item.market) ? "SINGLE_OR_PAIR" as const : "INSTRUMENT" as const,
    baseCurrency: commodity ? base : item.baseCurrency,
    quoteCurrency: commodity ? quote || item.quoteCurrency : item.quoteCurrency
  };
}
