import type { MarketDataProvider } from "@prisma/client";
import { decryptMarketApiKey } from "./market-data.crypto.service";

const instruments = [
  { vendor:"goldapi", symbol:"XAU/USD", code:"XAU", name:"Gold · USD/troy oz · Gold API" },
  { vendor:"goldapi", symbol:"XAG/USD", code:"XAG", name:"Silver · USD/troy oz · Gold API" },
  { vendor:"eiadaily", symbol:"WTI/USD", code:"RWTC", name:"WTI Crude Oil · EIA daily · USD/barrel" },
  { vendor:"eiadaily", symbol:"BRENT/USD", code:"RBRTE", name:"Brent Crude Oil · EIA daily · USD/barrel" },
  { vendor:"eiadaily", symbol:"NG/USD", code:"RNGWHHD", name:"Henry Hub Natural Gas · EIA daily · USD/MMBtu" }
];
export function commodityCatalog(vendor: string) {
  return instruments.filter(i=>i.vendor===vendor).map(i=>({...i,base:i.symbol.split("/")[0],quote:"USD"}));
}
export function commodityVendor(provider: Pick<MarketDataProvider,"vendor">) {
  const vendor = provider.vendor.toLowerCase().replace(/[^a-z0-9]/g,"");
  return vendor==="goldapi" || vendor==="eiadaily" ? vendor : null;
}
type Quote = { price:number; at:Date; source:string };
const cache = new Map<string,{until:number;quote:Quote}>();
const pending = new Map<string,Promise<Quote>>();
let nextMetalCall = 0;
async function request(url: URL) {
  try {
    const res=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(9500),headers:{Accept:"application/json"}});
    if (!res.ok) throw new Error("HTTP "+res.status);
    return await res.json() as any;
  } catch(e) {
    // Never surface upstream URLs, keys or request bodies.
    const status=e instanceof Error && /^HTTP \d{3}$/.test(e.message) ? e.message : "request failed";
    throw new Error(url.host+" "+status+". Check connectivity, credentials and rate limits.");
  }
}
function validPrice(raw:unknown) {
  if (typeof raw!=="number" && typeof raw!=="string") return null;
  const n=Number(raw);
  return Number.isFinite(n) && n>0 ? n : null;
}
async function fetchQuote(provider:MarketDataProvider, code:string):Promise<Quote> {
  if (commodityVendor(provider)==="goldapi") {
    const wait=Math.max(0,nextMetalCall-Date.now());
    nextMetalCall=Date.now()+wait+1100;
    if (wait) await new Promise(resolve=>setTimeout(resolve,wait));
    const data=await request(new URL("https://api.gold-api.com/price/"+code));
    const at=new Date(String(data?.updatedAt));
    const price=validPrice(data?.price);
    if (data?.symbol!==code || data?.currency!=="USD" || price===null || !Number.isFinite(at.getTime()) || at.getTime()>Date.now()+60000)
      throw new Error("Gold API returned an invalid symbol, unit, price or timestamp.");
    return {price,at,source:"Gold API · USD/troy oz"};
  }
  if (!provider.apiKeyCiphertext) throw new Error("Save your free EIA API key in Data Providers.");
  const route=code==="RNGWHHD" ? "natural-gas/pri/fut" : "petroleum/pri/spt";
  const url=new URL("https://api.eia.gov/v2/"+route+"/data/");
  let apiKey:string;
  try {apiKey=decryptMarketApiKey(provider.apiKeyCiphertext);}
  catch {throw new Error("EIA key unavailable. Check the saved credentials.");}
  url.search=new URLSearchParams({api_key:apiKey,frequency:"daily","data[0]":"value","facets[series][]":code,"sort[0][column]":"period","sort[0][direction]":"desc",length:"10"}).toString();
  const data=await request(url);
  const rows: any[]=Array.isArray(data?.response?.data)?data.response.data:[];
  for (const row of rows) {
    if (row?.series!==code || !/^\d{4}-\d{2}-\d{2}$/.test(row.period)) continue;
    const at=new Date(row.period+"T00:00:00Z");
    const price=validPrice(row.value);
    if (price===null || !Number.isFinite(at.getTime()) || at.getTime()>Date.now() || at.toISOString().slice(0,10)!==row.period) continue;
    return {price,at,source:"EIA daily spot · "+row.period};
  }
  throw new Error("EIA returned no valid daily observation for "+code+". Check your API key and series.");
}
export async function commodityQuote(provider:MarketDataProvider,symbol:string,force=false):Promise<Quote> {
  const vendor=commodityVendor(provider);
  const instrument=instruments.find(i=>i.vendor===vendor && i.symbol===symbol);
  if(!instrument) throw new Error("Unsupported symbol for this commodity provider.");
  const expected=vendor==="goldapi"?"https://api.gold-api.com":"https://api.eia.gov";
  if(provider.baseUrl.trim().replace(/\/+$/,"")!==expected) throw new Error("Set the provider URL to "+expected);
  const key=[provider.id,vendor,symbol,provider.apiKeyCiphertext].join("|");
  const cached=cache.get(key);
  if(!force && cached && cached.until>Date.now())return cached.quote;
  const current=pending.get(key);
  if(current)return current;
  const task=fetchQuote(provider,instrument.code).then(quote=>{
    if(cache.size>64)cache.clear();
    const minimum=vendor==="goldapi"?30:3600;
    cache.set(key,{until:Date.now()+1000*Math.max(minimum,provider.refreshSeconds||0),quote});
    return quote;
  }).finally(()=>pending.delete(key));
  pending.set(key,task);
  return task;
}
