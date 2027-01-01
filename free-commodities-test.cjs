const assert=require('node:assert/strict');
const base='./dist/modules/admin/market-data/market-data.';
const td={id:'td',name:'Twelve Data',vendor:'TWELVE_DATA',category:'PRICES',enabled:true,baseUrl:'https://api.twelvedata.com',apiKeyCiphertext:'test',rateLimitPerMinute:8};
const metal={...td,id:'metal',name:'Gold API',vendor:'GOLD_API',baseUrl:'https://api.gold-api.com',apiKeyCiphertext:null};
const energy={...td,id:'energy',name:'EIA Daily',vendor:'EIA_DAILY',baseUrl:'https://api.eia.gov'};
const providers={td,metal,energy};
const rows=['XAG/USD','WTI/USD','XAU/USD','BRENT/USD','NG/USD'].map((symbol,i)=>({id:symbol,market:'COMMODITIES',symbol,provider:[td,td,metal,energy,energy][i]}));
let alt=true, goldCalls=0;
const writes=[];
const prisma={marketDataProvider:{findUnique:({where})=>providers[where.id],findFirst:async({where})=>{assert.equal(where.vendor,'GOLD_API');assert(where.enabled);return alt?metal:null},update:()=>{}},
marketInstrument:{findMany:async()=>rows,update:({where,data})=>{writes.push([where.id,data]);Object.assign(rows.find(r=>r.id===where.id),data)}},
marketPriceHistory:{create:()=>{}},$transaction:async()=>{}};
function mock(path,exports){const id=require.resolve(path);require.cache[id]={id,loaded:true,exports}}
mock('./dist/lib/prisma',{prisma});mock(base+'crypto.service',{decryptMarketApiKey:()=> 'fake-secret'});
const {searchMarketAssets}=require(base+'asset-search.service');
const {syncMarketPrices}=require(base+'price-sync.service');
const {commodityQuote}=require(base+'commodities');
const {testMarketProvider}=require(base+'provider-test.service');
global.fetch=async url=>{
 if(url.hostname==='api.twelvedata.com'){
   return Response.json(Object.fromEntries(url.searchParams.get('symbol').split(',').map(s=>[s,{status:'error',message:s+' is not available with your plan.'}])));
 }
 if(url.hostname==='api.gold-api.com'){
   goldCalls++;
   assert(!url.search);
   const symbol=url.pathname.split('/').pop();
   return Response.json({symbol,currency:'USD',price:symbol==='XAG'?32:2500,updatedAt:'2026-01-02T10:20:00Z'});
 }
 assert.equal(url.hostname,'api.eia.gov');
 assert.equal(url.searchParams.get('api_key'),'fake-secret');
 const series=url.searchParams.get('facets[series][]');
 assert.equal(url.pathname,series==='RNGWHHD'?'/v2/natural-gas/pri/fut/data/':'/v2/petroleum/pri/spt/data/');
 return Response.json({response:{data:[{period:'2026-01-03',series,value:null},{period:'2026-01-02',series,value:String({RWTC:70,RBRTE:74,RNGWHHD:3.05}[series])}]}});
};
(async()=>{
 const search=(providerId,q)=>searchMarketAssets({providerId,market:'COMMODITIES',q,limit:10,mode:'single',base:''});
 assert.equal((await search('metal','Silver')).items[0].symbol,'XAG/USD');
 assert.equal((await search('energy','crude')).total,2);
 assert.equal((await search('energy','gas')).items[0].symbol,'NG/USD');
 assert.equal((await testMarketProvider(energy)).ok,true);
 const r=await syncMarketPrices();
 assert.equal(r.instrumentsUpdated,4,JSON.stringify(r));assert.equal(r.instrumentsFailed,1);
 assert.match(r.message,/Gold API fallback/);
 assert.equal(rows[0].lastPrice,32);assert.equal(rows[1].lastPrice,undefined);
 rows[1].provider=energy;
 const done=await syncMarketPrices();assert.equal(done.instrumentsUpdated,5);
 assert.equal(rows[1].lastPrice,70);assert.equal(rows[4].lastPrice,3.05);
 assert.equal(rows[1].priceUpdatedAt.toISOString(),'2026-01-02T00:00:00.000Z');
 assert.equal(writes.length,5);assert.equal(goldCalls,2);
 alt=false;assert.equal((await syncMarketPrices()).instrumentsFailed,1);
 await assert.rejects(commodityQuote(energy,'XAG/USD'),/Unsupported/);
 await assert.rejects(commodityQuote({...energy,baseUrl:'https://example.invalid'},'WTI/USD'),/Set the provider/);
 await assert.rejects(commodityQuote({...energy,apiKeyCiphertext:null},'WTI/USD'),/free EIA/);
 global.fetch=async()=>Response.json({message:'fake-secret'},{status:403});
 const fail=await testMarketProvider(energy);assert.equal(fail.ok,false);assert(!fail.message.includes('fake-secret'));
 console.log('PASS commodity feeds, plan fallback, no silent daily substitution, timestamps, failure handling, caching.');
})().catch(e=>{console.error(e);process.exitCode=1});
