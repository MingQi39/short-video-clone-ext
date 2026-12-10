import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";

const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

export function createSessionStore({ dataDir }) {
  const filePath = path.join(dataDir, "refresh-sessions.json");

  async function ensureDir() {
    await mkdir(dataDir, { recursive: true });
  }

  async function readDoc() {
    await ensureDir();
    try {
      const text = await readFile(filePath, "utf8");
      const doc = JSON.parse(text);
      return doc && typeof doc === "object" && doc.sessions && typeof doc.sessions === "object"
        ? doc
        : { sessions: {} };
    } catch (e) {
      if (e && e.code === "ENOENT") return { sessions: {} };
      throw e;
    }
  }

  async function writeDoc(doc) {
    await ensureDir();
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(doc, null, 2), "utf8");
    await rename(tmp, filePath);
  }

  function purgeExpired(sessions) {
    const now = Date.now();
    for (const [k, v] of Object.entries(sessions)) {
      if (!v || (v.expiresAt && v.expiresAt < now)) delete sessions[k];
    }
  }

  return {
    async issueRefresh(userId) {
      const token = randomBytes(32).toString("base64url");
      const doc = await readDoc();
      purgeExpired(doc.sessions);
      doc.sessions[hashToken(token)] = {
        userId: Number(userId),
        expiresAt: Date.now() + REFRESH_TTL_MS,
        issuedAt: Date.now(),
      };
      await writeDoc(doc);
      return token;
    },

    async consumeRefresh(token) {
      const doc = await readDoc();
      purgeExpired(doc.sessions);
      const key = hashToken(token);
      const hit = doc.sessions[key];
      if (!hit || hit.expiresAt < Date.now()) {
        await writeDoc(doc);
        return null;
      }
      delete doc.sessions[key];
      await writeDoc(doc);
      return { userId: hit.userId };
    },

    async revokeRefresh(token) {
      const doc = await readDoc();
      delete doc.sessions[hashToken(token)];
      await writeDoc(doc);
    },
  };
}