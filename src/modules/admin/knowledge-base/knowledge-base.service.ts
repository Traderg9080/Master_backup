import { Prisma, type KnowledgeStatus, type KnowledgeType } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { uploadObject } from "../../../services/storage.service";
import { deleteKnowledgeFile, readKnowledgeFile } from "./knowledge-base.storage.service";
import { extractKnowledgeText, splitKnowledgeText } from "./knowledge-base.parser.service";
import type { KnowledgeFaqInput, KnowledgeItemInput, KnowledgeType as InputKnowledgeType } from "./knowledge-base.validation";

const categories = [
  "Trading Basics",
  "Forex",
  "Crypto",
  "Stocks",
  "Technical Analysis",
  "Fundamental Analysis",
  "Risk Management",
  "Broker Education",
  "Prop Firm Education",
  "Platform Help"
];

function apiError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function itemView(item: {
  id: string; title: string; type: KnowledgeType; category: string; description: string;
  language: string; tags: string[]; sourceUrl: string | null; fileName: string | null;
  fileSize: number | null; status: KnowledgeStatus; published: boolean; chunks: number;
  errorMessage: string | null; createdAt: Date; updatedAt: Date;
}) {
  return {
    ...item,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString()
  };
}

function faqView(faq: {
  id: string; question: string; answer: string; category: string;
  language: string; tags: string[]; published: boolean; updatedAt: Date;
}) {
  return { ...faq, updatedAt: faq.updatedAt.toISOString() };
}

async function audit(
  tx: Prisma.TransactionClient,
  adminId: string,
  action: string,
  recordKey: string,
  metadata?: Prisma.InputJsonValue
): Promise<void> {
  await tx.adminAuditLog.create({
    data: {
      adminId,
      action,
      module: "KNOWLEDGE_BASE",
      recordKey,
      ...(metadata ? { metadata } : {})
    }
  });
}

async function replaceItemChunks(
  tx: Prisma.TransactionClient,
  itemId: string,
  text: string
): Promise<number> {
  const chunks = splitKnowledgeText(text);
  await tx.knowledgeChunk.deleteMany({ where: { knowledgeItemId: itemId } });
  if (chunks.length) {
    await tx.knowledgeChunk.createMany({
      data: chunks.map((chunk, chunkIndex) => ({
        knowledgeItemId: itemId,
        faqId: null,
        chunkIndex,
        content: chunk.content,
        tokenCount: chunk.tokenCount
      }))
    });
  }
  return chunks.length;
}

function combineFaqText(input: KnowledgeFaqInput): string {
  return `Question: ${input.question}\n\nAnswer: ${input.answer}`;
}

export async function getKnowledgeConfig() {
  const [itemsRaw, faqsRaw, documents, published, processing, failed, faqCount, chunkAggregate] = await Promise.all([
    prisma.knowledgeItem.findMany({ orderBy: { updatedAt: "desc" } }),
    prisma.knowledgeFaq.findMany({ orderBy: { updatedAt: "desc" } }),
    prisma.knowledgeItem.count(),
    prisma.knowledgeItem.count({ where: { published: true } }),
    prisma.knowledgeItem.count({ where: { status: "PROCESSING" } }),
    prisma.knowledgeItem.count({ where: { status: "FAILED" } }),
    prisma.knowledgeFaq.count(),
    prisma.knowledgeItem.aggregate({ _sum: { chunks: true } })
  ]);

  return {
    items: itemsRaw.map(itemView),
    faqs: faqsRaw.map(faqView),
    categories,
    overview: {
      documents,
      published,
      processing,
      failed,
      faqs: faqCount,
      chunks: chunkAggregate._sum.chunks ?? 0
    }
  };
}

