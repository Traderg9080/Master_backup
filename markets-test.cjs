const assert=require('node:assert/strict');
const base='./dist/modules/admin/market-data/market-data.';
const td={id:'td',name:'Twelve Data',vendor:'TWELVE_DATA',category:'PRICES',enabled:true,baseUrl:'https://api.twelvedata.com',apiKeyCiphertext:'test',rateLimitPerMinute:30};
const bn={...td,id:'bn',vendor:'BINANCE',name:'Binance',baseUrl:'https://api.binance.com'};
const providers={td,bn},saved=[],prices=new Map();
const prisma={marketDataProvider:{findUnique:({where})=>providers[where.id],update:()=>{}},
marketInstrument:{findFirst:({where})=>saved.find(x=>x.market===where.market&&x.symbol===where.symbol),
create:({data})=>{let row={...data,id:String(saved.length),provider:providers[data.providerId]};saved.push(row);return row},
findMany:()=>saved,update:({where,data})=>prices.set(saved[where.id].symbol,data.lastPrice)},
adminAuditLog:{create:()=>{}}, marketPriceHistory:{create:()=>{}},$transaction:async fn=>typeof fn==='function'?fn(prisma):fn};
function mock(path,exports){const id=require.resolve(path);require.cache[id]={id,loaded:true,exports}}
mock('./dist/lib/prisma',{prisma});mock(base+'crypto.service',{decryptMarketApiKey:()=> 'fake'});
const {searchMarketAssets,resolveMarketPair}=require(base+'asset-search.service');
const {saveInstrument,requestMarketSync}=require(base+'service');
const {instrumentInputSchema}=require(base+'validation');
const data={
 '/forex_pairs':[{symbol:'EUR/USD',currency_base:'Euro',currency_quote:'US Dollar'},{symbol:'USD/JPY',currency_base:'US Dollar',currency_quote:'Japanese Yen'}],
 '/cryptocurrencies':[{symbol:'ETH/USD',currency_base:'Ethereum',currency_quote:'US Dollar'}],
 '/indices':[{symbol:'IDX-1',name:'Test Index',currency:'USD'}],
 '/stocks':[{symbol:'ABC',exchange:'NYSE',currency:'USD'},{symbol:'ABC',exchange:'LSE',currency:'GBP'}],
 '/commodities':[{symbol:'GAU/USD',name:'Gold Gram'}],
 '/symbol_search':[{symbol:'TEST-Z7-OTHER',instrument_type:'Common Stock'},{instrument_type:'Futures',symbol:'TEST-Z7',name:'Test contract',currency:'USD'}]};
let binanceCalls=0,throttle=false;
global.fetch=async url=>{
 const sym=url.searchParams.get('symbol');
 if(data[url.pathname])return Response.json({data:data[url.pathname]});
 if(url.pathname.endsWith('exchangeInfo'))return Response.json({symbols:[{status:'TRADING',baseAsset:'BTC',quoteAsset:'USDT'}]});
 if(url.pathname.endsWith('24hr')){
   binanceCalls++;
   if(throttle)return Response.json({}, {status:429});
   return Response.json({symbol:'BTCUSDT',lastPrice:'101'});
 }
 assert.equal(url.pathname,'/price');
 const expected=['EUR/USD','USD/JPY','ETH/USD','IDX-1','ABC:NYSE','ABC:LSE','GAU/USD','TEST-Z7'];
 assert.deepEqual(sym.split(',').sort(),expected.sort());
 return Response.json(Object.fromEntries(expected.map((s,i)=>[s,{price:String(10+i)}])));
};
async function search(market,mode='single',providerId='td',base=''){
 return (await searchMarketAssets({providerId,market,mode,base,q:market==='FUTURES'?'TEST':'',limit:50})).items;
}
async function save(item,providerId='td'){
 return saveInstrument(instrumentInputSchema.parse({...item,providerId,enabled:true}),undefined,'demo');
}
(async()=>{
 const forex=await search('FOREX');
 assert.deepEqual(forex.map(x=>x.symbol).sort(),['EUR','USD']);
 await save(forex.find(x=>x.symbol==='EUR'));
 await save(forex.find(x=>x.symbol==='USD'));
 assert.deepEqual((await search('FOREX','quote','td','USD')).map(x=>x.symbol),['JPY']);
 for(const [market,providerId,b,q] of [['FOREX','td','USD','JPY'],['CRYPTO','td','ETH','USD'],['CRYPTO','bn','BTC','USDT']]){
   const pair=await resolveMarketPair({market,providerId,base:b,quote:q});
   assert.equal(pair.symbol,b+'/'+q);await save(pair,providerId);
 }
 await save((await search('CRYPTO','single','bn')).find(x=>x.symbol==='BTC'),'bn');
 for(const market of ['STOCKS','INDICES','COMMODITIES','FUTURES']){
   const items=await search(market);assert.equal(items.length,market==='STOCKS'?2:1);
   for(const item of items)await save(item);
 }
 await assert.rejects(save(forex[0]),/already exists/);
 await assert.rejects(search('STOCKS','single','bn'),/only supplies/);
 await assert.rejects(save({...forex[0],symbol:'JPY'}),/No direct/);
 const r=await requestMarketSync('prices','admin');
 assert.equal(r.instrumentsUpdated,saved.length,JSON.stringify(r));assert.equal(r.instrumentsFailed,0);
 assert.equal(prices.get('USD'),1);assert.equal(prices.get('BTC'),101);
 assert.notEqual(prices.get('ABC:NYSE'),prices.get('ABC:LSE'));
 throttle=true;binanceCalls=0;
 const r2=await requestMarketSync('prices','admin');assert.equal(binanceCalls,1);
 assert.equal(r2.instrumentsFailed,2);assert.match(r2.results.find(r=>!r.ok).message,/rate limit/);
 console.log('PASS six catalogs, saves, duplicate, single/pair, exchanges, Binance 429, sync',r.message);
})().catch(e=>{console.error(e);process.exitCode=1});
