import { Router } from "express";
import multer from "multer";
import { uploadObject } from "../services/storage.service";

const router=Router();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:25*1024*1024,files:1},fileFilter:(_req,file,callback)=>{
  const allowed=new Set(["image/png","image/jpeg","image/webp","image/svg+xml","application/pdf","application/vnd.openxmlformats-officedocument.wordprocessingml.document","text/plain","text/markdown"]);
  if (!allowed.has(file.mimetype)) {
    callback(new Error("Unsupported file type"));
    return;
}
callback(null, true);
}});
router.post("/brokers/uploads",upload.single("logo"),async(req,res)=>{
  if(!req.file){res.status(400).json({success:false,message:"Logo file is required"});return;}
  const file=await uploadObject(req.file,"broker-logos");
  res.status(201).json({success:true,data:{url:file.url,key:file.key}});
});
router.post("/uploads/:folder",upload.single("file"),async(req,res)=>{
  if(!req.file){res.status(400).json({success:false,message:"File is required"});return;}
  const permitted=new Set(["payment-proofs","knowledge-base","prop-firm-logos","passport-fields"]);
  const folderParam = req.params.folder;
const folder = typeof folderParam === "string" ? folderParam : folderParam?.[0];
if (!folder || !permitted.has(folder)) {
    res.status(400).json({ success: false, message: "Unsupported upload folder" });
    return;
}
  const file = await uploadObject(req.file, folder);
  res.status(201).json({success:true,data:file});
});
export default router;
