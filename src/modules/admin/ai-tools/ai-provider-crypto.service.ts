import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function getEncryptionKey(): Buffer {
  const secret = process.env.AI_PROVIDER_ENCRYPTION_KEY?.trim();
  if (!secret || secret.length < 32) {
    throw Object.assign(
      new Error("AI_PROVIDER_ENCRYPTION_KEY is not configured. Add a random secret of at least 32 characters to backend .env."),
      { status: 503 }
    );
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

export function encryptProviderApiKey(plainText: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("hex")}.${tag.toString("hex")}.${encrypted.toString("hex")}`;
}

export function decryptProviderApiKey(cipherText: string): string {
  const [version, ivHex, tagHex, encryptedHex] = cipherText.split(".");
  if (version !== "v1" || !ivHex || !tagHex || encryptedHex === undefined) {
    throw new Error("Stored AI provider credential has an unsupported format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedHex, "hex")),
    decipher.final()
  ]).toString("utf8");
}
