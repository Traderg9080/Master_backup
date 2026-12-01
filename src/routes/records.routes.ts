import { Router } from "express";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { z } from "zod";

const router = Router();
const allowedModules = new Set([
  "brokers","prop-firms","users","ai-providers","ai-models","ai-prompts","ai-tools",
  "subscriptions","subscription-plans","subscription-requests","crypto-wallets","crypto-requests",
  "credits","credit-reward-rules","market-data-providers","market-data-instruments","knowledge-base-items",
  "knowledge-base-faqs","sales-leads","sales-enquiries","sales-follow-ups","trader-passports","passport-fields","passport-submissions"
]);
const recordSchema = z.record(z.string(), z.unknown()).refine((value) => Object.keys(value).length > 0, "Record cannot be empty");
const querySchema = z.object({ page:z.coerce.number().int().min(1).default(1), pageSize:z.coerce.number().int().min(1).max(100).default(20), search:z.string().trim().max(200).optional() });
const adminRecord = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;

router.get("/:module", async (req,res) => {
  const moduleName=req.params.module;
  if (!allowedModules.has(moduleName)) { res.status(404).json({success:false,message:"Unknown module"}); return; }
  const query=querySchema.safeParse(req.query);
  if (!query.success) { res.status(400).json({success:false,message:"Invalid query parameters"}); return; }
  const {page,pageSize,search}=query.data;
  const rows=await prisma.adminRecord.findMany({where:{module:moduleName},orderBy:{updatedAt:"desc"}});
  const filtered=search ? rows.filter((row)=>JSON.stringify(row.data).toLowerCase().includes(search.toLowerCase())) : rows;
  res.json({success:true,data:{items:filtered.slice((page-1)*pageSize,page*pageSize).map((row)=>({...(row.data as Record<string, unknown>),id:row.recordKey,createdAt:row.createdAt,updatedAt:row.updatedAt})),total:filtered.length,page,pageSize}});
});
router.get("/:module/:id", async (req,res) => {
  const {module:moduleName,id}=req.params;
  if (!allowedModules.has(moduleName)) {res.status(404).json({success:false,message:"Unknown module"});return;}
  const row=await prisma.adminRecord.findUnique({where:{module_recordKey:{module:moduleName,recordKey:id}}});
  if (!row) {res.status(404).json({success:false,message:"Record not found"});return;}
  res.json({success:true,data:{...(row.data as Record<string, unknown>),id:row.recordKey,createdAt:row.createdAt,updatedAt:row.updatedAt}});
});
router.post("/:module", async (req,res) => {
  const moduleName=req.params.module;
  if (!allowedModules.has(moduleName)) {res.status(404).json({success:false,message:"Unknown module"});return;}
  const parsed=recordSchema.safeParse(req.body);
  if (!parsed.success) {res.status(400).json({success:false,message:"Validation failed",errors:parsed.error.issues});return;}
  const id=typeof parsed.data.id === "string" && parsed.data.id ? parsed.data.id : randomUUID();
  const row=await prisma.adminRecord.create({data:{module:moduleName,recordKey:id,data:adminRecord(parsed.data)}});
  await prisma.adminAuditLog.create({data:{adminId:req.admin?.sub,action:"CREATE",module:moduleName,recordKey:id}});
  res.status(201).json({success:true,data:{...(row.data as Record<string, unknown>),id:row.recordKey,createdAt:row.createdAt,updatedAt:row.updatedAt}});
});
router.patch("/:module/:id", async (req,res) => {
  const {module:moduleName,id}=req.params;
  if (!allowedModules.has(moduleName)) {res.status(404).json({success:false,message:"Unknown module"});return;}
  const parsed=recordSchema.safeParse(req.body);
  if (!parsed.success) {res.status(400).json({success:false,message:"Validation failed",errors:parsed.error.issues});return;}
  const where={module_recordKey:{module:moduleName,recordKey:id}};
  const old=await prisma.adminRecord.findUnique({where});
  if (!old) {res.status(404).json({success:false,message:"Record not found"});return;}
  const row=await prisma.adminRecord.update({where,data:{data:adminRecord({...(old.data as Record<string, unknown>),...parsed.data})}});
  await prisma.adminAuditLog.create({data:{adminId:req.admin?.sub,action:"UPDATE",module:moduleName,recordKey:id}});
  res.json({success:true,data:{...(row.data as Record<string, unknown>),id:row.recordKey,createdAt:row.createdAt,updatedAt:row.updatedAt}});
});
router.delete("/:module/:id", async (req,res) => {
  const {module:moduleName,id}=req.params;
  if (!allowedModules.has(moduleName)) {res.status(404).json({success:false,message:"Unknown module"});return;}
  await prisma.adminRecord.delete({where:{module_recordKey:{module:moduleName,recordKey:id}}});
  await prisma.adminAuditLog.create({data:{adminId:req.admin?.sub,action:"DELETE",module:moduleName,recordKey:id}});
  res.json({success:true,message:"Deleted"});
});
export default router;
