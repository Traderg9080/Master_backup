import mammoth from "mammoth";
import pdfParse = require("pdf-parse");
import type { KnowledgeType } from "./knowledge-base.validation";

const MAX_EXTRACTED_CHARACTERS = 2_000_000;
const CHUNK_CHARACTERS = 4200;
const CHUNK_OVERLAP = 350;

function normalizeExtractedText(value: string): string {
  return value
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function splitKnowledgeText(value: string): Array<{ content: string; tokenCount: number }> {
  const text = normalizeExtractedText(value);
  if (!text) return [];
  if (text.length > MAX_EXTRACTED_CHARACTERS) {
    throw Object.assign(new Error("Extracted document text exceeds the 2,000,000 character processing limit."), { status: 413 });
  }

  const result: Array<{ content: string; tokenCount: number }> = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + CHUNK_CHARACTERS, text.length);

    if (end < text.length) {
      const paragraphBreak = text.lastIndexOf("\n\n", end);
      const wordBreak = text.lastIndexOf(" ", end);
      const bestBreak = Math.max(paragraphBreak, wordBreak);
      if (bestBreak > start + Math.floor(CHUNK_CHARACTERS * 0.65)) {
        end = bestBreak;
      }
    }

    const content = text.slice(start, end).trim();
    if (content) {
      const words = content.split(/\s+/).filter(Boolean).length;
      result.push({ content, tokenCount: Math.max(1, Math.ceil(words * 1.3)) });
    }

    if (end >= text.length) break;
    start = Math.max(start + 1, end - CHUNK_OVERLAP);
  }

  return result;
}

export async function extractKnowledgeText(type: KnowledgeType, buffer: Buffer): Promise<string> {
  let text = "";

  if (type === "PDF") {
    if (buffer.length < 5 || buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw Object.assign(new Error("The uploaded file does not have a valid PDF signature."), { status: 400 });
    }
    const parsed = await pdfParse(buffer, { max: 300 });
    text = parsed.text;
    if (!text.trim()) {
      throw Object.assign(
        new Error("No selectable text was found in this PDF. Scanned/image-only PDFs need an OCR service before they can be indexed."),
        { status: 422 }
      );
    }
  } else if (type === "DOCX") {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw Object.assign(new Error("The uploaded file is not a valid DOCX container."), { status: 400 });
    }
    const parsed = await mammoth.extractRawText({ buffer });
    text = parsed.value;
    if (!text.trim()) {
      throw Object.assign(new Error("No text could be extracted from this DOCX document."), { status: 422 });
    }
  } else if (type === "TXT" || type === "MD") {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      throw Object.assign(new Error("TXT/MD files must be valid UTF-8 text."), { status: 400 });
    }
  } else {
    throw Object.assign(new Error(`File extraction is not supported for type ${type}.`), { status: 400 });
  }

  const normalized = normalizeExtractedText(text);
  if (normalized.length < 10) {
    throw Object.assign(new Error("The document contains too little extractable text to create knowledge chunks."), { status: 422 });
  }
  if (normalized.length > MAX_EXTRACTED_CHARACTERS) {
    throw Object.assign(new Error("Extracted document text exceeds the 2,000,000 character processing limit."), { status: 413 });
  }
  return normalized;
}
