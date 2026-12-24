// Run with node tests/ai-modules.cjs after npm run build. No DB or network needed.
const assert=require('node:assert/strict');
const {parseUsage,price,historyWindow,needsMarket,instructions,family}=require('../dist/modules/user/ai/module-policy');
const {userAiChatSchema,MODULES}=require('../dist/modules/user/ai/user-ai.validation');
for(const key of MODULES) {
  assert.ok(instructions[key]); assert.ok(family(key));
  assert.ok(userAiChatSchema.safeParse({module:key,message:'Testing'}).success);
}
assert.equal(userAiChatSchema.safeParse({module:'bad',message:'test'}).success,false);
assert.equal(userAiChatSchema.safeParse({message:'test',modelId:'bypass'}).success,false);
assert.equal(needsMarket('hello','general','Instrument: BTC'),false);
assert.equal(needsMarket('current BTC price','general',''),true);
assert.equal(needsMarket('price','risk',''),false);
assert.equal(historyWindow([{role:'user',content:'test'}],0).length,0);
assert.equal(parseUsage({promptTokenCount:12,candidatesTokenCount:4,thoughtsTokenCount:2},1,1).outputTokens,6);
assert.equal(parseUsage({input_tokens:5,cache_read_input_tokens:12,cache_creation_input_tokens:3,output_tokens:4},1,1).inputTokens,20);
assert.equal(parseUsage({},9,8).tokenSource,'estimated');
const u=parseUsage({prompt_tokens:10,completion_tokens:0,cost:0},90,99);
assert.equal(u.outputTokens,0);
assert.equal(price('OPENROUTER',u,2,4).estimatedCostUsd,0);
assert.equal(price('OPENAI',u,2,4).estimatedCostUsd,0.00002);
assert.equal(price('OPENAI',u,0,0).costSource,'unpriced');

function stub(path,exports){
  const id=require.resolve('../dist/'+path);
  require.cache[id]={id,filename:id,loaded:true,exports};
}
let route=null,disabled=false,request,log,kind='OPENROUTER',calls=0;
const prisma={
 aiRuntimeSettings:{findUnique:async()=>({textGenerationEnabled:true,defaultModelId:'default',defaultPromptId:'master'})},
 aiModuleRoute:{findUnique:async()=>route},
 aiModel:{findUnique:async({where})=>({id:where.id,enabled:!disabled,modelId:where.id,maxOutputTokens:2000,contextTokens:8000,inputCostPerMillion:'1',outputCostPerMillion:'4',provider:{kind,id:'provider',name:'test',enabled:true,apiKeyCiphertext:'mock',baseUrl:'https://example.invalid'}})},
 aiPrompt:{findUnique:async({where})=>({enabled:true,name:where.id,version:1,content:where.id==='master'?'UNRELATED'.repeat(500):'CUSTOM {{MARKET_CONTEXT_JSON}} {{LIVE_MARKET_JSON}}'})},
 aiLimits:{findUnique:async()=>null},userSubscription:{findMany:async()=>[]},subscriptionPlan:{findFirst:async()=>null},
 aiUsageLog:{count:async()=>0,aggregate:async()=>({_sum:{}}),create:async({data})=>{log=data}},
 user:{update:async()=>{}},userNotification:{createMany:async()=>{}}
};
stub('lib/prisma',{prisma});
stub('modules/admin/ai-tools/ai-provider-crypto.service',{decryptProviderApiKey:()=> 'fake'});
stub('modules/user/credits/ai-token-purchases.service',{getPurchasedAiTokenBalance:async()=>0,getPurchasedAiTokenUsage:async()=>0,getWalletCreditAutoTokenConversion:async()=>({enabled:false})});
stub('modules/user/recommendations/user-trading-context.service',{});
stub('modules/user/market-data/user-market-data.service',{getUserLiveTicker:async()=>({items:[{symbol:'BTC',name:'unique-price-row',lastPrice:12}]})});
stub('modules/user/market-news/market-news.live.service',{getLiveNews:async()=>({items:[]})});
stub('modules/user/market-calendar/market-calendar.service',{getCalendar:async()=>[]});
global.fetch=async(url,init)=>{
  calls++;request=JSON.parse(init.body);
  return Response.json({choices:[{message:{content:'answer'}}],usage:{prompt_tokens:100,completion_tokens:25,cost:0.005}});
};
const {generateUserText}=require('../dist/modules/user/ai/user-ai.service');
const run=(message,module,history=[])=>generateUserText('test',userAiChatSchema.parse({message,module,history}));
(async()=>{
  const first=await run('Hello','general');
  assert.equal(first.usage.totalTokens,125);
  assert.equal(log.estimatedCostUsd,0.005);assert.equal(log.costSource,'provider');
  assert.equal(request.messages.length,2);assert.doesNotMatch(JSON.stringify(request),/UNRELATED|unique-price-row/);
  console.log('New chat system characters:',request.messages[0].content.length);
  const history=Array.from({length:12},(_,i)=>({role:i%2?'assistant':'user',content:'prior-'+i}));
  await run('Continue','general',history);
  assert.equal(request.messages.length,4);
  assert.equal(request.messages[1].content,'prior-10');
  kind='OPENAI';
  route={modelId:'smaller',promptId:'specific',historyTurns:0,outputLimit:160};
  await run('Check size','calculator',history);
  assert.equal(request.model,'smaller');assert.equal(request.max_tokens,160);
  assert.equal(request.messages.length,2);assert.match(request.messages[0].content,/CUSTOM/);
  assert.equal(log.module,'calculator');assert.equal(log.estimatedCostUsd,0.0002);
  assert.equal(log.costSource,'estimated');
  await run('BTC chart','chart');
  assert.equal(request.messages[0].content.split('unique-price-row').length,2);
  disabled=true;
  await assert.rejects(run('test','chart'),e=>e.code==='AI_MODEL_DISABLED');
  assert.equal(calls,4);
  console.log('PASS: module validation, routing, history, price, token sources, context deduplication, disabled model');
})().catch(e=>{console.error(e);process.exitCode=1});
