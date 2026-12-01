import { prisma } from "../../../lib/prisma";

type JsonRecord = Record<string, unknown>;
type MatchRecord<T> = T & { matchScore: number; matchReasons: string[]; warnings: string[] };

const ANSWER_KEYS = new Set([
  "experience", "trading_experience", "experience_level",
  "markets", "preferred_markets", "markets_you_trade",
  "instruments", "preferred_instruments", "trading_instruments",
  "style", "trading_style", "trading_styles", "strategy", "strategies",
  "risk", "risk_profile", "risk_tolerance", "risk_per_trade", "risk_per_trade_pct",
  "capital", "capital_range", "trading_capital", "trading_capital_usd", "capital_amount", "capital_currency", "capital_type",
  "preferred_session", "session", "trading_sessions",
  "timeframe", "preferred_timeframe", "timeframes",
  "platform", "trading_platform", "preferred_trading_platform",
  "broker", "preferred_broker", "broker_preference",
  "goals", "objectives", "trading_goals", "your_trading_goals",
  "analysis_mode", "analysis_modes", "preferred_analysis", "ai_preferences",
  "account_type", "account_preference", "account_type_preference",
  "prop_firm", "preferred_prop_firm", "prop_firm_preference"
]);

function httpError(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeScalar(value: unknown): string | number | boolean | string[] | null {
  if (typeof value === "string") return value.trim().slice(0, 500);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string").slice(0, 25).map((item) => item.trim().slice(0, 120));
  }
  return null;
}

function pickPassportAnswers(value: unknown): Record<string, string | number | boolean | string[] | null> {
  if (!isRecord(value)) return {};
  const selected: Record<string, string | number | boolean | string[] | null> = {};
  for (const [key, answer] of Object.entries(value)) {
    if (!ANSWER_KEYS.has(key.toLowerCase())) continue;
    const safe = safeScalar(answer);
    if (safe !== null && safe !== "" && !(Array.isArray(safe) && safe.length === 0)) selected[key] = safe;
  }
  return selected;
}

function normalized(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
}

function countryAliases(country: string): string[] {
  const value = normalized(country);
  const aliases: Record<string, string[]> = {
    india: ["india", "in"], in: ["india", "in"],
    unitedstates: ["unitedstates", "unitedstatesofamerica", "usa", "us"], usa: ["unitedstates", "unitedstatesofamerica", "usa", "us"], us: ["unitedstates", "unitedstatesofamerica", "usa", "us"],
    unitedkingdom: ["unitedkingdom", "uk", "gb", "greatbritain"], uk: ["unitedkingdom", "uk", "gb", "greatbritain"], gb: ["unitedkingdom", "uk", "gb", "greatbritain"],
    unitedarabemirates: ["unitedarabemirates", "uae", "ae"], uae: ["unitedarabemirates", "uae", "ae"],
    australia: ["australia", "au"], au: ["australia", "au"],
    canada: ["canada", "ca"], ca: ["canada", "ca"]
  };
  return aliases[value] ?? [value];
}

function listMatchesCountry(list: string[], country: string): boolean {
  const normalizedList = list.map(normalized);
  if (normalizedList.some((item) => ["global", "worldwide", "allcountries", "all"].includes(item))) return true;
  const aliases = countryAliases(country);
  return normalizedList.some((item) => aliases.some((alias) => item === alias || (alias.length > 3 && (item.includes(alias) || alias.includes(item)))));
}

function isCountryEligible(supported: string[], restricted: string[], country: string): { eligible: boolean; explicit: boolean } {
  if (!country.trim()) return { eligible: true, explicit: false };
  if (restricted.length && listMatchesCountry(restricted, country)) return { eligible: false, explicit: true };
  if (!supported.length) return { eligible: true, explicit: false };
  return { eligible: listMatchesCountry(supported, country), explicit: true };
}

function canonicalMarket(value: string): string {
  const item = normalized(value);
  if (["forex", "fx", "foreignexchange", "currency"].includes(item)) return "FOREX";
  if (["crypto", "cryptocurrency", "digitalassets", "digitalasset"].includes(item)) return "CRYPTO";
  if (["stock", "stocks", "equities", "shares"].includes(item)) return "STOCKS";
  if (["commodity", "commodities"].includes(item)) return "COMMODITIES";
  if (["indices", "index", "indicesmarket"].includes(item)) return "INDICES";
  if (["futures", "future"].includes(item)) return "FUTURES";
  return item.toUpperCase();
}

function overlap(left: string[], right: string[]): string[] {
  const rightSet = new Set(right.map(canonicalMarket));
  return left.filter((value) => rightSet.has(canonicalMarket(value))).map((value) => canonicalMarket(value));
}

