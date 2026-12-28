import crypto from "node:crypto";

const IV_LENGTH = 16;

export function encrypt(text: string): string {
  if (!text) return text;

  const key = Buffer.from(process.env.ENCRYPTION_KEY ?? "", "utf8");
  if (key.length !== 32) {
    throw new Error("ENCRYPTION_KEY must be 32 bytes.");
  }

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");

  const authTag = cipher.getAuthTag();

  return `${iv.toString("hex")}:${encrypted}:${authTag.toString("hex")}`;
}
