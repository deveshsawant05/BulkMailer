import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function seal(secret: string, key: Buffer, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const value = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [iv, value, cipher.getAuthTag()].map((part) => part.toString("base64url")).join(".");
}

export function unseal(ciphertext: string, key: Buffer, context: string): string {
  const [iv, value, tag] = ciphertext.split(".").map((part) => Buffer.from(part, "base64url"));
  if (iv?.length !== 12 || !value?.length || tag?.length !== 16)
    throw new Error("Invalid ciphertext");
  const cipher = createDecipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(value), cipher.final()]).toString("utf8");
}
