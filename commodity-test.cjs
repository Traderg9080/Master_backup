const assert = require('node:assert/strict');
const dir='./dist/modules/admin/market-data/market-data.';
const provider={id:'td',name:'Twelve Data',vendor:'TWELVE_DATA',category:'PRICES',enabled:true,updatedAt:new Date(),baseUrl:'https://api.twelvedata.com',apiKeyCiphertext:'dummy',rateLimitPerMinute:8};
const writes=[];
const symbols=['GAU/USD','GAU/EUR','GOLD-X','GAU/GBP','GAU/TRY'];
const rows=symbols.map(symbol=>({id:symbol,market:'COMMODITIES',symbol,provider,providerId:'td',quoteCurrency:''}));
const prisma={marketDataProvider:{findUnique:async()=>provider,update:async()=>{}},marketInstrument:{findMany:async()=>rows,update:({where,data})=>writes.push([where.id,data.lastPrice])},marketPriceHistory:{create:()=>{}},$transaction:async()=>{}};
function mock(path,exports){const id=require.resolve(path);require.cache[id]={id,loaded:true,exports};}
mock('./dist/lib/prisma',{prisma});
mock(dir+'crypto.service',{decryptMarketApiKey:()=> 'dummy-key'});
const {searchMarketAssets,listedCommodity}=require(dir+'asset-search.service');
const {syncMarketPrices}=require(dir+'price-sync.service');
let mode='error',calls=0;
global.fetch=async url=>{
 if(url.pathname==='/commodities')return Response.json({data:symbols.map(symbol=>({symbol,name:'Gold Gram',currency:'USD'}))});
 assert.equal(url.pathname,'/price');
 calls++;
 const list=url.searchParams.get('symbol').split(',');
 if(list.length===1){assert.deepEqual(list,['GAU/EUR']); return Response.json({price:'72.3'})}
 assert.deepEqual(list,symbols);
 const result=Object.fromEntries(list.map(s=>[s,{price:'81.2'}]));
 if(mode==='error')result['GAU/EUR']={status:'error',message:'Plan denied dummy-key'};
 else delete result['GAU/EUR'];
 return Response.json(result);
};
(async()=>{
 const result=await searchMarketAssets({market:'COMMODITIES',mode:'single',providerId:'td',q:'GAU/EUR',limit:10,base:''});
 assert.equal(result.items[0].baseCurrency,'GAU');assert.equal(result.items[0].quoteCurrency,'EUR');
 await assert.rejects(listedCommodity('td','GAU'),/complete commodity/);
 assert.deepEqual(await listedCommodity('td','GOLD-X'),{baseCurrency:'GOLD-X',quoteCurrency:'USD'});
 const partial=await syncMarketPrices();
 assert.equal(partial.instrumentsUpdated,4);assert.equal(partial.instrumentsFailed,1);
 assert.equal(calls,1);assert(!writes.some(([s])=>s==='GAU/EUR'));
 const failed=partial.results.find(r=>!r.ok);
 assert.equal(failed.symbol,'GAU/EUR');assert.match(failed.message,/Plan denied/);assert(!failed.message.includes('dummy-key'));
 mode='omission';calls=0;
 const full=await syncMarketPrices();assert.equal(full.instrumentsUpdated,5);assert.equal(calls,2);assert(writes.some(([s,p])=>s==='GAU/EUR'&&p===72.3));
 provider.rateLimitPerMinute=5; calls=0;
 assert.equal((await syncMarketPrices()).instrumentsFailed,1);assert.equal(calls,1);
 console.log('PASS catalog, units, invalid symbols, exact ticker, partial sync, redaction, omitted quote retry, budget');
})().catch(e=>{console.error(e);process.exitCode=1});
