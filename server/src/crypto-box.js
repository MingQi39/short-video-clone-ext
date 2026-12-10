import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** 从环境口令派生 32 字节密钥（固定盐，单租户自建足够） */
export function deriveKey(secret) {
  const raw = String(secret || "").trim();
  if (!raw || raw.length < 16) {
    throw new Error("ENCRYPTION_KEY 至少 16 字符");
  }
  return createHash("sha256").update(`svc-sync-v1:${raw}`).digest();
}

export function encryptJson(key, obj) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plain = Buffer.from(JSON.stringify(obj), "utf8");
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: enc.toString("base64"),
  };
}

export function decryptJson(key, box) {
  if (!box || box.v !== 1 || box.alg !== "aes-256-gcm") {
    throw new Error("密文格式无效");
  }
  const iv = Buffer.from(box.iv, "base64");
  const tag = Buffer.from(box.tag, "base64");
  const data = Buffer.from(box.data, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(plain.toString("utf8"));
}
