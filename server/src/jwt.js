import { createHmac, timingSafeEqual } from "node:crypto";

function b64url(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function b64urlJson(obj) {
  return b64url(JSON.stringify(obj));
}

function parseB64urlJson(s) {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const json = Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64").toString(
    "utf8"
  );
  return JSON.parse(json);
}

export function signAccessToken({ secret, userId, username, ttlSec = 3600 }) {
  const header = b64urlJson({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const payload = b64urlJson({
    sub: String(userId),
    username,
    iat: now,
    exp: now + ttlSec,
  });
  const body = `${header}.${payload}`;
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return { token: `${body}.${sig}`, expiresAt: (now + ttlSec) * 1000 };
}

export function verifyAccessToken(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const body = `${header}.${payload}`;
  const expected = createHmac("sha256", secret).update(body).digest();
  const got = Buffer.from(sig.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  let data;
  try {
    data = parseB64urlJson(payload);
  } catch {
    return null;
  }
  const exp = Number(data.exp) || 0;
  if (exp && Math.floor(Date.now() / 1000) > exp) return null;
  const userId = Number(data.sub);
  if (!Number.isFinite(userId) || userId < 1) return null;
  return { userId, username: String(data.username || "") };
}