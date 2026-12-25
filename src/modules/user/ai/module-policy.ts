import type { AiMode, ModuleKey } from "./user-ai.validation";
const families: Partial<Record<ModuleKey,AiMode>> = {
  overview:"brief", watchlist:"chart", calculator:"risk", checklist:"risk",
  moving:"news", central:"calendar", impact:"news", prediction:"chart"
};
export function family(key:ModuleKey):AiMode { return families[key] ?? key as AiMode; }
export const instructions: Record<ModuleKey,string> = {
  general:"Answer the current question directly. Keep simple answers short.",
  chart:"Analyse the selected chart, structure, levels and invalidation using supplied evidence.",
  signal:"Assess only the requested setup against verified evidence.",
  risk:"Review risk, exposure, loss scenarios and position sizing. Show assumptions.",
  news:"Summarize relevant headlines and separate reported facts from market implications.",
  calendar:"Explain the event, time, consensus and potential scenarios. Distinguish actuals from forecasts.",
  brief:"Give a short market brief with movers, catalysts and upcoming risks.",
  broker:"Compare relevant broker or prop firm terms using the catalog and user constraints.",
  journal:"Audit the supplied trade record. Identify patterns and concrete improvements.",
  overview:"Explain the current market snapshot and key changes.",
  watchlist:"Focus on the requested watchlist symbols and price changes.",
  calculator:"Explain the supplied calculation with units and check the arithmetic.",
  checklist:"Review only the proposed trade against the checklist. Identify missing checks.",
  moving:"Explain possible drivers of this move. Distinguish evidence from hypotheses.",
  central:"Summarize monetary policy, timing and potential market impact.",
  impact:"Explain the supplied news and likely impact on the named assets.",
  prediction:"Describe conditional scenarios, evidence, triggers, uncertainty and invalidation."
};
export function limits(key:ModuleKey) {
  return { historyTurns:key==="signal"?0:1, outputLimit:key==="signal"?1800:key==="general"?450:800 };
}
export function needsMarket(message:string,mode:AiMode,context:string) {
  if (["risk","broker","journal"].includes(mode)) return false;
  return mode!=="general" || /\b(price|live|today|now|current|markets?|quote|latest|movers?|btc|eth|gold|forex|crypto|bitcoin|ethereum|[a-z]{3}usd[t]?|usd[a-z]{3})\b/i.test(message) || /chart observations/i.test(context);
}
export function historyWindow<T extends {content:string;role:string}>(history:T[],turns:number) {
  if(!turns) return [];
  const recent=history.slice(-2*turns);
  if(recent[0]?.role==="assistant") recent.shift();
  return recent.map(m=>({...m,content:m.content.slice(0,1000)}));
}
export function parseUsage(value:unknown, fallbackInput:number,fallbackOutput:number) {
  const u=(value && typeof value==="object"?value:{}) as Record<string,unknown>;
  const count=(v:unknown)=>typeof v==="number" && Number.isSafeInteger(v) && v>=0?v:undefined;
  const i=count(u.prompt_tokens??u.input_tokens??u.promptTokenCount??u.prompt_eval_count);
  const o=count(u.completion_tokens??u.output_tokens??u.candidatesTokenCount??u.eval_count);
  const inputTokens=i===undefined?fallbackInput:i+(count(u.cache_creation_input_tokens)??0)+(count(u.cache_read_input_tokens)??0);
  const outputTokens=(o===undefined?fallbackOutput:o)+(count(u.thoughtsTokenCount)??0);
  return {inputTokens,outputTokens,tokenSource:i===undefined||o===undefined?"estimated":"provider",
    reportedCost:typeof u.cost==="number"&&Number.isFinite(u.cost)&&u.cost>=0?u.cost:undefined};
}
export function price(kind:string,usage:ReturnType<typeof parseUsage>,input:number,output:number) {
  if(kind==="OPENROUTER" && usage.reportedCost!==undefined) return {costSource:"provider",estimatedCostUsd:usage.reportedCost};
  if(kind==="OLLAMA" && !input && !output) return {costSource:"local",estimatedCostUsd:0};
  const estimatedCostUsd=(usage.inputTokens*input+usage.outputTokens*output)/1e6;
  return {costSource:input>0&&output>0?"estimated":"unpriced",estimatedCostUsd};
}
