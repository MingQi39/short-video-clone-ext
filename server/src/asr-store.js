import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { encryptJson, decryptJson } from "./crypto-box.js";

const MAX_ENTRIES = 500;

function emptyDoc() {
  return { entries: {} };
}

export function createAsrStore({ dataDir, key, userId }) {
  const uid = String(userId || "").trim();
  if (!uid) throw new Error("userId required");
  const filePath = path.join(dataDir, "users", uid, "asr-cache.json");

  async function ensureDir() {
    await mkdir(dataDir, { recursive: true });
  }

  async function readDoc() {
    await ensureDir();
    try {
      const text = await readFile(filePath, "utf8");
      const raw = JSON.parse(text);
      if (!raw?.box) return emptyDoc();
      const doc = decryptJson(key, raw.box);
      if (!doc || typeof doc !== "object") return emptyDoc();
      return { entries: doc.entries && typeof doc.entries === "object" ? doc.entries : {} };
    } catch (e) {
      if (e && e.code === "ENOENT") return emptyDoc();
      throw e;
    }
  }

  async function writeDoc(doc) {
    await mkdir(path.dirname(filePath), { recursive: true });
    const payload = {
      updatedAt: new Date().toISOString(),
      box: encryptJson(key, { entries: doc.entries || {} }),
    };
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(payload, null, 2), "utf8");
    await rename(tmp, filePath);
  }

  function trim(entries) {
    const keys = Object.keys(entries);
    if (keys.length <= MAX_ENTRIES) return entries;
    keys
      .sort((a, b) => (entries[a]?.at || 0) - (entries[b]?.at || 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete entries[k]);
    return entries;
  }

  return {
    async get(cacheKey) {
      const k = String(cacheKey || "").trim();
      if (!k) return null;
      const doc = await readDoc();
      const hit = doc.entries[k];
      if (!hit || !String(hit.text || "").trim()) return null;
      return {
        text: String(hit.text).trim(),
        mediaUrl: hit.mediaUrl || "",
        at: hit.at || 0,
      };
    },

    async put(cacheKey, { text, mediaUrl = "", at } = {}) {
      const k = String(cacheKey || "").trim();
      const t = String(text || "").trim();
      if (!k || !t) {
        const err = new Error("key and text required");
        err.code = "BAD_REQUEST";
        throw err;
      }
      const doc = await readDoc();
      doc.entries[k] = {
        text: t,
        mediaUrl: String(mediaUrl || ""),
        at: Number(at) || Date.now(),
      };
      doc.entries = trim(doc.entries);
      await writeDoc(doc);
      return doc.entries[k];
    },
  };
}