function experienceTerms(experience: string): string[] {
  const value = normalized(experience);
  if (value.includes("beginner")) return ["beginner", "newtrader", "newtraders", "learning"];
  if (value.includes("intermediate")) return ["intermediate", "developing"];
  if (value.includes("advanced") || value.includes("professional")) return ["advanced", "professional", "experienced"];
  return [];
}

function boundedText(value: unknown, max = 350): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function boundedList(value: unknown, maxItems = 15): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, maxItems).map((item) => item.slice(0, 100)) : [];
}

function rankBroker(broker: any, markets: string[], country: string, experience: string): MatchRecord<Record<string, unknown>> | null {
  const marketList = boundedList(broker.markets);
  const countryResult = isCountryEligible(boundedList(broker.supportedCountries), boundedList(broker.restrictedCountries), country);
  if (!countryResult.eligible) return null;
  const marketOverlap = overlap(markets, marketList);
  if (markets.length && marketList.length && marketOverlap.length === 0) return null;

  let score = 0;
  const reasons: string[] = [];
  const warnings: string[] = [];
  if (marketOverlap.length) { score += 4; reasons.push(`Supports the user's selected market(s): ${marketOverlap.join(", ")}.`); }
  else if (!marketList.length) warnings.push("The broker's supported markets are not specified in its Admin record.");
  if (countryResult.explicit && country) { score += 3; reasons.push(`Country eligibility matches ${country}.`); }
  else warnings.push("Country eligibility is not explicitly confirmed in the broker record.");
  const bestFor = boundedList(broker.bestFor).map(normalized);
  if (experienceTerms(experience).some((term) => bestFor.some((item) => item.includes(term)))) {
    score += 2; reasons.push(`The broker's Admin-listed best-for profile mentions the user's ${experience.toLowerCase()} experience level.`);
  }
  if (broker.demoAccount && normalized(experience).includes("beginner")) {
    score += 1; reasons.push("A demo account is listed, which may help a beginner practise without risking real capital.");
  }
  if (!Array.isArray(broker.regulations) || broker.regulations.length === 0) warnings.push("No regulatory entries are recorded in the Admin broker record; verify independently before opening an account.");

  return {
    id: broker.id,
    name: broker.name,
    website: broker.website,
    referralUrl: broker.referralUrl,
    logoUrl: broker.logoUrl,
    headquarters: broker.headquarters,
    description: boundedText(broker.description),
    markets: marketList,
    platforms: boundedList(broker.platforms),
    supportedCountries: boundedList(broker.supportedCountries),
    restrictedCountries: boundedList(broker.restrictedCountries),
    bestFor: boundedList(broker.bestFor),
    demoAccount: Boolean(broker.demoAccount),
    islamicAccount: Boolean(broker.islamicAccount),
    depositMethods: boundedList(broker.depositMethods),
    withdrawalMethods: boundedList(broker.withdrawalMethods),
    depositFee: boundedText(broker.depositFee, 120),
    withdrawalFee: boundedText(broker.withdrawalFee, 120),
    inactivityFee: boundedText(broker.inactivityFee, 120),
    swapFee: boundedText(broker.swapFee, 120),
    executionModel: boundedText(broker.executionModel, 120),
    negativeBalanceProtection: Boolean(broker.negativeBalanceProtection),
    accountTypes: Array.isArray(broker.accountTypes) ? broker.accountTypes.slice(0, 8).map((account: any) => ({
      name: boundedText(account.name, 100), minDeposit: boundedText(account.minDeposit, 100),
      spreadFrom: boundedText(account.spreadFrom, 100), commissionPerLot: boundedText(account.commissionPerLot, 100),
      leverage: boundedText(account.leverage, 100), notes: boundedText(account.notes, 180)
    })) : [],
    regulations: Array.isArray(broker.regulations) ? broker.regulations.slice(0, 8).map((regulation: any) => ({
      authority: boundedText(regulation.authority, 120), jurisdiction: boundedText(regulation.jurisdiction, 120),
      licenseNumber: boundedText(regulation.licenseNumber, 100), legalEntity: boundedText(regulation.legalEntity, 150),
      verificationUrl: boundedText(regulation.verificationUrl, 250)
    })) : [],
    matchScore: score,
    matchReasons: reasons,
    warnings
  };
}

