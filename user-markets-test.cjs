const assert=require('node:assert/strict');
const dir='./dist/modules/user/market-data/';
const {USER_VISIBLE_MARKETS: markets, marketDisplay}=require(dir+'market-types');
const symbols=['EUR/USD','ETH/USD','ABC:NYSE','IDX-1','GAU/EUR','TEST-Z7'];
const rows=markets.map((market,i)=>({id:market,market,symbol:symbols[i],name:market,quoteCurrency:i===4?'':'USD',lastPrice:20,priceUpdatedAt:new Date(),provider:{id:'td',vendor:'TWELVE_DATA',apiKeyCiphertext:'dummy'}}));
const check=where=>{assert.equal(where.enabled,true);assert.equal(where.provider.is.enabled,true);assert.deepEqual(where.market.in,[...markets])};
const prisma={marketInstrument:{findMany:({where})=>rows.filter(r=>r.market===where.market),findFirst:({where})=>{check(where);return rows.find(r=>r.id===where.id)}},
userMarketWatchlist:{findMany:({where})=>{check(where.instrument);return rows.map(instrument=>({instrument}))},upsert:()=>{}},userCustomMarketInstrument:{findMany:()=>[]}};
function mock(path,exports){const id=require.resolve(path);require.cache[id]={id,loaded:true,exports}}
mock('./dist/lib/prisma',{prisma});mock('./dist/modules/admin/market-data/market-data.crypto.service',{decryptMarketApiKey:()=> 'dummy'});
const svc=require(dir+'user-market-data.service');
const ctl=require(dir+'user-market-data.controller');
let actual=[];
global.fetch=async url=>{
 assert.equal(url.host,'api.twelvedata.com');actual.push(url.searchParams.get('symbol'));
 return Response.json({values:[2,1].map(i=>({datetime:'2026-12-01 10:0'+i+':00',open:10,high:11,low:9,close:10}))});
};
(async()=>{
 assert.equal(markets.length,6);
 for (const row of rows) {
   let out;
   await ctl.searchUserMarketInstrumentsController({query:{market:row.market}},{json:data=>{out=data}});
   assert.equal(out.data[0].kind,['FOREX','CRYPTO'].includes(row.market)?'PAIR':'SINGLE');
   const chart=await svc.getLiveChart('user',row.id,'24h',undefined,'15m');
   assert.equal(chart.instrumentSymbol,row.symbol);assert.equal(chart.source,'TWELVEDATA');
   if(row.market==='COMMODITIES')assert.equal(chart.currency,'EUR');
 }
 assert.deepEqual(actual,symbols);
 const saved=await svc.addUserWatchlist('user','COMMODITIES');
 assert.equal(saved.length,6);assert.equal(saved[4].baseCurrency,'GAU');assert.equal(saved[4].quoteCurrency,'EUR');
 assert.equal(marketDisplay({market:'CRYPTO',symbol:'BTC'}).kind,'SINGLE');
 console.log('PASS six user markets, admin access filters, exact chart tickers, commodity unit and watchlist.');
})().catch(e=>{console.error(e);process.exitCode=1});
