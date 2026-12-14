import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

export function randomId() {
  return randomBytes(32).toString("base64url");
}

export function digest(secret: string, value: string) {
  return createHmac("sha256", Buffer.from(secret, "hex")).update(value).digest("hex");
}

export function challenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function encryptToken(token: string, key: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

export function decryptToken(value: string, key: string, context: string) {
  const bytes = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}