function rankPropFirm(firm: any, markets: string[], country: string, experience: string): MatchRecord<Record<string, unknown>> | null {
  const marketList = boundedList(firm.markets);
  const countryResult = isCountryEligible(boundedList(firm.supportedCountries), boundedList(firm.restrictedCountries), country);
  if (!countryResult.eligible) return null;
  const marketOverlap = overlap(markets, marketList);
  if (markets.length && marketList.length && marketOverlap.length === 0) return null;

  let score = 0;
  const reasons: string[] = [];
  const warnings: string[] = [];
  if (marketOverlap.length) { score += 4; reasons.push(`Supports the user's selected market(s): ${marketOverlap.join(", ")}.`); }
  else if (!marketList.length) warnings.push("Supported markets are not specified in the prop firm record.");
  if (countryResult.explicit && country) { score += 3; reasons.push(`Country eligibility matches ${country}.`); }
  else warnings.push("Country eligibility is not explicitly confirmed in the prop firm record.");
  const bestFor = boundedList(firm.bestFor).map(normalized);
  if (experienceTerms(experience).some((term) => bestFor.some((item) => item.includes(term)))) {
    score += 1; reasons.push(`The firm's best-for description mentions the user's ${experience.toLowerCase()} experience level.`);
  }
  if (Array.isArray(firm.challengePlans) && firm.challengePlans.length) reasons.push(`${firm.challengePlans.length} challenge plan(s) are available for comparison.`);
  else warnings.push("No challenge plan is recorded; fees and drawdown rules cannot be compared.");
  if (!firm.newsTradingAllowed) warnings.push("News trading is not marked as allowed in the Admin record; check the exact challenge rules.");

  return {
    id: firm.id,
    name: firm.name,
    website: firm.website,
    referralUrl: firm.referralUrl,
    logoUrl: firm.logoUrl,
    headquarters: firm.headquarters,
    description: boundedText(firm.description),
    markets: marketList,
    platformNames: boundedList(firm.platformNames),
    supportedCountries: boundedList(firm.supportedCountries),
    restrictedCountries: boundedList(firm.restrictedCountries),
    payoutFrequency: boundedText(firm.payoutFrequency, 120),
    firstPayoutAfter: boundedText(firm.firstPayoutAfter, 120),
    payoutMethods: boundedList(firm.payoutMethods),
    minimumPayout: boundedText(firm.minimumPayout, 100),
    newsTradingAllowed: Boolean(firm.newsTradingAllowed),
    overnightHoldingAllowed: Boolean(firm.overnightHoldingAllowed),
    weekendHoldingAllowed: Boolean(firm.weekendHoldingAllowed),
    eaAllowed: Boolean(firm.eaAllowed),
    copyTradingAllowed: Boolean(firm.copyTradingAllowed),
    consistencyRule: boundedText(firm.consistencyRule),
    prohibitedStrategies: boundedText(firm.prohibitedStrategies),
    disclosures: boundedText(firm.disclosures, 500),
    bestFor: boundedList(firm.bestFor),
    challengePlans: Array.isArray(firm.challengePlans) ? firm.challengePlans.slice(0, 5).map((plan: any) => ({
      id: plan.id, name: boundedText(plan.name, 100), steps: boundedText(plan.steps, 100),
      accountSize: boundedText(plan.accountSize, 100), entryFee: boundedText(plan.entryFee, 100),
      currency: boundedText(plan.currency, 12), profitTargetPhase1: boundedText(plan.profitTargetPhase1, 60),
      profitTargetPhase2: boundedText(plan.profitTargetPhase2, 60), maxDailyDrawdown: boundedText(plan.maxDailyDrawdown, 60),
      maxTotalDrawdown: boundedText(plan.maxTotalDrawdown, 60), drawdownType: boundedText(plan.drawdownType, 100),
      minimumTradingDays: boundedText(plan.minimumTradingDays, 60), maximumTradingDays: boundedText(plan.maximumTradingDays, 60),
      leverage: boundedText(plan.leverage, 60), profitSplit: boundedText(plan.profitSplit, 60),
      refundableFee: Boolean(plan.refundableFee), notes: boundedText(plan.notes, 220)
    })) : [],
    matchScore: score,
    matchReasons: reasons,
    warnings
  };
}

