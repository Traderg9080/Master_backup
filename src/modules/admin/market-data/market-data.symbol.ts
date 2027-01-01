const CODE_PATTERN = /^[A-Z0-9]{2,12}$/;
let nameIndex: Map<string, string> | null = null;
let isoCodes: Set<string> | null = null;

function loadCurrencyData(): { names: Map<string, string>; codes: Set<string> } {
  if (nameIndex && isoCodes) return { names: nameIndex, codes: isoCodes };
  nameIndex = new Map();
  isoCodes = new Set();
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    const display = new Intl.DisplayNames(["en"], { type: "currency" });
    for (const raw of intl.supportedValuesOf?.("currency") ?? []) {
      const code = raw.toUpperCase();
      isoCodes.add(code);
      const name = display.of(code);
      if (name) nameIndex.set(name.toUpperCase().replace(/\s+/g, " "), code);
    }
  } catch {
    /* Intl currency data unavailable */
  }
  // Common short names people type instead of the ISO code.
  const aliases: Record<string, string> = {
    EURO: "EUR", DOLLAR: "USD", "US DOLLAR": "USD", "U.S. DOLLAR": "USD", POUND: "GBP", "BRITISH POUND": "GBP",
    YEN: "JPY", RUPEE: "INR", "INDIAN RUPEE": "INR", FRANC: "CHF", "SWISS FRANC": "CHF"
  };
  for (const [name, code] of Object.entries(aliases)) {
    if (!nameIndex.has(name)) nameIndex.set(name, code);
  }
  return { names: nameIndex, codes: isoCodes };
}

/**
 * Turns a saved single-asset symbol into a provider code.
 * "usd" -> "USD", "US DOLLAR" -> "USD", "EURO" -> "EUR" (Forex), "btc" -> "BTC".
 * Returns null when it cannot be resolved.
 */
export function resolveSingleAssetCode(raw: string, market?: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, " ");
  if (!cleaned) return null;
  const { names, codes } = loadCurrencyData();
  if (market === "FOREX") {
    if (codes.has(cleaned)) return cleaned;
    const byName = names.get(cleaned);
    if (byName) return byName;
    return CODE_PATTERN.test(cleaned) ? cleaned : null;
  }
  if (CODE_PATTERN.test(cleaned)) return cleaned;
  return names.get(cleaned) ?? null;
}

export function isSingleCandidate(market: string, symbol: string, quoteCurrency: string): boolean {
  return (market === "CRYPTO" || market === "FOREX") && !symbol.includes("/") && !quoteCurrency;
}

// Commodity codes are provider instruments. A slash encodes the quoted unit.
export function commodityFields(symbol: string, currency = "") {
  const [baseCurrency, quoteCurrency = currency.trim().toUpperCase()] = symbol.trim().toUpperCase().split("/");
  return { baseCurrency, quoteCurrency };
}
