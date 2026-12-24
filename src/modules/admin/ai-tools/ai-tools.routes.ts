import {z} from "zod";
import {prisma} from "../../../lib/prisma";
import {MODULES} from "../../user/ai/user-ai.validation";
import {limits,instructions} from "../../user/ai/module-policy";

import { Router } from "express";
import rateLimit from "express-rate-limit";
import { validate } from "../../../middleware/validate";
import {
  limitsInputSchema,
  modelInputSchema,
  providerIdParamsSchema,
  providerInputSchema,
  promptInputSchema,
  toolInputSchema,
  usagePeriodSchema,
  textGenerationSettingsSchema
} from "./ai-tools.validation";
import {
  createModelController,
  createPromptController,
  createProviderController,
  createToolController,
  getConfigController,
  getUserUsageController,
  saveLimitsController,
  testProviderController,
  updateModelController,
  updatePromptController,
  updateProviderController,
  updateToolController,
  saveTextGenerationController
} from "./ai-tools.controller";

const router = Router();

const providerTestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many provider connection tests. Try again later." }
});

router.get("/config", getConfigController);
router.get("/usage/users", validate(usagePeriodSchema, "query"), getUserUsageController);

router.post("/providers", validate(providerInputSchema), createProviderController);
router.patch("/providers/:id", validate(providerIdParamsSchema, "params"), validate(providerInputSchema), updateProviderController);
router.post("/providers/:id/test", providerTestLimiter, validate(providerIdParamsSchema, "params"), testProviderController);

router.post("/models", validate(modelInputSchema), createModelController);
router.patch("/models/:id", validate(providerIdParamsSchema, "params"), validate(modelInputSchema), updateModelController);

router.post("/prompts", validate(promptInputSchema), createPromptController);
router.patch("/prompts/:id", validate(providerIdParamsSchema, "params"), validate(promptInputSchema), updatePromptController);

router.post("/tools", validate(toolInputSchema), createToolController);
router.patch("/tools/:id", validate(providerIdParamsSchema, "params"), validate(toolInputSchema), updateToolController);

router.put("/limits", validate(limitsInputSchema), saveLimitsController);
router.put("/text-generation", validate(textGenerationSettingsSchema), saveTextGenerationController);



const routeSchema=z.object({
  module:z.enum(MODULES),modelId:z.string().trim().max(128),
  promptId:z.string().trim().max(128),historyTurns:z.number().int().min(0).max(6),
  outputLimit:z.number().int().min(64).max(32768)
}).strict();

router.get("/modules",validate(usagePeriodSchema,"query"),async(req,res)=>{
  if(!req.admin?.sub){res.sendStatus(401);return;}
  const now=new Date();
  const start=req.query.period==="today"?new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())):
    new Date(now.getTime()-(req.query.period==="7d"?7:30)*86400000);
  const [routes,usage]=await Promise.all([
    prisma.aiModuleRoute.findMany(),
    prisma.aiUsageLog.groupBy({
      by:["module","apiModel","providerLabel","promptLabel","tokenSource","costSource","inputRate","outputRate","succeeded"],
      where:{createdAt:{gte:start}},
      _sum:{requestCount:true,inputTokens:true,outputTokens:true,estimatedCostUsd:true},
      orderBy:{_sum:{requestCount:"desc"}}
    })
  ]);
  res.json({routes:MODULES.map(module=>{
    const saved=routes.find(r=>r.module===module);
    return {module,instruction:instructions[module],...limits(module),...saved,modelId:saved?.modelId??"",promptId:saved?.promptId??"",configured:!!saved};
  }),usage});
});
router.put("/modules",validate(routeSchema),async(req,res)=>{
  const adminId=req.admin?.sub;
  if(!adminId){res.sendStatus(401);return;}
  const data=routeSchema.parse(req.body);
  if(data.modelId){
    const model=await prisma.aiModel.findUnique({where:{id:data.modelId},include:{provider:true}});
    if(!model?.enabled||!model.provider.enabled||(model.provider.kind!=="OLLAMA"&&!model.provider.apiKeyCiphertext)){
      res.status(400).json({message:"Choose an enabled model with a configured provider."});return;
    }
  }
  if(data.promptId){
    const prompt=await prisma.aiPrompt.findUnique({where:{id:data.promptId}});
    if(!prompt?.enabled){res.status(400).json({message:"Choose an enabled prompt."});return;}
  }
  const record={...data,modelId:data.modelId||null,promptId:data.promptId||null};
  await prisma.$transaction([
    prisma.aiModuleRoute.upsert({where:{module:data.module},create:record,update:record}),
    prisma.adminAuditLog.create({data:{adminId,action:"UPDATE_AI_MODULE",module:"AI_TOOLS",recordKey:data.module,metadata:data}})
  ]);
  res.json({success:true});
});

export default router;
