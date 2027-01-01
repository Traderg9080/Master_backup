const assert=require('node:assert/strict');
function mock(path,exports){const id=require.resolve(path);require.cache[id]={id,loaded:true,exports}}
const provider={id:'td',vendor:'TWELVE_DATA',apiKeyCiphertext:'mock'};
const prisma={marketInstrument:{findFirst:()=>({id:'metal',symbol:'XAU/USD',market:'COMMODITIES',provider})}};
mock('./dist/lib/prisma',{prisma});
mock('./dist/modules/admin/market-data/market-data.crypto.service',{decryptMarketApiKey:()=> 'test'});
const {getLiveChartController}=require('./dist/modules/user/market-data/user-market-data.controller');
const {checkCandles}=require('./dist/modules/user/ai/signal-evidence');
const now=Math.floor(Date.now()/60000)*60000;
const bar={open:2200,low:2198,high:2210,close:2205,time:new Date(now-60000)};
global.fetch=async url=>{
 assert.equal(url.searchParams.get('interval'),'1min');
 return Response.json({meta:{symbol:'XAU/USD',interval:'1min'},values:[{...bar,datetime:bar.time.toISOString().slice(0,19).replace('T',' ')}]});
};
(async()=>{
 const req={user:{sub:'test'},query:{preview:'signal',timeframe:'1m'},params:{instrumentId:'metal'}};
 let data;
 await getLiveChartController(req,{setHeader(){},json:r=>{data=r.data}});
 assert.equal(data.count,1);assert.equal(data.ready,false);assert.equal(data.body,'Bullish candle');
 assert.equal(data.last.close,2205);
 const setup={timeframe:'1m',instrumentId:'metal'};
 const chart={...setup,instrumentSymbol:'XAU/USD',actualTimeframe:'1m',source:'TWELVEDATA',points:[bar],fetchedAt:new Date(now-1)};
 assert.throws(()=>checkCandles(chart,setup,now+2000,true),/0\/40/);
 chart.fetchedAt=new Date(now);
 assert.throws(()=>checkCandles(chart,setup,now+2000),/1\/40/);
 chart.points=Array.from({length:40},(_,i)=>({...bar,time:new Date(now-(i+1)*60000)}));
 assert(checkCandles(chart,setup,now+2000).verified);
 console.log("PASS one-minute preview, incomplete cache, partial history and 40 closed bars.");
})().catch(e=>{console.error(e);process.exitCode=1});