export async function saveKnowledgeItem(input: KnowledgeItemInput, id: string | undefined, adminId: string) {
  if (input.type === "URL" && !input.sourceUrl) throw apiError("A source URL is required.", 400);

  return prisma.$transaction(async (tx) => {
    if (id) {
      const existing = await tx.knowledgeItem.findUnique({ where: { id } });
      if (!existing) throw apiError("Knowledge item not found.", 404);
      if (["PDF", "DOCX", "TXT", "MD"].includes(existing.type)) {
        throw apiError("Uploaded document types are edited through file replacement, which is not available in this form. Reprocess or delete and upload a new file.", 409);
      }

      const textToIndex = input.description.trim();
      const chunkCount = textToIndex ? await replaceItemChunks(tx, id, textToIndex) : 0;
      const status: KnowledgeStatus = chunkCount ? "READY" : "DRAFT";

      const item = await tx.knowledgeItem.update({
        where: { id },
        data: {
          title: input.title,
          type: input.type,
          category: input.category,
          description: input.description,
          language: input.language,
          tags: input.tags,
          sourceUrl: input.sourceUrl,
          status,
          published: chunkCount ? existing.published : false,
          chunks: chunkCount,
          errorMessage: null
        }
      });
      await audit(tx, adminId, "UPDATE_ITEM", id, { type: item.type, chunks: chunkCount });
      return itemView(item);
    }

    const chunkParts = input.description.trim() ? splitKnowledgeText(input.description) : [];
    const status: KnowledgeStatus = chunkParts.length ? "READY" : "DRAFT";

    const item = await tx.knowledgeItem.create({
      data: {
        title: input.title,
        type: input.type,
        category: input.category,
        description: input.description,
        language: input.language,
        tags: input.tags,
        sourceUrl: input.sourceUrl,
        status,
        published: false,
        chunks: chunkParts.length,
        knowledgeChunks: {
          create: chunkParts.map((part, chunkIndex) => ({
            chunkIndex,
            content: part.content,
            tokenCount: part.tokenCount
          }))
        }
      }
    });

    await audit(tx, adminId, "CREATE_ITEM", item.id, { type: item.type, chunks: item.chunks });
    return itemView(item);
  });
}

export async function uploadKnowledgeDocument(
  file: Express.Multer.File,
  input: Omit<KnowledgeItemInput, "type" | "sourceUrl"> & { type: InputKnowledgeType },
  adminId: string
) {
  const fileType = input.type;
  if (!["PDF", "DOCX", "TXT", "MD"].includes(fileType)) {
    throw apiError("Upload supports PDF, DOCX, TXT and MD files only.", 400);
  }
  if (file.size <= 0) throw apiError("Empty files cannot be uploaded.", 400);
  if (file.size > 25 * 1024 * 1024) throw apiError("Maximum upload size is 25 MB.", 413);

  const extractedText = await extractKnowledgeText(fileType, file.buffer);
  const chunks = splitKnowledgeText(extractedText);
  if (!chunks.length) throw apiError("The document did not produce any knowledge chunks.", 422);

  // Store the original file privately in the configured S3-compatible bucket.
  const uploaded = await uploadObject(file, "knowledge-base");
  try {
    const item = await prisma.$transaction(async (tx) => {
      const created = await tx.knowledgeItem.create({
        data: {
          title: input.title,
          type: fileType,
          category: input.category,
          description: input.description,
          language: input.language,
          tags: input.tags,
          sourceUrl: null,
          fileName: file.originalname,
          fileSize: file.size,
          storageKey: uploaded.key,
          storageBucket: uploaded.bucket,
          contentType: uploaded.contentType,
          status: "READY",
          published: false,
          chunks: chunks.length,
          knowledgeChunks: {
            create: chunks.map((chunk, chunkIndex) => ({
              chunkIndex,
              content: chunk.content,
              tokenCount: chunk.tokenCount
            }))
          }
        }
      });

      await audit(tx, adminId, "UPLOAD_DOCUMENT", created.id, {
        type: fileType,
        fileName: file.originalname,
        fileSize: file.size,
        chunkCount: chunks.length
      });
      return created;
    });

    return itemView(item);
  } catch (error) {
    try {
      await deleteKnowledgeFile(uploaded.bucket, uploaded.key);
    } catch (cleanupError) {
      console.error("Knowledge file cleanup failed after database insert error.", cleanupError);
    }
    throw error;
  }
}

export async function saveKnowledgeFaq(input: KnowledgeFaqInput, id: string | undefined, adminId: string) {
  const parts = splitKnowledgeText(combineFaqText(input));
  return prisma.$transaction(async (tx) => {
    const faq = id
      ? await tx.knowledgeFaq.update({
          where: { id },
          data: {
            question: input.question,
            answer: input.answer,
            category: input.category,
            language: input.language,
            tags: input.tags,
            published: input.published,
            knowledgeChunks: {
              deleteMany: {},
              create: parts.map((part, chunkIndex) => ({
                chunkIndex,
                content: part.content,
                tokenCount: part.tokenCount
              }))
            }
          }
        })
      : await tx.knowledgeFaq.create({
          data: {
            question: input.question,
            answer: input.answer,
            category: input.category,
            language: input.language,
            tags: input.tags,
            published: input.published,
            knowledgeChunks: {
              create: parts.map((part, chunkIndex) => ({
                chunkIndex,
                content: part.content,
                tokenCount: part.tokenCount
              }))
            }
          }
        });

    await audit(tx, adminId, id ? "UPDATE_FAQ" : "CREATE_FAQ", faq.id, {
      published: faq.published,
      chunks: parts.length
    });
    return faqView(faq);
  });
}

