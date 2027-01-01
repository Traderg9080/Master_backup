const SIGNAL_TIMEFRAME_MS: Record<string, number> = {
  "1m": 60_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000,
  "1H": 3_600_000, "4H": 14_400_000, "1D": 86_400_000, "1W": 604_800_000
};

export function checkCandles(chart: any, setup: {instrumentId:string; timeframe:string}, now=Date.now(), preview=false) {
  const interval = SIGNAL_TIMEFRAME_MS[setup.timeframe];
  const source = String(chart.source || "UNKNOWN").toUpperCase();
  const actual = chart.actualTimeframe;
  const fail = (reason:string): never => {
    throw Object.assign(new Error(`WAIT · ${chart.instrumentSymbol || "Instrument"} ${setup.timeframe}. ${reason} No AI credits used.`),
      { status:422, code:"SIGNAL_DATA_UNAVAILABLE" });
  };
  if (!interval || chart.instrumentId !== setup.instrumentId || !chart.instrumentSymbol) fail("Check instrument and interval.");
  const rows:any[] = Array.isArray(chart.points) ? chart.points : [];
  if (chart.stale || actual !== setup.timeframe || !["BINANCE","BINANCE_DERIVED","TWELVEDATA","YAHOO"].includes(source)) {
    const detail = String(chart.providerError || "");
    const help = /plan|subscription|entitle/i.test(detail) ? "Check provider plan access for this symbol and interval."
      : /rate limit|cooling down|credits/i.test(detail) ? "Provider rate limit. Retry after cooldown."
      : /EIA daily/i.test(detail) ? "EIA supplies daily prices only."
      : /quotes only/i.test(detail) ? "Enable Twelve Data with a valid key for metal candles."
      : /mismatch/i.test(detail) ? "Provider symbol or interval mismatch."
      : "Check the candle provider, key and permissions in Admin.";
    fail(`0 verified bars. Received ${rows.length} ${actual || "unknown"} samples from ${source}${chart.stale ? " (stale)" : ""}. ${help}`);
  }
  const bars = new Map<number,{time:string;open:number;high:number;low:number;close:number}>();
  for (const row of rows) {
    const at = new Date(row?.time).getTime();
    if (!Number.isFinite(at) || at > now) fail("Invalid candle timestamp.");
    const fetched = chart.fetchedAt ? Date.parse(chart.fetchedAt) : now;
    if (!Number.isFinite(fetched)) fail("Missing provider fetch time.");
    if (at + interval > Math.min(now,fetched)) continue;
    const {open,high,low,close}=row;
    if (![open,high,low,close].every(n=>Number.isFinite(n)&&n>0) ||
        low>Math.min(open,close) || high<Math.max(open,close)) fail("Invalid OHLC values.");
    const bar={time:new Date(at).toISOString(),open,high,low,close};
    if (bars.has(at) && JSON.stringify(bars.get(at))!==JSON.stringify(bar)) fail("Conflicting candles.");
    bars.set(at,bar);
  }
  const times=[...bars.keys()].sort((a,b)=>a-b).slice(-80);
  if (!times.length || (!preview && times.length<40)) fail(`${times.length}/40 closed candles available from ${source}.`);
  const latest=times[times.length-1];
  if (now-latest>=2*interval) fail("Latest closed candle is stale. Check market hours and feed.");
  const recent=times.slice(-40);
  const gaps=recent.slice(1).map((time,i)=>time-recent[i]);
  // Allow session breaks, but never accept a different bar length as the requested interval.
  if (gaps.some(g=>g<interval || g%interval!==0) || gaps.filter(g=>g===interval).length<Math.floor(gaps.length*0.72))
    fail("Candle spacing does not verify the selected interval.");
  const candles=times.map(time=>bars.get(time)!);
  return {instrumentId:setup.instrumentId,symbol:chart.instrumentSymbol,name:chart.instrumentName,market:chart.market,
    requestedTimeframe:setup.timeframe,actualTimeframe:actual,source,stale:false,verified:times.length>=40,
    fetchedAt:chart.fetchedAt,lastCandleAt:new Date(latest).toISOString(),candleCount:candles.length,candles};
}

export function freshQuote(q:any, now=Date.now()) {
  const age=now-new Date(q?.priceUpdatedAt).getTime();
  return q?.freshness==="FRESH" && Number.isFinite(Number(q.price)) && Number(q.price)>0 && age>=0 && age<=120000;
}