async function loadContext(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true, name: true, country: true, career: true, status: true,
      traderPassport: {
        select: {
          status: true, experience: true, markets: true, style: true, riskProfile: true,
          instruments: true, capitalRange: true, preferredSession: true, timeframe: true,
          platform: true, broker: true, objectives: true, updatedAt: true
        }
      },
      passportSubmissions: {
        take: 1, orderBy: { submittedAt: "desc" },
        select: { answers: true, submittedAt: true }
      }
    }
  });
  if (!user || user.status !== "ACTIVE") throw httpError("User account is unavailable.", 401);

  const passport = user.traderPassport;
  const answers = pickPassportAnswers(user.passportSubmissions[0]?.answers);
  const markets = passport?.markets?.length ? passport.markets : boundedList(answers.markets ?? answers.preferred_markets ?? answers.markets_you_trade);
  const experience = passport?.experience ?? String(answers.experience ?? answers.trading_experience ?? "");
  const country = user.country ?? "";

  const [brokerRows, firmRows, instruments] = await Promise.all([
    prisma.broker.findMany({
      where: { status: "PUBLISHED", isActive: true },
      include: {
        accountTypes: { orderBy: { sortOrder: "asc" } },
        regulations: { orderBy: { sortOrder: "asc" } }
      },
      orderBy: { updatedAt: "desc" }, take: 150
    }),
    prisma.propFirm.findMany({
      where: { status: "PUBLISHED", isActive: true },
      include: { challengePlans: { orderBy: { sortOrder: "asc" } } },
      orderBy: { updatedAt: "desc" }, take: 150
    }),
    prisma.marketInstrument.findMany({
      where: { enabled: true },
      select: { symbol: true, name: true, market: true, bid: true, ask: true, lastPrice: true, priceUpdatedAt: true, refreshSeconds: true },
      orderBy: [{ priceUpdatedAt: "desc" }, { symbol: "asc" }], take: 30
    })
  ]);

  const brokerMatches = brokerRows
    .map((broker) => rankBroker(broker, markets, country, experience))
    .filter((item): item is MatchRecord<Record<string, unknown>> => Boolean(item))
    .sort((a, b) => b.matchScore - a.matchScore || String(a.name).localeCompare(String(b.name)))
    .slice(0, 8);

  const propFirmMatches = firmRows
    .map((firm) => rankPropFirm(firm, markets, country, experience))
    .filter((item): item is MatchRecord<Record<string, unknown>> => Boolean(item))
    .sort((a, b) => b.matchScore - a.matchScore || String(a.name).localeCompare(String(b.name)))
    .slice(0, 8);

  const marketData = instruments.map((instrument) => {
    const updatedMs = instrument.priceUpdatedAt?.getTime() ?? 0;
    const staleAfterMs = Math.max(60, instrument.refreshSeconds * 3) * 1000;
    return {
      symbol: instrument.symbol,
      name: instrument.name,
      market: instrument.market,
      bid: instrument.bid,
      ask: instrument.ask,
      lastPrice: instrument.lastPrice,
      priceUpdatedAt: instrument.priceUpdatedAt?.toISOString() ?? null,
      freshness: !updatedMs ? "NOT_AVAILABLE" : Date.now() - updatedMs > staleAfterMs ? "STALE" : "RECENT"
    };
  });

  const userProfile = {
    displayName: user.name,
    country: user.country,
    career: user.career
  };
  const traderPassport = passport ? {
    status: passport.status,
    experience: passport.experience,
    markets: passport.markets.slice(0, 20),
    tradingStyle: passport.style,
    riskProfile: passport.riskProfile,
    instruments: passport.instruments.slice(0, 30),
    capitalRange: boundedText(passport.capitalRange, 160),
    preferredSession: boundedText(passport.preferredSession, 100),
    timeframe: boundedText(passport.timeframe, 100),
    platform: boundedText(passport.platform, 120),
    preferredBroker: boundedText(passport.broker, 120),
    objectives: boundedText(passport.objectives, 800),
    updatedAt: passport.updatedAt.toISOString(),
    additionalSavedAnswers: answers
  } : {
    status: "NOT_CREATED",
    additionalSavedAnswers: answers
  };

  const existingAccounts = {
    accountRecordsAvailable: false,
    explanation: "The current Prisma schema stores preferred broker and platform on TraderPassport, but has no separate user-owned live broker-account or prop-challenge-account model. Do not treat preferences as proof of an account.",
    preferredBroker: passport?.broker || null,
    preferredPlatform: passport?.platform || null
  };

  return {
    userProfile,
    traderPassport,
    existingAccounts,
    aiPreferences: answers,
    brokerCatalog: brokerMatches,
    propFirmCatalog: propFirmMatches,
    marketContext: {
      fetchedAt: new Date().toISOString(),
      instruments: marketData,
      note: "Only enabled instruments from the shared Market Data Management module are supplied. NOT_AVAILABLE and STALE prices must not be described as live."
    },
    economicCalendar: [],
    financialNews: [],
    recommendationMeta: {
      brokerCandidatesConsidered: brokerRows.length,
      brokerMatchesReturned: brokerMatches.length,
      profileStatus: passport ? passport.status : "PASSPORT_NOT_FOUND",
      propFirmCandidatesConsidered: firmRows.length,
      propFirmMatchesReturned: propFirmMatches.length,
      catalogRule: "Only Admin-published and active records are eligible. Country restrictions and explicit market mismatches are filtered before ranking."
    }
  };
}

export async function buildUserTradingContext(userId: string) {
  return loadContext(userId);
}

export async function getUserTradingRecommendations(userId: string) {
  const context = await loadContext(userId);
  return {
    generatedAt: new Date().toISOString(),
    profile: {
      country: context.userProfile.country,
      experience: (context.traderPassport as JsonRecord).experience ?? null,
      markets: (context.traderPassport as JsonRecord).markets ?? []
    },
    brokers: context.brokerCatalog,
    propFirms: context.propFirmCatalog,
    meta: context.recommendationMeta
  };
}
