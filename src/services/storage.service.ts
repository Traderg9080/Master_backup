import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env, s3Configured } from "../config/env";

const s3 = s3Configured ? new S3Client({
  region:env.AWS_REGION,
  endpoint:env.AWS_ENDPOINT_URL_S3 || undefined,
  forcePathStyle:Boolean(env.AWS_ENDPOINT_URL_S3),
  credentials:{accessKeyId:env.AWS_ACCESS_KEY_ID,secretAccessKey:env.AWS_SECRET_ACCESS_KEY}
}) : null;

console.log("[storage] S3 configured:", s3Configured, "| bucket:", env.S3_BUCKET || "(none)", "| endpoint:", env.AWS_ENDPOINT_URL_S3 || "(aws default)", "| public base url:", env.S3_PUBLIC_BASE_URL || "(presigned)");

export interface UploadedObject { key:string; url:string; bucket:string; originalName:string; contentType:string; size:number }
export async function uploadObject(file:{buffer:Buffer;originalname:string;mimetype:string;size:number},folder:string):Promise<UploadedObject> {
  if (!s3) throw Object.assign(new Error("S3 storage is not configured. Set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and S3_BUCKET."),{status:503});
  const safeName=file.originalname.normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g,"-").slice(-120) || "upload";
  const key=`${folder}/${new Date().toISOString().slice(0,10)}/${randomUUID()}-${safeName}`;
  await s3.send(new PutObjectCommand({Bucket:env.S3_BUCKET,Key:key,Body:file.buffer,ContentType:file.mimetype,ContentLength:file.size}));
  console.log("[storage] uploaded", { key, size: file.size, type: file.mimetype });
  const url=env.S3_PUBLIC_BASE_URL ? `${env.S3_PUBLIC_BASE_URL.replace(/\/$/,"")}/${key}` : await getSignedUrl(s3,new GetObjectCommand({Bucket:env.S3_BUCKET,Key:key}),{expiresIn:env.S3_SIGNED_URL_TTL_SECONDS});
  return {key,url,bucket:env.S3_BUCKET,originalName:file.originalname,contentType:file.mimetype,size:file.size};
}

/** Resolve a previously stored object key for profile/avatar reads. */
export async function getStoredObjectUrl(key: string): Promise<string> {
  if (!key || !s3) {
    throw Object.assign(new Error("S3 storage is not configured for profile images."), { status: 503 });
  }
  if (env.S3_PUBLIC_BASE_URL) {
    return `${env.S3_PUBLIC_BASE_URL.replace(/\/$/, "")}/${key}`;
  }
  return getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }),
    { expiresIn: env.S3_SIGNED_URL_TTL_SECONDS }
  );
}


/** Stored proof links are presigned and expire. Re-sign them whenever they are read so receipts always open. */
export async function refreshStoredUrl(url: string | null): Promise<string | null> {
  if (!url || !s3 || env.S3_PUBLIC_BASE_URL) return url;
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.has("X-Amz-Signature")) return url;
    let key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    if (key.startsWith(env.S3_BUCKET + "/")) key = key.slice(env.S3_BUCKET.length + 1);
    if (!key) return url;
    return await getSignedUrl(s3, new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }), { expiresIn: env.S3_SIGNED_URL_TTL_SECONDS });
  } catch {
    return url;
  }
}

/** Read a stored proof object server-side so admins can view it even when the bucket is private or the link expired. */
export async function fetchStoredObject(url: string): Promise<{ body: Buffer; contentType: string } | null> {
  try {
    const parsed = new URL(url);
    let key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    if (s3) {
      if (env.S3_PUBLIC_BASE_URL) {
        const basePath = new URL(env.S3_PUBLIC_BASE_URL).pathname.replace(/^\/+|\/+$/g, "");
        if (basePath && key.startsWith(basePath + "/")) key = key.slice(basePath.length + 1);
      }
      if (key.startsWith(env.S3_BUCKET + "/")) key = key.slice(env.S3_BUCKET.length + 1);
      const out = await s3.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
      const bytes = await out.Body?.transformToByteArray();
      if (bytes) return { body: Buffer.from(bytes), contentType: out.ContentType || "application/octet-stream" };
    }
  } catch (error) {
    console.error("[storage] S3 read failed, trying plain HTTP:", error instanceof Error ? error.message : error);
  }
  try {
    const res = await fetch(url);
    if (res.ok) return { body: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") || "application/octet-stream" };
  } catch (error) {
    console.error("[storage] HTTP read failed:", error instanceof Error ? error.message : error);
  }
  console.error("[storage] could not read proof object");
  return null;
}
