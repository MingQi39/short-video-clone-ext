import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEYLEN = 32;

export function hashPassword(password) {
  const pw = String(password || "");
  if (pw.length < 6) {
    const err = new Error("password too short");
    err.code = "WEAK_PASSWORD";
    throw err;
  }
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, KEYLEN);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(password, stored) {
  const raw = String(stored || "");
  const parts = raw.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  if (salt.length < 8 || expected.length !== KEYLEN) return false;
  const got = scryptSync(String(password || ""), salt, KEYLEN);
  return timingSafeEqual(got, expected);
}