export async function setKnowledgePublication(
  kind: "items" | "faqs",
  id: string,
  published: boolean,
  adminId: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (kind === "items") {
      const current = await tx.knowledgeItem.findUnique({ where: { id } });
      if (!current) throw apiError("Knowledge item not found.", 404);
      if (published && (current.status !== "READY" || current.chunks < 1)) {
        throw apiError("Only successfully extracted and chunked knowledge documents can be published.", 409);
      }
      await tx.knowledgeItem.update({ where: { id }, data: { published } });
    } else {
      await tx.knowledgeFaq.update({ where: { id }, data: { published } });
    }
    await audit(tx, adminId, published ? "PUBLISH" : "UNPUBLISH", id, { kind });
  });
}

export async function reprocessKnowledgeItem(id: string, adminId: string) {
  const item = await prisma.knowledgeItem.findUnique({ where: { id } });
  if (!item) throw apiError("Knowledge item not found.", 404);

  if (item.type === "URL" && !item.description.trim()) {
    const message = "Automatic URL fetching is not enabled in this module. Add the extracted educational text to the description field before publishing.";
    await prisma.knowledgeItem.update({
      where: { id },
      data: { status: "FAILED", published: false, errorMessage: message }
    });
    await prisma.adminAuditLog.create({
      data: { adminId, action: "REPROCESS_URL_UNAVAILABLE", module: "KNOWLEDGE_BASE", recordKey: id }
    });
    throw apiError(message, 501);
  }

  let text = "";
  if (item.type === "ARTICLE" || item.type === "URL") {
    text = item.description;
  } else {
    if (!item.storageBucket || !item.storageKey) {
      throw apiError("The uploaded document has no stored S3 object reference. Delete and upload it again.", 409);
    }
    const buffer = await readKnowledgeFile(item.storageBucket, item.storageKey);
    text = await extractKnowledgeText(item.type, buffer);
  }

  const chunks = splitKnowledgeText(text);
  if (!chunks.length) throw apiError("No text chunks were produced. Add content or check the source document.", 422);

  const updated = await prisma.$transaction(async (tx) => {
    await tx.knowledgeChunk.deleteMany({ where: { knowledgeItemId: id } });
    await tx.knowledgeChunk.createMany({
      data: chunks.map((chunk, chunkIndex) => ({
        knowledgeItemId: id,
        chunkIndex,
        content: chunk.content,
        tokenCount: chunk.tokenCount
      }))
    });
    const saved = await tx.knowledgeItem.update({
      where: { id },
      data: {
        status: "READY",
        published: item.published,
        chunks: chunks.length,
        errorMessage: null
      }
    });
    await audit(tx, adminId, "REPROCESS_ITEM", id, { chunks: chunks.length });
    return saved;
  });

  return itemView(updated);
}

export async function deleteKnowledgeRecord(
  kind: "items" | "faqs",
  id: string,
  adminId: string
): Promise<void> {
  const storedObject = await prisma.$transaction(async (tx) => {
    let objectToDelete: { bucket: string; key: string } | null = null;

    if (kind === "items") {
      const item = await tx.knowledgeItem.findUnique({ where: { id } });
      if (!item) throw apiError("Knowledge item not found.", 404);
      if (item.storageBucket && item.storageKey) {
        objectToDelete = { bucket: item.storageBucket, key: item.storageKey };
      }
      await tx.knowledgeItem.delete({ where: { id } });
    } else {
      await tx.knowledgeFaq.delete({ where: { id } });
    }
    await audit(tx, adminId, "DELETE", id, { kind });
    return objectToDelete;
  });

  // S3 cleanup happens after the DB commit; failures are logged so the deleted DB row is not restored.
  if (storedObject) {
    try {
      await deleteKnowledgeFile(storedObject.bucket, storedObject.key);
    } catch (error) {
      console.error("Knowledge item deleted from database but S3 cleanup failed.", error);
    }
  }
}
