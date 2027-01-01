const assert=require('node:assert/strict');
const {checkCandles,freshQuote}=require('./dist/modules/user/ai/signal-evidence');
const td={id:'td',enabled:true,vendor:'TWELVE_DATA',apiKeyCiphertext:'encrypted'};
const provider={id:'gold',vendor:'GOLD_API',enabled:true};
let enabled=true;
const prisma={marketInstrument:{findFirst:({where})=>({id:where.id,symbol:'XAU/USD',market:'COMMODITIES',provider})},
 marketDataProvider:{findMany:({where})=>{assert(where.enabled);return enabled?[provider,td]:[]}},
 marketPriceHistory:{findMany:()=>[{price:3000,sampledAt:new Date()}]}};
function mock(path,exports){const id=require.resolve(path);require.cache[id]={id,loaded:true,exports}}
mock('./dist/lib/prisma',{prisma});
mock('./dist/modules/admin/market-data/market-data.crypto.service',{decryptMarketApiKey:key=>{assert.equal(key,'encrypted');return 'fixture'}});
const {getLiveChart}=require('./dist/modules/user/market-data/user-market-data.service');
const step=900000,now=Math.floor(Date.now()/step)*step+5000;
let scenario='ok',calls=0;
global.fetch=async url=>{
 calls++;
 assert.equal(url.hostname,'api.twelvedata.com');
 assert.equal(url.searchParams.get('symbol'),'XAU/USD');
 assert.equal(url.searchParams.get('interval'),'15min');
 assert.equal(url.searchParams.get('apikey'),'fixture');
 if(scenario==='plan')return Response.json({status:'error',message:'plan unavailable fixture'});
 const values=Array.from({length:41},(_,i)=>({datetime:new Date(now-5000-i*step).toISOString().slice(0,19).replace('T',' '),open:'3000',high:'3002',low:'2999',close:'3001'}));
 return Response.json({meta:{interval:scenario==='wrong'?'5min':'15min',symbol:'XAU/USD'},values});
};
(async()=>{
 const load=id=>getLiveChart('user',id,'24h',undefined,'15m');
 const setup={instrumentId:'metal',timeframe:'15m'};
 const [chart]=await Promise.all([load('metal'),load('metal')]);
 assert.equal(calls,1);
 const check=data=>checkCandles({...chart,...data},setup,now);
 assert.equal(check({}).candleCount,40);
 assert.equal(check({}).candles.length,40);
 assert.equal(check({source:'BINANCE'}).verified,true);
 assert.throws(()=>check({instrumentId:'other'}),/instrument/);
 assert.throws(()=>check({points:chart.points.slice(1)}),/39\/40/);
 assert.throws(()=>check({points:Array(42).fill(chart.points[0])}),/1\/40/);
 assert.throws(()=>check({points:chart.points.map(p=>({...p,high:1}))}),/OHLC/);
 assert.throws(()=>check({points:chart.points.map((p,i)=>({...p,time:new Date(now-5000-(41-i)*300000)}))}),/spacing|39\/40/);
 assert.throws(()=>checkCandles(chart,setup,now+step*4),/stale/);
 for(const [id,pattern] of [['wrong',/mismatch/],['plan',/plan access/],['missing',/Enable Twelve/]]){
   scenario=id;enabled=id!=='missing';
   const result=await load(id);
   assert.equal(result.source,'STORED');
   assert.throws(()=>checkCandles(result,{...setup,instrumentId:id},now),e=>e.status===422 && pattern.test(e.message)&&!e.message.includes('fixture')&&e.message.includes('0 verified bars. Received 1 5m'));
 }
 const q={price:3000,priceUpdatedAt:new Date(now),freshness:'FRESH'};
 assert(freshQuote(q,now));assert(!freshQuote(q,now+121000));assert(!freshQuote(q,now-100));assert(!freshQuote({...q,freshness:'STALE'},now));
 Object.assign(prisma,{aiRuntimeSettings:{findUnique:()=>({textGenerationEnabled:true,defaultModelId:'test'})},
 aiModuleRoute:{findUnique:()=>null},aiModel:{findUnique:()=>({enabled:true,provider:{enabled:true}})}});
 mock('./dist/config/env',{env:{}});
 const {generateUserText}=require('./dist/modules/user/ai/user-ai.service');
 await assert.rejects(generateUserText('user',{message:'test',signalSetup:{...setup,instrumentId:'missing'}}),e=>e.code==='SIGNAL_DATA_UNAVAILABLE'&&e.status===422);
 console.log('Signal feed and validation tests passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
