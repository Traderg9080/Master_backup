import {
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import { env, s3Configured } from "../../../config/env";

const s3 = s3Configured ? new S3Client({
  region: env.AWS_REGION,
  endpoint: env.AWS_ENDPOINT_URL_S3 || undefined,
  forcePathStyle: Boolean(env.AWS_ENDPOINT_URL_S3),
  credentials: {
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY
  }
}) : null;

function requireS3(): S3Client {
  if (!s3) {
    throw Object.assign(
      new Error("S3 storage is not configured. Set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and S3_BUCKET."),
      { status: 503 }
    );
  }
  return s3;
}

export async function readKnowledgeFile(bucket: string, key: string): Promise<Buffer> {
  const response = await requireS3().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!response.Body) {
    throw Object.assign(new Error("Stored knowledge document has an empty S3 body."), { status: 404 });
  }
  return Buffer.from(await response.Body.transformToByteArray());
}

export async function deleteKnowledgeFile(bucket: string, key: string): Promise<void> {
  await requireS3().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
