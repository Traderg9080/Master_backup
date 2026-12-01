import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function encryptionKey(): Buffer {
  const value = process.env.MARKET_DATA_ENCRYPTION_KEY?.trim();
  if (!value || value.length < 32) {
    throw Object.assign(
      new Error("MARKET_DATA_ENCRYPTION_KEY is missing. Add a random secret of at least 32 characters to backend .env before saving provider API keys."),
      { status: 503 }
    );
  }
  return createHash("sha256").update(value, "utf8").digest();
}

export function encryptMarketApiKey(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1.${iv.toString("hex")}.${cipher.getAuthTag().toString("hex")}.${encrypted.toString("hex")}`;
}

export function decryptMarketApiKey(value: string): string {
  const [version, iv, tag, encrypted] = value.split(".");
  if (version !== "v1" || !iv || !tag || encrypted === undefined) {
    throw new Error("Stored market provider credential has an unsupported format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "hex"));
  decipher.setAuthTag(Buffer.from(tag, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, "hex")), decipher.final()]).toString("utf8");
}
